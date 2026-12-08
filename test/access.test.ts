import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AccessVerifier,
  accessSettings,
  authorizeRequest,
} from "../src/access.ts";

// Synthetic fixtures only: keys are generated per run, the team and audience
// tags are placeholders, and no request leaves this process.
const TEAM = "https://example-team.cloudflareaccess.com";
const OWNER_AUD =
  "owner-aud-0000000000000000000000000000000000000000000000000000";
const BRIDGE_AUD =
  "bridge-aud-000000000000000000000000000000000000000000000000000";
const OWNER_EMAIL = "owner@example.com";
const CLIENT_ID = "0000000000000000000000000000000a.access";
const BRIDGE_TOKEN = "test-only-bridge-token-that-is-long-enough";
const OWNER_TOKEN = "test-only-owner-token-that-is-long-enough";
const env = {
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_OWNER_AUD: OWNER_AUD,
  ACCESS_OWNER_EMAIL: OWNER_EMAIL,
  ACCESS_BRIDGE_AUD: BRIDGE_AUD,
  ACCESS_BRIDGE_CLIENT_ID: CLIENT_ID,
  BRIDGE_TOKEN,
};
const NOW = 1_800_000_000_000;

const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(bytes).toString("base64url");
async function keyPair(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    kid,
    privateKey: pair.privateKey,
    jwk: { kid, kty: "RSA", alg: "RS256", use: "sig", e: jwk.e, n: jwk.n },
  };
}
type Key = Awaited<ReturnType<typeof keyPair>>;
async function sign(key: Key, claims: Record<string, unknown>, header = {}) {
  const head = b64url(
    JSON.stringify({ alg: "RS256", kid: key.kid, ...header }),
  );
  const body = b64url(JSON.stringify(claims));
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key.privateKey,
    new TextEncoder().encode(head + "." + body),
  );
  return head + "." + body + "." + b64url(new Uint8Array(signature));
}
const ownerClaims = (overrides: Record<string, unknown> = {}) => ({
  aud: [OWNER_AUD],
  email: OWNER_EMAIL,
  exp: NOW / 1000 + 600,
  iat: NOW / 1000 - 10,
  nbf: NOW / 1000 - 10,
  iss: TEAM,
  type: "app",
  sub: "synthetic-user-id",
  ...overrides,
});
const serviceClaims = (overrides: Record<string, unknown> = {}) => ({
  aud: [BRIDGE_AUD],
  common_name: CLIENT_ID,
  exp: NOW / 1000 + 600,
  iat: NOW / 1000 - 10,
  iss: TEAM,
  type: "app",
  sub: "",
  ...overrides,
});

let primary: Key, rotated: Key, stranger: Key;
const fixtures = (async () => {
  [primary, rotated, stranger] = await Promise.all([
    keyPair("kid-primary"),
    keyPair("kid-rotated"),
    keyPair("kid-primary"),
  ]);
})();
function fakeAccess(keys: () => Key[]) {
  const state = { now: NOW, fetches: [] as string[] };
  const verifier = new AccessVerifier({
    now: () => state.now,
    fetcher: async (input: RequestInfo | URL) => {
      state.fetches.push(String(input));
      return Response.json({
        keys: keys().map((k) => k.jwk),
        public_certs: [],
      });
    },
  });
  return { state, verifier };
}
const request = (path: string, headers: Record<string, string> = {}) =>
  new Request("https://red.example.com" + path, { headers });
const owner = (token: string, extra: Record<string, string> = {}) =>
  request("/api/state", { "Cf-Access-Jwt-Assertion": token, ...extra });
const helper = (token: string, extra: Record<string, string> = {}) =>
  request("/api/bridge/poll", {
    "Cf-Access-Jwt-Assertion": token,
    Authorization: `Bearer ${BRIDGE_TOKEN}`,
    ...extra,
  });

