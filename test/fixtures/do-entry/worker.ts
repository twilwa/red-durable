// Test-only Worker for test/runtime.mjs. It forwards every request straight to
// the RedAgent Durable Object, skipping the production Worker's guard, so the
// suite can exercise the object's own fetch entry. Never deployed.
export * from "../../../src/index.ts";

export default {
  fetch(request: Request, env: { RED: DurableObjectNamespace }) {
    const name = request.headers.get("X-Session") ?? "default";
    return env.RED.get(env.RED.idFromName(name)).fetch(request);
  },
};
