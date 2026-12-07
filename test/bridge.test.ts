import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../bridge/store.mjs";
import {
  bridgeEndpoint,
  exchange,
  readBounded,
  validateJob,
  executeJob,
  classifyError,
  accessCredentials,
  BRIDGE_USER_AGENT,
} from "../bridge/protocol.mjs";
import packageJson from "../package.json" with { type: "json" };
const job = () => ({
  id: "job-1",
  leaseToken: "lease-1",
  expiresAt: Date.now() + 180000,
  modelId: "gpt-test",
  context: { messages: [] },
  options: { reasoning: "low" },
});
test("bridge limits destinations, options and response sizes", async () => {
  assert.equal(bridgeEndpoint("https://example.com"), "https://example.com");
  for (const u of [
    "http://example.com",
    "https://x/y",
    "https://u:p@x",
    "https://x/?token=x",
  ])
    assert.throws(() => bridgeEndpoint(u));
  assert.throws(() =>
    validateJob({ ...job(), options: { apiKey: "injection" } }),
  );
  assert.throws(() => validateJob({ ...job(), expiresAt: 0 }));
  await assert.rejects(readBounded(new Response("x".repeat(600000))));
  let captured;
  await exchange(
    "https://example.com",
    "a",
    "test",
    "poll",
    {},
    async (url, options) => {
      captured = { url, options };
      return new Response("{}");
    },
  );
  assert.equal(captured.url, "https://example.com/api/bridge/poll");
  // Redirects are never followed; they are surfaced as errors (below).
  assert.equal(captured.options.redirect, "manual");
  assert.equal(
    captured.options.headers["User-Agent"],
    `red-durable-bridge/${packageJson.version}`,
  );
  assert.equal(captured.options.headers["CF-Access-Client-Id"], undefined);
  assert.equal(captured.options.headers["CF-Access-Client-Secret"], undefined);
});
test("bridge sends the Access service token only when both parts are configured", async () => {
  // Placeholder values, never real service-token credentials.
  const access = accessCredentials({
    CF_ACCESS_CLIENT_ID: "placeholder-client.access",
    CF_ACCESS_CLIENT_SECRET: "placeholder-secret",
  });
  let headers;
  await exchange(
    "https://example.com",
    "a",
    "test",
    "result",
    {},
    async (_url, options) => {
      headers = options.headers;
      return new Response("{}");
    },
    access,
  );
  assert.equal(headers["User-Agent"], BRIDGE_USER_AGENT);
  assert.equal(headers["CF-Access-Client-Id"], "placeholder-client.access");
  assert.equal(headers["CF-Access-Client-Secret"], "placeholder-secret");
  assert.equal(headers.Authorization, "Bearer test");
  assert.equal(accessCredentials({}), null);
  assert.equal(
    accessCredentials({ CF_ACCESS_CLIENT_ID: "", CF_ACCESS_CLIENT_SECRET: "" }),
    null,
  );
  for (const partial of [
    { CF_ACCESS_CLIENT_ID: "placeholder-client.access" },
    { CF_ACCESS_CLIENT_SECRET: "placeholder-secret" },
    { CF_ACCESS_CLIENT_ID: "x\r\ny", CF_ACCESS_CLIENT_SECRET: "s" },
  ])
    assert.throws(() => accessCredentials(partial), /CF_ACCESS_CLIENT_ID/);
});
test("a redirect to the Access login page names the service token, not a generic failure", async () => {
  const redirecting = (location) => async () =>
    new Response(null, { status: 302, headers: { Location: location } });
  await assert.rejects(
    exchange(
      "https://example.com",
      "a",
      "test",
      "poll",
      {},
      redirecting(
        "https://example-team.cloudflareaccess.com/cdn-cgi/access/login/example.com",
      ),
    ),
    (error) =>
      error.code === "ACCESS_LOGIN_REDIRECT" &&
      /service token/.test(error.message) &&
      /CF_ACCESS_CLIENT_ID/.test(error.message),
  );
  await assert.rejects(
    exchange(
      "https://example.com",
      "a",
      "test",
      "poll",
      {},
      redirecting("https://elsewhere.example/"),
    ),
    (error) =>
      error.code === "BRIDGE_REDIRECT" && /redirect/i.test(error.message),
  );
});
test("private store locks runners and serializes atomic rotations", async () => {
  const dir = await mkdtemp(join(tmpdir(), "red-bridge-"));
  const store = await openStore(dir);
  try {
    await assert.rejects(openStore(dir));
    await store.credentials.modify("openai", async () => ({
      type: "oauth",
      n: 0,
    }));
    await Promise.all(
      Array.from({ length: 20 }, () =>
        store.credentials.modify("openai", async (c) => ({ ...c, n: c.n + 1 })),
      ),
    );
    assert.equal((await store.credentials.read("openai")).n, 20);
    assert.equal(
      (await stat(join(dir, "credentials.json"))).mode & 0o777,
      0o600,
    );
    await assert.rejects(
      store.credentials.modify("openai", async () => ({
        type: "api_key",
        key: "never",
      })),
    );
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test("bridge journals exactly one inference and replays completed results", async () => {
  const dir = await mkdtemp(join(tmpdir(), "red-journal-"));
  const store = await openStore(dir);
  let calls = 0;
  try {
    const j = job();
    const infer = async () => {
      calls++;
      return { role: "assistant", content: [], stopReason: "stop" };
    };
    const a = await executeJob(j, store, infer);
    const b = await executeJob({ ...j, leaseToken: "new" }, store, infer);
    assert.equal(calls, 1);
    assert.deepEqual(a.message, b.message);
    assert.equal(b.leaseToken, "new");
    await store.write("journal.json", { jobId: j.id, state: "running" });
    const c = await executeJob(j, store, infer);
    assert.equal(c.error.kind, "invalid");
    assert.equal(calls, 1);
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test("quota and authentication errors are sanitized", () => {
  assert.equal(
    classifyError(new Error("subscription_sharing_usage_limit_exceeded secret"))
      .kind,
    "quota",
  );
  const e = classifyError(new Error("oauth refresh secret"));
  assert.equal(e.kind, "auth");
  assert.equal(
    classifyError(
      new Error(
        "Provider authentication needs attention. Reconnect this provider locally.",
      ),
    ).kind,
    "auth",
  );
  assert.ok(!e.message.includes("secret"));
});
test("real outbound HTTP protocol posts a bounded inference result without OAuth", async () => {
  const { createServer } = await import("node:http");
  const received = [];
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    received.push({
      url: req.url,
      authorization: req.headers.authorization,
      session: req.headers["x-session"],
      data: JSON.parse(data),
    });
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify(req.url.endsWith("/poll") ? { job: job() } : { ok: true }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = await mkdtemp(join(tmpdir(), "red-http-"));
  const store = await openStore(dir);
  try {
    const origin = bridgeEndpoint(`http://127.0.0.1:${server.address().port}`);
    const polled = await readBounded(
      await exchange(origin, "session-a", "bridge-only", "poll", {
        modelIds: ["gpt-test"],
      }),
    );
    const result = await executeJob(polled.job, store, async () => ({
      role: "assistant",
      content: [
        { type: "thinking", thinking: "do not persist" },
        { type: "text", text: "Hello" },
      ],
      stopReason: "stop",
    }));
    assert.deepEqual(result.message.content, [{ type: "text", text: "Hello" }]);
    const posted = await exchange(
      origin,
      "session-a",
      "bridge-only",
      "result",
      result,
    );
    assert.equal(posted.status, 200);
    assert.equal(received[1].authorization, "Bearer bridge-only");
    assert.equal(received[1].session, "session-a");
    assert.equal(received[1].data.jobId, "job-1");
    assert.ok(!JSON.stringify(received).includes("do not persist"));
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});
test("a real HTTP Access login redirect stops at the helper with the service-token hint", async () => {
  const { createServer } = await import("node:http");
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers["user-agent"]);
    res.writeHead(302, {
      Location:
        "https://example-team.cloudflareaccess.com/cdn-cgi/access/login/red.example",
    });
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    await assert.rejects(
      exchange(origin, "session-a", "bridge-only", "poll", {}),
      (error) => error.code === "ACCESS_LOGIN_REDIRECT",
    );
    // The redirect was not followed: only the one request reached the origin.
    assert.deepEqual(seen, [BRIDGE_USER_AGENT]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("VM bootstrap preserves target identity and refuses existing staging directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "red-bootstrap-"));
  const target = join(root, "vm");
  const stage = join(root, "new-stage");
  const vm = await openStore(target);
  const id = vm.hostId;
  await vm.close();
  try {
    const local = await openStore(stage, { bootstrapHostId: id });
    assert.equal(local.hostId, id);
    assert.equal(await local.credentials.read("openai"), undefined);
    await local.close();
    await assert.rejects(openStore(stage, { bootstrapHostId: id }));
    await assert.rejects(
      openStore(target, {
        bootstrapHostId: "123e4567-e89b-42d3-a456-426614174000",
      }),
    );
    await assert.rejects(
      openStore(join(root, "bad"), { bootstrapHostId: "not-a-uuid" }),
    );
    const reopened = await openStore(target);
    assert.equal(reopened.hostId, id);
    await reopened.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("bridge only accepts bounded integer token hints", () => {
  assert.equal(
    validateJob({ ...job(), options: { maxTokens: 180 } }).options.maxTokens,
    180,
  );
  for (const value of [0, -1, 16001, 1.5, "180", null])
    assert.throws(() =>
      validateJob({ ...job(), options: { maxTokens: value } }),
    );
});
test("host-info CLI exposes only stable non-secret identity without OAuth", async () => {
  const { spawnSync } = await import("node:child_process");
  const root = await mkdtemp(join(tmpdir(), "red-host-info-"));
  const directory = join(root, "runtime");
  try {
    const invoke = () =>
      spawnSync(process.execPath, ["bridge/cli.mjs", "host-info"], {
        cwd: new URL("..", import.meta.url),
        env: {
          ...process.env,
          RED_BRIDGE_DIR: directory,
          RED_AUTH_HOST_ID: undefined,
        },
        encoding: "utf8",
      });
    const first = invoke();
    assert.equal(first.status, 0, first.stderr);
    const second = invoke();
    assert.equal(second.status, 0, second.stderr);
    const info = JSON.parse(first.stdout);
    assert.deepEqual(Object.keys(info).sort(), ["agentHostId", "hostId"]);
    assert.equal(info.agentHostId, `urn:uuid:${info.hostId}`);
    assert.equal(first.stdout, second.stdout);
    await assert.rejects(stat(join(directory, "credentials.json")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("bridge run tells the operator when Access sends it to the login page", async () => {
  const { spawn } = await import("node:child_process");
  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => {
    res.writeHead(302, {
      Location:
        "https://example-team.cloudflareaccess.com/cdn-cgi/access/login/red.example",
    });
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = await mkdtemp(join(tmpdir(), "red-access-cli-"));
  const secret = "placeholder-secret-must-not-be-printed";
  const child = spawn(process.execPath, ["bridge/cli.mjs", "run"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env,
      RED_URL: `http://127.0.0.1:${server.address().port}`,
      RED_SESSION: "access-cli",
      RED_BRIDGE_TOKEN: "test-only-bridge-token-that-is-long-enough",
      RED_BRIDGE_DIR: join(root, "runtime"),
      CF_ACCESS_CLIENT_ID: "placeholder-client.access",
      CF_ACCESS_CLIENT_SECRET: secret,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("no Access message: " + output)),
        15000,
      );
      const read = (chunk) => {
        output += chunk;
        if (/service token is missing or not accepted/.test(output)) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("exit", () => {
        clearTimeout(timer);
        reject(new Error("bridge exited: " + output));
      });
    });
    assert.ok(!output.includes(secret));
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) =>
      child.exitCode === null ? child.once("exit", resolve) : resolve(),
    );
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
test("bridge run names the service token when Access answers 403 instead of redirecting", async () => {
  const { spawn } = await import("node:child_process");
  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = await mkdtemp(join(tmpdir(), "red-access-403-"));
  const secret = "placeholder-secret-must-not-be-printed";
  const child = spawn(process.execPath, ["bridge/cli.mjs", "run"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env,
      RED_URL: `http://127.0.0.1:${server.address().port}`,
      RED_SESSION: "access-cli",
      RED_BRIDGE_TOKEN: "test-only-bridge-token-that-is-long-enough",
      RED_BRIDGE_DIR: join(root, "runtime"),
      CF_ACCESS_CLIENT_ID: "placeholder-client.access",
      CF_ACCESS_CLIENT_SECRET: secret,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("no rejection message: " + output)),
        15000,
      );
      const read = (chunk) => {
        output += chunk;
        if (/CF_ACCESS_CLIENT_ID \/ CF_ACCESS_CLIENT_SECRET/.test(output)) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("exit", () => {
        clearTimeout(timer);
        reject(new Error("bridge exited: " + output));
      });
    });
    assert.match(output, /rejected the helper's credentials/);
    assert.ok(!output.includes(secret));
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) =>
      child.exitCode === null ? child.once("exit", resolve) : resolve(),
    );
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
test("bridge run refuses a half-configured Access service token at startup", async () => {
  const { spawnSync } = await import("node:child_process");
  const root = await mkdtemp(join(tmpdir(), "red-access-half-"));
  try {
    const result = spawnSync(process.execPath, ["bridge/cli.mjs", "run"], {
      cwd: new URL("..", import.meta.url),
      env: {
        ...process.env,
        RED_URL: "http://127.0.0.1:9",
        RED_SESSION: "access-cli",
        RED_BRIDGE_TOKEN: "test-only-bridge-token-that-is-long-enough",
        RED_BRIDGE_DIR: join(root, "runtime"),
        CF_ACCESS_CLIENT_ID: "placeholder-client.access",
        CF_ACCESS_CLIENT_SECRET: "",
      },
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("credential rotation commit failure leaves a durable no-token marker and blocks reopen", async () => {
  const { mkdir, readFile, unlink } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "red-rotation-fail-"));
  let store = await openStore(dir);
  const id = store.hostId;
  let calls = 0;
  try {
    await store.credentials.modify("openai", async () => ({
      type: "oauth",
      refresh: "old-test-only",
      access: "old-test-only",
    }));
    await assert.rejects(
      store.credentials.modify("openai", async () => {
        calls++;
        // Simulate successful upstream rotation, followed by a failed atomic file commit.
        await unlink(join(dir, "credentials.json"));
        await mkdir(join(dir, "credentials.json"));
        return {
          type: "oauth",
          refresh: "new-test-only",
          access: "new-test-only",
        };
      }),
      (error) => error.code === "CREDENTIAL_RECOVERY_REQUIRED",
    );
    const marker = await readFile(join(dir, "credential-update.json"), "utf8");
    assert.deepEqual(JSON.parse(marker), { version: 1, state: "in-flight" });
    assert.ok(!marker.includes("test-only"));
    await store.close();
    store = await openStore(dir);
    assert.equal(store.hostId, id);
    await assert.rejects(
      store.credentials.read("openai"),
      (error) => error.code === "CREDENTIAL_RECOVERY_REQUIRED",
    );
    await assert.rejects(
      store.credentials.modify("openai", async () => {
        calls++;
      }),
      (error) => error.code === "CREDENTIAL_RECOVERY_REQUIRED",
    );
    assert.equal(calls, 1);
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test("uncertain callback blocks recovery; successful commit and confirmed nochange clear marker", async () => {
  const dir = await mkdtemp(join(tmpdir(), "red-update-marker-"));
  const store = await openStore(dir);
  try {
    await store.credentials.modify("openai", async () => ({
      type: "oauth",
      access: "fixture",
    }));
    assert.equal(await store.read("credential-update.json"), undefined);
    await store.credentials.modify("openai", async () => undefined);
    assert.equal(await store.read("credential-update.json"), undefined);
    await assert.rejects(
      store.credentials.modify("openai", async () => {
        throw new Error("uncertain provider response");
      }),
      (error) => error.code === "CREDENTIAL_RECOVERY_REQUIRED",
    );
    await assert.rejects(
      store.credentials.delete(),
      (error) => error.code === "CREDENTIAL_RECOVERY_REQUIRED",
    );
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("provider credentials stay separate and deleting one preserves others across reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "red-provider-store-"));
  let store = await openStore(dir);
  try {
    await store.credentials.modify("openai", async () => ({
      type: "oauth",
      access: "fixture-oauth",
    }));
    await store.credentials.modify("openrouter", async () => ({
      type: "api_key",
      key: "fixture-router",
    }));
    await store.credentials.modify("opencode-zen", async () => ({
      type: "api_key",
      key: "fixture-zen",
    }));
    assert.deepEqual(await store.credentials.list(), [
      { providerId: "openai", type: "oauth" },
      { providerId: "openrouter", type: "api_key" },
      { providerId: "opencode-zen", type: "api_key" },
    ]);
    await store.credentials.delete("openrouter");
    await store.close();
    store = await openStore(dir);
    assert.equal(await store.credentials.read("openrouter"), undefined);
    assert.equal(
      (await store.credentials.read("openai")).access,
      "fixture-oauth",
    );
    assert.equal(
      (await store.credentials.read("opencode-zen")).key,
      "fixture-zen",
    );
    assert.equal(await store.credentials.read("opencode-go"), undefined);
    await assert.rejects(
      store.credentials.modify("opencode-go", async () => ({
        type: "api_key",
        key: "fixture",
      })),
    );
    assert.equal(
      (await stat(join(dir, "credentials.json"))).mode & 0o777,
      0o600,
    );
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("bridge journal drops provider metadata and opaque content signatures", async () => {
  const dir = await mkdtemp(join(tmpdir(), "red-result-redaction-"));
  const store = await openStore(dir);
  try {
    const result = await executeJob(job(), store, async () => ({
      role: "assistant",
      content: [
        { type: "text", text: "safe", textSignature: "fixture-secret" },
        {
          type: "toolCall",
          id: "call",
          name: "counter_get",
          arguments: {},
          metadata: "fixture-secret",
        },
      ],
      stopReason: "toolUse",
      provider: "fixture-secret",
      api: "fixture-secret",
      raw: { Authorization: "fixture-secret" },
      timestamp: 10,
    }));
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
    assert.ok(
      !JSON.stringify(await store.read("journal.json")).includes(
        "fixture-secret",
      ),
    );
    assert.equal(result.message.content[1].type, "toolCall");
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("status reads wait for a live credential rotation rather than misreporting recovery", async () => {
  const dir = await mkdtemp(join(tmpdir(), "red-live-refresh-"));
  const store = await openStore(dir);
  try {
    await store.credentials.modify("openai", async () => ({
      type: "oauth",
      access: "old-fixture",
    }));
    let enter!: () => void, finish!: () => void;
    const entered = new Promise<void>((r) => (enter = r)),
      wait = new Promise<void>((r) => (finish = r));
    const rotation = store.credentials.modify("openai", async () => {
      enter();
      await wait;
      return { type: "oauth", access: "new-fixture" };
    });
    await entered;
    const read = store.credentials.read("openai");
    const list = store.credentials.list();
    finish();
    await rotation;
    assert.equal((await read).access, "new-fixture");
    assert.deepEqual(await list, [{ providerId: "openai", type: "oauth" }]);
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