test("a valid owner token from the team's signing keys is accepted", async () => {
  await fixtures;
  const { state, verifier } = fakeAccess(() => [primary]);
  const token = await sign(primary, ownerClaims());
  assert.equal(
    await authorizeRequest(owner(token), env, "owner", verifier),
    null,
  );
  assert.deepEqual(state.fetches, [TEAM + "/cdn-cgi/access/certs"]);
  // Email comparison is case-insensitive and keys are cached between requests.
  const upper = await sign(
    primary,
    ownerClaims({ email: "OWNER@Example.com" }),
  );
  assert.equal(
    await authorizeRequest(owner(upper), env, "owner", verifier),
    null,
  );
  assert.equal(state.fetches.length, 1);
});

test("owner tokens failing a claim or signature check are refused without detail", async () => {
  await fixtures;
  const { verifier } = fakeAccess(() => [primary]);
  const cases: Record<string, Promise<string>> = {
    "wrong audience": sign(primary, ownerClaims({ aud: ["other-app-aud"] })),
    "wrong issuer": sign(
      primary,
      ownerClaims({ iss: "https://other-team.cloudflareaccess.com" }),
    ),
    expired: sign(primary, ownerClaims({ exp: NOW / 1000 - 3600 })),
    "not yet valid": sign(primary, ownerClaims({ nbf: NOW / 1000 + 3600 })),
    "wrong email": sign(primary, ownerClaims({ email: "someone@example.com" })),
    "missing email": sign(primary, ownerClaims({ email: undefined })),
    "bad signature": sign(stranger, ownerClaims()),
    "wrong algorithm": sign(primary, ownerClaims(), { alg: "HS256" }),
  };
  for (const [name, pending] of Object.entries(cases)) {
    const denied = await authorizeRequest(
      owner(await pending),
      env,
      "owner",
      verifier,
    );
    assert.deepEqual(denied, { status: 403, error: "Forbidden" }, name);
  }
  for (const malformed of ["", "a.b", "not.a.jwt", "x".repeat(20_000)])
    assert.equal(
      (await authorizeRequest(owner(malformed), env, "owner", verifier))
        ?.status,
      malformed ? 403 : 401,
      JSON.stringify(malformed.slice(0, 10)),
    );
});

test("a missing assertion is refused even with the local owner key", async () => {
  await fixtures;
  const { state, verifier } = fakeAccess(() => [primary]);
  const withKey = { ...env, OWNER_TOKEN };
  assert.deepEqual(
    await authorizeRequest(
      request("/api/state", { Authorization: `Bearer ${OWNER_TOKEN}` }),
      withKey,
      "owner",
      verifier,
    ),
    { status: 401, error: "Unauthorized" },
  );
  assert.equal(state.fetches.length, 0);
});

test("an unknown key id refetches the signing keys once, picking up rotation", async () => {
  await fixtures;
  let published = [primary];
  const { state, verifier } = fakeAccess(() => published);
  assert.equal(
    await authorizeRequest(
      owner(await sign(primary, ownerClaims())),
      env,
      "owner",
      verifier,
    ),
    null,
  );
  const next = await sign(rotated, ownerClaims());
  state.now += 60_000;
  // Before rotation is published the unknown kid is refused...
  assert.equal(
    (await authorizeRequest(owner(next), env, "owner", verifier))?.status,
    403,
  );
  assert.equal(state.fetches.length, 2);
  // ...and junk key ids cannot make every request refetch.
  assert.equal(
    (await authorizeRequest(owner(next), env, "owner", verifier))?.status,
    403,
  );
  assert.equal(state.fetches.length, 2);
  published = [primary, rotated];
  state.now += 60_000;
  assert.equal(
    await authorizeRequest(owner(next), env, "owner", verifier),
    null,
  );
  assert.equal(state.fetches.length, 3);
});

