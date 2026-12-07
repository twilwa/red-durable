/**
 * Transport and route allowlist applied before dispatch, at the Worker entry and
 * again at the Durable Object's fetch entry (ahead of the Agents SDK's own
 * routing, which would otherwise accept WebSocket upgrades and framework
 * routes). Red uses no WebSockets. The helper prefix reaches exactly its two
 * POST routes; everything else under it is refused here, and the existing
 * owner/helper credential checks still run afterwards.
 */
export const HELPER_PREFIX = "/api/bridge/";
const HELPER_ROUTES = new Set(["/api/bridge/poll", "/api/bridge/result"]);

export function refuseUnsupportedRequest(
  request: Request,
): { status: number; error: string } | null {
  if (request.headers.has("Upgrade"))
    return { status: 400, error: "Unsupported transport" };
  const path = new URL(request.url).pathname;
  if (!path.startsWith(HELPER_PREFIX)) return null;
  if (!HELPER_ROUTES.has(path)) return { status: 404, error: "Not found" };
  if (request.method !== "POST")
    return { status: 405, error: "Method not allowed" };
  return null;
}
