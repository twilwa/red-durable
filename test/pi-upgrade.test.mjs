import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { obj, str } from "@earendil-works/pi-schema";
import {
  Harness,
  createRegistry,
  defineExtension,
  defineTool,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { PINNED_DOCS } from "../src/skill-docs.ts";

const PI_VERSION = "1.6.1";
const json = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

function restore(fixture) {
  const dir = mkdtempSync(join(tmpdir(), "red-pi-upgrade-"));
  const path = join(dir, "pi.sqlite");
  const db = new DatabaseSync(path);
  db.exec(fixture.sql);
  db.close();
  return { dir, path };
}

function schemaVersion(path, table) {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(`SELECT version FROM ${table} WHERE singleton = 1`).get()
      .version;
  } finally {
    db.close();
  }
}

test("Pi packages, lockfile and installed documentation stay exactly aligned", () => {
  const manifest = json("../package.json");
  const lock = json("../package-lock.json");
  for (const name of ["chord", "pi-ai", "pi-durable", "pi-schema"]) {
    const pkg = `@earendil-works/${name}`;
    assert.equal(manifest.dependencies[pkg], PI_VERSION);
    assert.equal(lock.packages[""].dependencies[pkg], PI_VERSION);
    assert.equal(lock.packages[`node_modules/${pkg}`].version, PI_VERSION);
    assert.equal(
      json(`../node_modules/${pkg}/package.json`).version,
      PI_VERSION,
    );
  }
  assert.equal(manifest.dependencies.agents, "0.34.1");
  assert.equal(lock.packages["node_modules/agents"].version, "0.34.1");
  const readme = readFileSync(
    new URL(
      "../node_modules/@earendil-works/pi-durable/README.md",
      import.meta.url,
    ),
    "utf8",
  );
  assert.equal(PINNED_DOCS[0].version, PI_VERSION);
  assert.equal(PINNED_DOCS[0].content, readme);
  assert.equal(
    PINNED_DOCS[0].sha256,
    createHash("sha256").update(readme).digest("hex"),
  );
});

