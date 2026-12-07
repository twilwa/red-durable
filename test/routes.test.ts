import { test } from "node:test";
import assert from "node:assert/strict";
import { refuseUnsupportedRequest } from "../src/routes.ts";

// The guard runs at the Worker entry and at the Durable Object's fetch entry,
// before the Agents SDK can route a request on its own.
const at = (
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {},
) => new Request("https://red.example.com" + path, init);
const upgrade = { Upgrade: "websocket", Connection: "Upgrade" };

test("the helper prefix reaches only its two POST routes", () => {
  assert.equal(
    refuseUnsupportedRequest(at("/api/bridge/poll", { method: "POST" })),
    null,
  );
  assert.equal(
    refuseUnsupportedRequest(at("/api/bridge/result", { method: "POST" })),
    null,
  );
  for (const method of ["GET", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"])
    assert.equal(
      refuseUnsupportedRequest(at("/api/bridge/poll", { method }))?.status,
      405,
      method,
    );
  for (const path of [
    "/api/bridge/",
    "/api/bridge/poll/",
    "/api/bridge/poll/extra",
    "/api/bridge/state",
    "/api/bridge/../state",
    "/api/bridge/POLL",
  ])
    assert.equal(
      refuseUnsupportedRequest(at(path, { method: "POST" }))?.status,
      // "/api/bridge/../state" normalizes to an owner route, which passes here
      // and is left to the owner check.
      new URL("https://x" + path).pathname.startsWith("/api/bridge/")
        ? 404
        : undefined,
      path,
    );
});

test("WebSocket upgrades are refused on every route, including the helper's", () => {
  for (const path of [
    "/api/bridge/poll",
    "/api/state",
    "/api/discord/inbox",
    "/agents/red-agent/default",
    "/",
  ])
    assert.deepEqual(
      refuseUnsupportedRequest(at(path, { headers: upgrade })),
      { status: 400, error: "Unsupported transport" },
      path,
    );
  // Any Upgrade header, whatever its case or protocol.
  assert.equal(
    refuseUnsupportedRequest(
      at("/api/bridge/poll", { method: "POST", headers: { Upgrade: "h2c" } }),
    )?.status,
    400,
  );
});

test("ordinary owner and transport routes pass to their own checks", () => {
  for (const [path, method] of [
    ["/api/state", "GET"],
    ["/api/chat", "POST"],
    ["/api/discord/inbox", "POST"],
    ["/health", "GET"],
    ["/", "GET"],
  ])
    assert.equal(refuseUnsupportedRequest(at(path, { method })), null, path);
});
