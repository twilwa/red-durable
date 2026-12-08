import { authorized } from "./security.ts";

/**
 * Cloudflare Access validation for the hosted build. With static assets and
 * run_worker_first the router does not hand the Worker a verified identity, so
 * the Worker checks the Cf-Access-Jwt-Assertion header itself, at the entry
 * point and again inside the Durable Object.
 *
 * Without any ACCESS_* binding the pasted local keys keep working unchanged;
 * that mode is for local development only. The hosted target is marked with
 * ACCESS_REQUIRED="true", so it never enters that mode. Any partial, blank or invalid Access
 * binding fails closed and never falls back to the pasted keys.
 */
export interface AccessEnvironment {
  /** Checked-in marker on the hosted target: Access is required even if every binding is gone. */
  ACCESS_REQUIRED?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_OWNER_AUD?: string;
  ACCESS_OWNER_EMAIL?: string;
  ACCESS_BRIDGE_AUD?: string;
  ACCESS_BRIDGE_CLIENT_ID?: string;
  OWNER_TOKEN?: string;
  BRIDGE_TOKEN?: string;
}
export type AccessRole = "owner" | "bridge";
export interface AccessSettings {
  issuer: string;
  certsUrl: string;
  owner: { audience: string; email: string };
  bridge: { audience: string; clientId: string };
}
export interface AccessDenial {
  status: number;
  error: string;
}
type Fetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const ACCESS_KEYS = [
  "ACCESS_TEAM_DOMAIN",
  "ACCESS_OWNER_AUD",
  "ACCESS_OWNER_EMAIL",
  "ACCESS_BRIDGE_AUD",
  "ACCESS_BRIDGE_CLIENT_ID",
] as const;
const MAX_ASSERTION = 16_384;
const MAX_CERTS_BYTES = 65_536;
const CLOCK_LEEWAY_SECONDS = 60;
const KEY_TTL_MS = 60 * 60 * 1000;
const REFETCH_COOLDOWN_MS = 30_000;
const UNAVAILABLE: AccessDenial = {
  status: 503,
  error: "Access configuration is unavailable",
};
const FORBIDDEN: AccessDenial = { status: 403, error: "Forbidden" };
// The signing keys could not be fetched and none are usable: still closed, but
// not reported as a bad credential.
const KEYS_UNAVAILABLE: AccessDenial = {
  status: 503,
  error: "Access verification is unavailable",
};
const UNAVAILABLE_KEYS = "unavailable";

export class AccessConfigError extends Error {}

/**
 * Returns null in local key mode (no ACCESS_* binding at all). A binding that
 * exists but is blank means the deployment expects Access, so it throws, as do
 * partial or invalid settings.
 */
export function accessSettings(env: AccessEnvironment): AccessSettings | null {
  // The hosted target carries ACCESS_REQUIRED="true", so a redeploy that drops
  // every Access binding fails closed instead of reopening the local keys.
  if (env.ACCESS_REQUIRED !== undefined && env.ACCESS_REQUIRED !== "true")
    throw new AccessConfigError("Invalid Access requirement marker");
  if (
    env.ACCESS_REQUIRED === undefined &&
    ACCESS_KEYS.every((key) => env[key] === undefined)
  )
    return null;
  const values = ACCESS_KEYS.map((key) => env[key] ?? "");
  if (values.some((value) => !value))
    throw new AccessConfigError("Incomplete Access settings");
  const [team, ownerAud, email, bridgeAud, clientId] = values;
  if (
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(
      team,
    )
  )
    throw new AccessConfigError("Invalid Access team domain");
  if (!/^[^\s@]+@[^\s@]+$/.test(email))
    throw new AccessConfigError("Invalid Access owner email");
  if (!/^[\x21-\x7e]{1,256}$/.test(clientId))
    throw new AccessConfigError("Invalid Access service token client ID");
  for (const aud of [ownerAud, bridgeAud])
    if (!/^[\x21-\x7e]{1,256}$/.test(aud) || aud.includes(","))
      throw new AccessConfigError("Invalid Access audience");
  if (ownerAud === bridgeAud)
    throw new AccessConfigError(
      "Owner and helper Access applications must differ",
    );
  return {
    issuer: team,
    certsUrl: team + "/cdn-cgi/access/certs",
    owner: { audience: ownerAud, email: email.toLowerCase() },
    bridge: { audience: bridgeAud, clientId },
  };
}