const KEYS_UNAVAILABLE = {
  status: 503,
  error: "Access verification is unavailable",
};
test("an unavailable signing-key endpoint fails closed as unavailable, not as bad credentials", async () => {
  await fixtures;
  const outages: Record<string, () => Promise<Response>> = {
    redirect: async () =>
      new Response("nope", {
        status: 302,
        headers: { Location: "https://example.com" },
      }),
    "server error": async () => new Response("down", { status: 500 }),
    "network failure": async () => {
      throw new TypeError("fetch failed");
    },
    "malformed body": async () => new Response("not json"),
    // A 200 key document with nothing usable is a failed refresh, not a key set.
    "empty key set": async () => Response.json({ keys: [] }),
    "no usable keys": async () =>
      Response.json({ keys: [{ kid: "x", kty: "EC", crv: "P-256" }] }),
    // Importable RSA material that no assertion can ever select.
    "empty key id": async () =>
      Response.json({ keys: [{ ...primary.jwk, kid: "" }] }),
  };
  const token = await sign(primary, ownerClaims());
  for (const [name, fetcher] of Object.entries(outages)) {
    const verifier = new AccessVerifier({ now: () => NOW, fetcher });
    assert.deepEqual(
      await authorizeRequest(owner(token), env, "owner", verifier),
      KEYS_UNAVAILABLE,
      name,
    );
    // Still unavailable, without refetching, during the cooldown.
    assert.deepEqual(
      await authorizeRequest(helper(token), env, "bridge", verifier),
      KEYS_UNAVAILABLE,
      name,
    );
  }
});

/** One verifier whose key endpoint can be switched between serving and failing. */
function switchableAccess(keys: () => Key[]) {
  const state = { now: NOW, failing: false, fetches: 0 };
  const verifier = new AccessVerifier({
    now: () => state.now,
    fetcher: async () => {
      state.fetches++;
      return state.failing
        ? new Response("down", { status: 503 })
        : Response.json({ keys: keys().map((k) => k.jwk) });
    },
  });
  return { state, verifier };
}

test("a warm cache that fails to refresh for a new key reports unavailable and keeps its keys", async () => {
  await fixtures;
  const { state, verifier } = switchableAccess(() => [primary]);
  const current = await sign(primary, ownerClaims());
  assert.equal(
    await authorizeRequest(owner(current), env, "owner", verifier),
    null,
  );
  // Access starts signing with a key this cache has not seen, and the refresh
  // that would fetch it fails: unavailable, not a bad credential.
  state.failing = true;
  state.now += 60_000;
  const next = await sign(rotated, ownerClaims());
  assert.deepEqual(
    await authorizeRequest(owner(next), env, "owner", verifier),
    KEYS_UNAVAILABLE,
  );
  assert.equal(state.fetches, 2);
  // Still unavailable during the cooldown, without another fetch...
  assert.deepEqual(
    await authorizeRequest(owner(next), env, "owner", verifier),
    KEYS_UNAVAILABLE,
  );
  assert.equal(state.fetches, 2);
  // ...while the still-fresh cached key keeps working.
  assert.equal(
    await authorizeRequest(owner(current), env, "owner", verifier),
    null,
  );
  // A key missing from a successfully fetched set is a plain 403.
  state.failing = false;
  state.now += 60_000;
  assert.deepEqual(
    await authorizeRequest(owner(next), env, "owner", verifier),
    { status: 403, error: "Forbidden" },
  );
});

test("a refreshed document with only unselectable keys keeps the warm cache and reports unavailable", async () => {
  await fixtures;
  let published: Record<string, unknown>[] = [primary.jwk];
  let fetches = 0;
  let now = NOW;
  const verifier = new AccessVerifier({
    now: () => now,
    fetcher: async () => {
      fetches++;
      return Response.json({ keys: published });
    },
  });
  const current = await sign(primary, ownerClaims());
  assert.equal(
    await authorizeRequest(owner(current), env, "owner", verifier),
    null,
  );
  published = [{ ...rotated.jwk, kid: "" }];
  now += 60_000;
  const next = await sign(rotated, ownerClaims());
  assert.deepEqual(
    await authorizeRequest(owner(next), env, "owner", verifier),
    KEYS_UNAVAILABLE,
  );
  assert.equal(fetches, 2);
  assert.equal(
    await authorizeRequest(owner(current), env, "owner", verifier),
    null,
  );
});

