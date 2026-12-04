// Provenance for pi-durable-1.3.0.json. Not run by the test suite: it needs an
// install of the 1.3.0 packages (git archive of the pre-upgrade commit, npm ci).
// Run: node generate-pi-durable-1.3.0.mjs <db>; kill -9 the process after it
// prints STARTED; then dump the database with sqlite3 .dump into the fixture.
// Generates a synthetic Pi Durable 1.3.0 SQLite store with an in-flight run.
// Fake model (pi-ai faux provider) and synthetic tool only; no user data, credentials or provider calls.
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, Type } from "@earendil-works/pi-ai";
import {
  fauxProvider,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  Harness,
  createRegistry,
  defineExtension,
  defineTool,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const path = process.argv[2];
setInterval(() => {}, 1000); // keep the process alive until it is killed mid-run
const faux = fauxProvider({
  provider: "fixture",
  models: [{ id: "fixture-model" }],
});
faux.setResponses([
  fauxAssistantMessage(
    [
      fauxToolCall(
        "fixture",
        { step: "interrupted" },
        { id: "call-interrupted" },
      ),
      fauxToolCall("fixture", { step: "pending" }, { id: "call-pending" }),
    ],
    { stopReason: "toolUse" },
  ),
]);
const models = createModels();
models.setProvider(faux.provider);
const registry = createRegistry();
registry.install(
  defineExtension({
    name: "upgrade-fixture",
    tools: [
      defineTool({
        name: "fixture",
        description: "Synthetic fixture only",
        parameters: Type.Object({ step: Type.String() }),
        replay: "unsafe",
        execute: async ({ step }) => {
          process.stdout.write("STARTED " + step + "\n");
          await new Promise(() => {});
          return { output: [{ type: "text", text: "unreachable" }] };
        },
      }),
    ],
  }),
);
const harness = await Harness.open(
  await openNodeSqliteStorage(path, { prefix: "pi_" }),
  {
    models,
    registry,
    settings: { toolExecution: "sequential", compaction: { enabled: false } },
  },
  context,
);
const root = await harness.root(context, {
  agent: { model: { provider: "fixture", modelId: "fixture-model" } },
});
await root.submit(
  {
    type: "input",
    content: "Synthetic upgrade fixture prompt",
    requestId: "fixture-request-1",
  },
  context,
);
harness.resume();
await new Promise(() => {});