/** Reads at most `limit` bytes, abandoning the body as soon as it is exceeded. */
async function readCapped(
  response: Response,
  limit: number,
): Promise<string | null> {
  const declared = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return null;
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

interface KeySet {
  keys: Map<string, CryptoKey>;
  fetchedAt: number;
  attemptedAt: number;
  /** The most recent refresh attempt failed; a key-ID miss is then unverifiable. */
  refreshFailed: boolean;
  pending?: Promise<void>;
}

function decode(part: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error("Invalid base64url");
  const binary = atob(
    part.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (part.length % 4)) % 4),
  );
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function decodeJson(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(decode(part)));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid JWT segment");
  return value as Record<string, unknown>;
}

/**
 * Verifies RS256 Access assertions against the team's published signing keys.
 * Keys are cached per team, refreshed hourly, and refetched on an unknown key ID
 * (rotation) at most once per cooldown so junk key IDs cannot hammer the endpoint.
 */
export class AccessVerifier {
  #fetcher: Fetcher;
  #now: () => number;
  #sets = new Map<string, KeySet>();
  constructor(options: { fetcher?: Fetcher; now?: () => number } = {}) {
    this.#fetcher =
      options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? (() => Date.now());
  }

  /**
   * Returns the verified claims, null for an invalid token, or "unavailable"
   * when the signing keys cannot be fetched and none are usable.
   */
  async verify(
    token: string,
    settings: AccessSettings,
    audience: string,
  ): Promise<Record<string, unknown> | null | typeof UNAVAILABLE_KEYS> {
    try {
      if (token.length > MAX_ASSERTION) return null;
      const parts = token.split(".");
      if (parts.length !== 3) return null;
      const header = decodeJson(parts[0]);
      if (
        header.alg !== "RS256" ||
        typeof header.kid !== "string" ||
        !header.kid
      )
        return null;
      const signature = decode(parts[2]);
      const claims = decodeJson(parts[1]);
      const key = await this.#key(settings.certsUrl, header.kid);
      if (key === UNAVAILABLE_KEYS) return UNAVAILABLE_KEYS;
      if (!key) return null;
      const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        key,
        signature,
        new TextEncoder().encode(parts[0] + "." + parts[1]),
      );
      if (!valid) return null;
      const now = this.#now() / 1000;
      const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (
        claims.iss !== settings.issuer ||
        !aud.includes(audience) ||
        typeof claims.exp !== "number" ||
        !Number.isFinite(claims.exp) ||
        claims.exp + CLOCK_LEEWAY_SECONDS <= now ||
        (claims.nbf !== undefined &&
          (typeof claims.nbf !== "number" ||
            !Number.isFinite(claims.nbf) ||
            claims.nbf - CLOCK_LEEWAY_SECONDS > now))
      )
        return null;
      return claims;
    } catch {
      return null;
    }
  }

  async #key(
    certsUrl: string,
    kid: string,
  ): Promise<CryptoKey | undefined | typeof UNAVAILABLE_KEYS> {
    let set = this.#sets.get(certsUrl);
    if (!set) {
      set = {
        keys: new Map(),
        fetchedAt: -Infinity,
        attemptedAt: -Infinity,
        refreshFailed: false,
      };
      this.#sets.set(certsUrl, set);
    }
    const now = this.#now();
    const stale = now - set.fetchedAt >= KEY_TTL_MS;
    if (
      (stale || !set.keys.has(kid)) &&
      (set.pending || now - set.attemptedAt >= REFETCH_COOLDOWN_MS)
    ) {
      if (!set.pending) {
        set.attemptedAt = now;
        const target = set;
        target.pending = this.#refresh(certsUrl, target).finally(() => {
          target.pending = undefined;
        });
      }
      await set.pending;
    }
    // Fail closed: stale keys are not used after a failed refresh.
    if (this.#now() - set.fetchedAt >= KEY_TTL_MS) return UNAVAILABLE_KEYS;
    const key = set.keys.get(kid);
    // A miss is only a verified miss against a successfully fetched key set.
    if (!key && set.refreshFailed) return UNAVAILABLE_KEYS;
    return key;
  }

  async #refresh(certsUrl: string, set: KeySet): Promise<void> {
    // Any early return below leaves the previous keys and marks the attempt failed.
    set.refreshFailed = true;
    try {
      const response = await this.#fetcher(certsUrl, {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        return;
      }
      const text = await readCapped(response, MAX_CERTS_BYTES);
      if (text === null) return;
      const body = JSON.parse(text) as { keys?: unknown };
      if (!Array.isArray(body.keys)) return;
      const keys = new Map<string, CryptoKey>();
      for (const jwk of body.keys as Record<string, unknown>[]) {
        if (
          !jwk ||
          jwk.kty !== "RSA" ||
          // Same rule as the assertion header: a key nothing can select is unusable.
          typeof jwk.kid !== "string" ||
          !jwk.kid ||
          typeof jwk.n !== "string" ||
          typeof jwk.e !== "string" ||
          (jwk.alg !== undefined && jwk.alg !== "RS256") ||
          (jwk.use !== undefined && jwk.use !== "sig")
        )
          continue;
        keys.set(
          jwk.kid,
          await crypto.subtle.importKey(
            "jwk",
            { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"],
          ),
        );
      }
      // A document with no usable signing key is a failed refresh, not a key set.
      if (!keys.size) return;
      set.keys = keys;
      set.fetchedAt = this.#now();
      set.refreshFailed = false;
    } catch {
      // Unreachable or malformed key endpoints leave the previous state; callers fail closed.
    }
  }
}