test("an hourly refresh that fails leaves stale keys unusable and reports unavailable", async () => {
  await fixtures;
  const { state, verifier } = switchableAccess(() => [primary]);
  const token = await sign(primary, ownerClaims());
  assert.equal(
    await authorizeRequest(owner(token), env, "owner", verifier),
    null,
  );
  state.failing = true;
  state.now += 2 * 60 * 60 * 1000;
  const later = await sign(
    primary,
    ownerClaims({ exp: state.now / 1000 + 600 }),
  );
  assert.deepEqual(
    await authorizeRequest(owner(later), env, "owner", verifier),
    KEYS_UNAVAILABLE,
  );
  assert.equal(state.fetches, 2);
});

test("non-finite time claims are refused", async () => {
  await fixtures;
  const { verifier } = fakeAccess(() => [primary]);
  // JSON.parse turns 1e400 into Infinity: an expiry that would never pass.
  const base = JSON.stringify(ownerClaims({ exp: 0, nbf: 0 }));
  for (const text of [
    base.replace('"exp":0', '"exp":1e400').replace('"nbf":0,', ""),
    base
      .replace('"exp":0', `"exp":${NOW / 1000 + 600}`)
      .replace('"nbf":0', '"nbf":-1e400'),
  ]) {
    assert.ok(/1e400/.test(text));
    const head = b64url(JSON.stringify({ alg: "RS256", kid: primary.kid }));
    const body = b64url(text);
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      primary.privateKey,
      new TextEncoder().encode(head + "." + body),
    );
    const token = head + "." + body + "." + b64url(new Uint8Array(signature));
    assert.deepEqual(
      await authorizeRequest(owner(token), env, "owner", verifier),
      { status: 403, error: "Forbidden" },
      text,
    );
  }
});

test("an oversized signing-key response is abandoned without reading it all", async () => {
  await fixtures;
  let pulled = 0;
  const chunk = new Uint8Array(16 * 1024).fill(0x20);
  const verifier = new AccessVerifier({
    now: () => NOW,
    fetcher: async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            pulled++;
            if (pulled > 1000) controller.close();
            else controller.enqueue(chunk);
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
  });
  assert.deepEqual(
    await authorizeRequest(
      owner(await sign(primary, ownerClaims())),
      env,
      "owner",
      verifier,
    ),
    KEYS_UNAVAILABLE,
  );
  // 64 KiB cap / 16 KiB chunks: it stops a few chunks past the limit.
  assert.ok(pulled <= 8, `read ${pulled} chunks`);
  const declared = new AccessVerifier({
    now: () => NOW,
    fetcher: async () =>
      new Response("{}", { headers: { "Content-Length": "10000000" } }),
  });
  assert.deepEqual(
    await authorizeRequest(
      owner(await sign(primary, ownerClaims())),
      env,
      "owner",
      declared,
    ),
    KEYS_UNAVAILABLE,
  );
});

test("cross-origin owner requests are refused even with a valid assertion", async () => {
  await fixtures;
  const { verifier } = fakeAccess(() => [primary]);
  const token = await sign(primary, ownerClaims());
  assert.equal(
    (
      await authorizeRequest(
        owner(token, { Origin: "https://attacker.example" }),
        env,
        "owner",
        verifier,
      )
    )?.status,
    403,
  );
  assert.equal(
    await authorizeRequest(
      owner(token, { Origin: "https://red.example.com" }),
      env,
      "owner",
      verifier,
    ),
    null,
  );
});

test("the helper path needs the service token identity and the bridge key", async () => {
  await fixtures;
  const { verifier } = fakeAccess(() => [primary]);
  const service = await sign(primary, serviceClaims());
  assert.equal(
    await authorizeRequest(helper(service), env, "bridge", verifier),
    null,
  );
  // Bridge key alone, or a wrong bridge key, is not enough in Access mode.
  assert.equal(
    (
      await authorizeRequest(
        request("/api/bridge/poll", {
          Authorization: `Bearer ${BRIDGE_TOKEN}`,
        }),
        env,
        "bridge",
        verifier,
      )
    )?.status,
    401,
  );
  assert.equal(
    (
      await authorizeRequest(
        helper(service, {
          Authorization: "Bearer wrong-bridge-token-that-is-long-enough",
        }),
        env,
        "bridge",
        verifier,
      )
    )?.status,
    401,
  );
  for (const claims of [
    serviceClaims({ common_name: "another-client.access" }),
    serviceClaims({ aud: [OWNER_AUD] }),
    serviceClaims({ common_name: undefined }),
  ])
    assert.equal(
      (
        await authorizeRequest(
          helper(await sign(primary, claims)),
          env,
          "bridge",
          verifier,
        )
      )?.status,
      403,
    );
});