test(
  "real 1.3.0 store killed mid-run reopens on 1.6.1 without replaying unsafe work",
  { timeout: 10000 },
  async () => {
    // Captured by killing a real 1.3.0 process mid-tool (see the generator); synthetic data only.
    const fixture = json("./fixtures/pi-durable-1.3.0.json");
    const { dir, path } = restore(fixture);
    assert.equal(schemaVersion(path, "pi_durable_schema"), 1);
    const executions = [];
    const registry = createRegistry();
    registry.install(
      defineExtension({
        name: "upgrade-fixture",
        tools: [
          defineTool({
            name: "fixture",
            parameters: obj({ step: str() }),
            description: "Synthetic fixture only",
            replay: "unsafe",
            execute: async ({ step }) => {
              executions.push(step);
              return {
                output: [{ type: "text", text: `Synthetic ${step} output` }],
              };
            },
          }),
        ],
      }),
    );
    // Labelled fake model: the faux provider named "fixture", as in the 1.3.0 run.
    const faux = fauxProvider({
      provider: "fixture",
      models: [{ id: "fixture-model" }],
    });
    faux.setResponses([fauxAssistantMessage("Synthetic final answer")]);
    const models = createModels();
    models.setProvider(faux.provider);
    const options = {
      models,
      registry,
      settings: { toolExecution: "sequential", compaction: { enabled: false } },
    };
    const open = async () =>
      Harness.open(
        await openNodeSqliteStorage(path, { prefix: "pi_" }),
        options,
        context,
      );
    let harness;
    try {
      harness = await open();
      const root = await harness.root(context);
      await root.waitForIdle(context);
      assert.deepEqual(
        executions,
        ["pending"],
        "only the never-started call runs",
      );
      assert.equal(
        faux.state.callCount,
        1,
        "one model request finishes the run",
      );

      const interrupted = await harness.getTask(
        fixture.ids.interrupted,
        context,
      );
      assert.equal(interrupted.version, 4);
      assert.equal(interrupted.state.status, "terminal");
      assert.equal(interrupted.state.outcome.status, "failed");
      const generation = await harness.getTask(fixture.ids.generation, context);
      assert.equal(generation.version, 3);
      assert.equal(generation.state.status, "terminal");

      const entries = (
        await root.entries({ order: "ascending" }, 100, undefined, context)
      ).items;
      const byId = new Map(entries.map((e) => [e.id, e]));
      const user = byId.get(fixture.ids.user);
      assert.equal(user.model[0].content, "Synthetic upgrade fixture prompt");
      const assistant = byId.get(fixture.ids.assistant);
      assert.deepEqual(
        assistant.model[0].content.map((c) => c.id),
        ["call-interrupted", "call-pending"],
      );
      const results = entries.filter((e) => e.kind === "pi.tool-result");
      const resultFor = (id) =>
        JSON.stringify(results.find((e) => e.model[0].toolCallId === id).model);
      assert.equal(results.length, 2);
      assert.match(resultFor("call-interrupted"), /interrupted/);
      assert.match(resultFor("call-pending"), /Synthetic pending output/);
      const last = entries.at(-1);
      assert.equal(last.kind, "pi.assistant");
      assert.match(JSON.stringify(last.model), /Synthetic final answer/);
      await harness.close(context);
      harness = undefined;
      assert.equal(schemaVersion(path, "pi_durable_schema"), 2);

      harness = await open();
      await (await harness.root(context)).waitForIdle(context);
      assert.deepEqual(
        executions,
        ["pending"],
        "reopen must not repeat tool work",
      );
      assert.equal(
        faux.state.callCount,
        1,
        "reopen must not repeat model work",
      );
      const again = (
        await (
          await harness.root(context)
        ).entries({ order: "ascending" }, 100, undefined, context)
      ).items;
      assert.deepEqual(
        again.map((e) => e.id),
        entries.map((e) => e.id),
      );
    } finally {
      await harness?.close(context);
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test(
  "real 1.1.0 SQLite reopens on 1.6.1 and migrates tools without replaying unsafe work",
  { timeout: 10000 },
  async () => {
    // Generated by the real 1.1.0 harness, containing only synthetic tool calls.
    const fixture = json("./fixtures/pi-durable-1.1.0.json");
    const { dir, path } = restore(fixture);
    let executions = 0;
    const registry = createRegistry();
    registry.install(
      defineExtension({
        name: "upgrade-fixture",
        tools: [
          defineTool({
            name: "fixture",
            parameters: obj({}),
            description: "Synthetic fixture only",
            replay: "unsafe",
            execute: async () => {
              executions++;
              return {
                output: [{ type: "text", text: "Synthetic upgrade output" }],
              };
            },
          }),
        ],
      }),
    );
    let harness;
    try {
      harness = await Harness.open(
        await openNodeSqliteStorage(path),
        { models: createModels(), registry },
        context,
      );
      await harness.waitForIdle(context);
      assert.equal(executions, 1, "only the never-started task may execute");
      for (const id of [fixture.ids.pending, fixture.ids.interrupted]) {
        const task = await harness.getTask(id, context);
        assert.equal(task.version, 4);
        assert.equal(task.input.kind, "model");
        assert.equal(task.state.status, "terminal");
        assert.equal(
          task.state.outcome.status,
          id === fixture.ids.pending ? "completed" : "failed",
        );
        const result = await harness.commit(
          (tx) => tx.entry(task.state.outcome.result.entryId),
          context,
        );
        const text = JSON.stringify(result.model);
        if (id === fixture.ids.pending)
          assert.match(text, /Synthetic upgrade output/);
        else assert.match(text, /interrupted/);
      }
      await harness.close(context);
      harness = await Harness.open(
        await openNodeSqliteStorage(path),
        { models: createModels(), registry },
        context,
      );
      await harness.waitForIdle(context);
      assert.equal(executions, 1, "reopen must not repeat completed tool work");
      const original = await harness.commit(
        (tx) => tx.entry(fixture.ids.assistant),
        context,
      );
      assert.equal(original.model[0].content[0].id, "legacy-call");
    } finally {
      await harness?.close(context);
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