const sharedVerifier = new AccessVerifier();

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}

/**
 * The single owner/helper authorization decision, used by the Worker entry and
 * again by the Durable Object. Returns null when the request is authorized.
 * Error bodies are fixed strings and never say which check failed.
 */
export async function authorizeRequest(
  request: Request,
  env: AccessEnvironment,
  role: AccessRole,
  verifier: AccessVerifier = sharedVerifier,
): Promise<AccessDenial | null> {
  let settings: AccessSettings | null;
  try {
    settings = accessSettings(env);
  } catch {
    return UNAVAILABLE;
  }
  const unauthorized: AccessDenial = {
    status: 401,
    error: role === "bridge" ? "Unauthorized bridge" : "Unauthorized",
  };
  // Existing helper credential rules stay in force in both modes.
  if (
    role === "bridge" &&
    (!env.BRIDGE_TOKEN || env.BRIDGE_TOKEN === env.OWNER_TOKEN)
  )
    return unauthorized;
  if (!settings) {
    const ok = await authorized(
      request,
      role === "bridge" ? env.BRIDGE_TOKEN : env.OWNER_TOKEN,
    );
    return ok ? null : unauthorized;
  }
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!assertion) return unauthorized;
  if (role === "owner" && !sameOrigin(request)) return FORBIDDEN;
  const claims = await verifier.verify(
    assertion,
    settings,
    role === "owner" ? settings.owner.audience : settings.bridge.audience,
  );
  if (claims === UNAVAILABLE_KEYS) return KEYS_UNAVAILABLE;
  if (!claims) return FORBIDDEN;
  if (role === "owner") {
    // A user identity: the configured email, and never a service-token identity.
    if (
      typeof claims.email !== "string" ||
      claims.email.toLowerCase() !== settings.owner.email ||
      (claims.common_name !== undefined && claims.common_name !== "")
    )
      return FORBIDDEN;
    return null;
  }
  // A service-token identity for the configured client, never a user identity.
  if (
    claims.common_name !== settings.bridge.clientId ||
    (claims.email !== undefined && claims.email !== "")
  )
    return FORBIDDEN;
  return (await authorized(request, env.BRIDGE_TOKEN)) ? null : unauthorized;
}