test("owner and service identities never cross roles", async () => {
  await fixtures;
  const { verifier } = fakeAccess(() => [primary]);
  const ownerToken = await sign(primary, ownerClaims());
  const serviceToken = await sign(primary, serviceClaims());
  assert.equal(
    (await authorizeRequest(helper(ownerToken), env, "bridge", verifier))
      ?.status,
    403,
  );
  assert.equal(
    (await authorizeRequest(owner(serviceToken), env, "owner", verifier))
      ?.status,
    403,
  );
  // A token carrying both identities is never an owner identity.
  const mixed = await sign(primary, ownerClaims({ common_name: CLIENT_ID }));
  assert.equal(
    (await authorizeRequest(owner(mixed), env, "owner", verifier))?.status,
    403,
  );
  // Even if both audiences were the same tag, the identity claims keep them apart.
  const sameAud = await sign(
    primary,
    ownerClaims({ aud: [OWNER_AUD, BRIDGE_AUD] }),
  );
  assert.equal(
    (await authorizeRequest(helper(sameAud), env, "bridge", verifier))?.status,
    403,
  );
  const sameAudService = await sign(
    primary,
    serviceClaims({ aud: [OWNER_AUD, BRIDGE_AUD] }),
  );
  assert.equal(
    (await authorizeRequest(owner(sameAudService), env, "owner", verifier))
      ?.status,
    403,
  );
});

test("without Access settings the pasted local keys keep their existing rules", async () => {
  const verifier = new AccessVerifier({
    fetcher: async () => {
      throw new Error("key mode must not fetch signing keys");
    },
  });
  const local = { OWNER_TOKEN, BRIDGE_TOKEN };
  const bearer = (path: string, token: string, extra = {}) =>
    request(path, { Authorization: `Bearer ${token}`, ...extra });
  assert.equal(
    await authorizeRequest(
      bearer("/api/state", OWNER_TOKEN),
      local,
      "owner",
      verifier,
    ),
    null,
  );
  assert.equal(
    await authorizeRequest(
      bearer("/api/bridge/poll", BRIDGE_TOKEN),
      local,
      "bridge",
      verifier,
    ),
    null,
  );
  assert.deepEqual(
    await authorizeRequest(
      bearer("/api/state", BRIDGE_TOKEN),
      local,
      "owner",
      verifier,
    ),
    { status: 401, error: "Unauthorized" },
  );
  assert.deepEqual(
    await authorizeRequest(
      bearer("/api/bridge/poll", OWNER_TOKEN),
      local,
      "bridge",
      verifier,
    ),
    { status: 401, error: "Unauthorized bridge" },
  );
  assert.equal(
    (
      await authorizeRequest(
        bearer("/api/state", OWNER_TOKEN, {
          Origin: "https://attacker.example",
        }),
        local,
        "owner",
        verifier,
      )
    )?.status,
    401,
  );
  assert.equal(
    (
      await authorizeRequest(
        bearer("/api/bridge/poll", BRIDGE_TOKEN),
        { OWNER_TOKEN: BRIDGE_TOKEN, BRIDGE_TOKEN },
        "bridge",
        verifier,
      )
    )?.status,
    401,
  );
  // An Access assertion is not a credential in key mode.
  assert.equal(
    (await authorizeRequest(owner("a.b.c"), local, "owner", verifier))?.status,
    401,
  );
});

test("the hosted marker refuses local keys when every Access binding is missing", async () => {
  await fixtures;
  const verifier = new AccessVerifier({
    fetcher: async () => {
      throw new Error("a missing configuration must not fetch");
    },
  });
  const bearer = (path: string, token: string) =>
    request(path, { Authorization: `Bearer ${token}` });
  // A redeploy that dropped every Access binding, with valid local keys left.
  for (const marker of ["true", "", "false", "yes"]) {
    const hosted = { ACCESS_REQUIRED: marker, OWNER_TOKEN, BRIDGE_TOKEN };
    assert.throws(() => accessSettings(hosted), marker);
    assert.deepEqual(
      await authorizeRequest(
        bearer("/api/state", OWNER_TOKEN),
        hosted,
        "owner",
        verifier,
      ),
      { status: 503, error: "Access configuration is unavailable" },
      marker,
    );
    assert.deepEqual(
      await authorizeRequest(
        bearer("/api/bridge/poll", BRIDGE_TOKEN),
        hosted,
        "bridge",
        verifier,
      ),
      { status: 503, error: "Access configuration is unavailable" },
      marker,
    );
  }
  // With the marker and complete settings, Access mode works as usual.
  const { verifier: keys } = fakeAccess(() => [primary]);
  assert.equal(
    await authorizeRequest(
      owner(await sign(primary, ownerClaims())),
      { ...env, ACCESS_REQUIRED: "true" },
      "owner",
      keys,
    ),
    null,
  );
});

test("partial or invalid Access settings fail closed instead of falling back", async () => {
  assert.equal(accessSettings({}), null);
  assert.equal(accessSettings({ OWNER_TOKEN, BRIDGE_TOKEN }), null);
  const verifier = new AccessVerifier({
    fetcher: async () => {
      throw new Error("misconfiguration must not fetch");
    },
  });
  const blank = {
    ACCESS_TEAM_DOMAIN: "",
    ACCESS_OWNER_AUD: "",
    ACCESS_OWNER_EMAIL: "",
    ACCESS_BRIDGE_AUD: "",
    ACCESS_BRIDGE_CLIENT_ID: "",
  };
  const partials = [
    // Bindings that exist but are blank are a deployment expecting Access.
    blank,
    { ACCESS_TEAM_DOMAIN: "" },
    { ACCESS_BRIDGE_CLIENT_ID: "" },
    { ACCESS_TEAM_DOMAIN: TEAM },
    { ...env, ACCESS_BRIDGE_CLIENT_ID: "" },
    { ...env, ACCESS_OWNER_EMAIL: "" },
    { ...env, ACCESS_TEAM_DOMAIN: "https://example.com" },
    { ...env, ACCESS_TEAM_DOMAIN: "http://example-team.cloudflareaccess.com" },
    { ...env, ACCESS_OWNER_EMAIL: "not-an-email" },
    { ...env, ACCESS_BRIDGE_AUD: OWNER_AUD },
    { ...env, ACCESS_TEAM_DOMAIN: "example-team.cloudflareaccess.com" },
    { ...env, ACCESS_TEAM_DOMAIN: TEAM + "/" },
    { ...env, ACCESS_TEAM_DOMAIN: "https://Example-Team.cloudflareaccess.com" },
    { ...env, ACCESS_TEAM_DOMAIN: ` ${TEAM}` },
    { ...env, ACCESS_OWNER_AUD: `${OWNER_AUD},second-owner-aud` },
    { ...env, ACCESS_BRIDGE_AUD: ` ${BRIDGE_AUD}` },
  ];
  for (const partial of partials) {
    assert.throws(() => accessSettings(partial), JSON.stringify(partial));
    for (const role of ["owner", "bridge"] as const)
      assert.deepEqual(
        await authorizeRequest(
          request("/api/state", { Authorization: `Bearer ${OWNER_TOKEN}` }),
          { ...partial, OWNER_TOKEN },
          role,
          verifier,
        ),
        { status: 503, error: "Access configuration is unavailable" },
      );
  }
  const parsed = accessSettings(env);
  assert.equal(parsed?.issuer, TEAM);
  assert.equal(parsed?.certsUrl, TEAM + "/cdn-cgi/access/certs");
  assert.equal(parsed?.owner.audience, OWNER_AUD);
  assert.equal(parsed?.bridge.audience, BRIDGE_AUD);
});
