import { authorized } from "./security.ts";

/**
 * Cloudflare Access validation for the hosted build. With static assets and
 * run_worker_first the router does not hand the Worker a verified identity, so
 * the Worker checks the Cf-Access-Jwt-Assertion header itself, at the entry
 * point and again inside the Durable Object.
 *
 * Without any ACCESS_* setting the pasted local keys keep working unchanged;
 * that mode is for local development only. Any partial or invalid Access
 * setting fails closed and never falls back to the pasted keys.
 */
export interface AccessEnvironment {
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
  owner: { audiences: string[]; email: string };
  bridge: { audiences: string[]; clientId: string };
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

export class AccessConfigError extends Error {}

function audiences(value: string): string[] {
  const list = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (!list.length || list.some((item) => !/^[\x21-\x7e]{1,256}$/.test(item)))
    throw new AccessConfigError("Invalid Access audience");
  return list;
}

/** Returns null in local key mode; throws when Access settings are partial or invalid. */
export function accessSettings(env: AccessEnvironment): AccessSettings | null {
  const values = ACCESS_KEYS.map((key) => env[key]?.trim() ?? "");
  if (values.every((value) => !value)) return null;
  if (values.some((value) => !value))
    throw new AccessConfigError("Incomplete Access settings");
  const [team, ownerAud, email, bridgeAud, clientId] = values;
  const domain =
    /^(?:https:\/\/)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.cloudflareaccess\.com\/?$/i.exec(
      team,
    );
  if (!domain) throw new AccessConfigError("Invalid Access team domain");
  if (!/^[^\s@]+@[^\s@]+$/.test(email))
    throw new AccessConfigError("Invalid Access owner email");
  if (!/^[\x21-\x7e]{1,256}$/.test(clientId))
    throw new AccessConfigError("Invalid Access service token client ID");
  const owner = audiences(ownerAud);
  const bridge = audiences(bridgeAud);
  if (owner.some((aud) => bridge.includes(aud)))
    throw new AccessConfigError(
      "Owner and helper Access applications must differ",
    );
  const issuer = `https://${domain[1].toLowerCase()}.cloudflareaccess.com`;
  return {
    issuer,
    certsUrl: issuer + "/cdn-cgi/access/certs",
    owner: { audiences: owner, email: email.toLowerCase() },
    bridge: { audiences: bridge, clientId },
  };
}

interface KeySet {
  keys: Map<string, CryptoKey>;
  fetchedAt: number;
  attemptedAt: number;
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

  /** Returns the verified claims, or null for any invalid or unverifiable token. */
  async verify(
    token: string,
    settings: AccessSettings,
    acceptedAudiences: string[],
  ): Promise<Record<string, unknown> | null> {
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
        !aud.some(
          (value) =>
            typeof value === "string" && acceptedAudiences.includes(value),
        ) ||
        typeof claims.exp !== "number" ||
        claims.exp + CLOCK_LEEWAY_SECONDS <= now ||
        (claims.nbf !== undefined &&
          (typeof claims.nbf !== "number" ||
            claims.nbf - CLOCK_LEEWAY_SECONDS > now))
      )
        return null;
      return claims;
    } catch {
      return null;
    }
  }

  async #key(certsUrl: string, kid: string): Promise<CryptoKey | undefined> {
    let set = this.#sets.get(certsUrl);
    if (!set) {
      set = { keys: new Map(), fetchedAt: -Infinity, attemptedAt: -Infinity };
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
    if (this.#now() - set.fetchedAt >= KEY_TTL_MS) return undefined;
    return set.keys.get(kid);
  }

  async #refresh(certsUrl: string, set: KeySet): Promise<void> {
    try {
      const response = await this.#fetcher(certsUrl, {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      if (response.status !== 200) return;
      const text = await response.text();
      if (text.length > MAX_CERTS_BYTES) return;
      const body = JSON.parse(text) as { keys?: unknown };
      if (!Array.isArray(body.keys)) return;
      const keys = new Map<string, CryptoKey>();
      for (const jwk of body.keys as Record<string, unknown>[]) {
        if (
          !jwk ||
          jwk.kty !== "RSA" ||
          typeof jwk.kid !== "string" ||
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
      set.keys = keys;
      set.fetchedAt = this.#now();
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
    role === "owner" ? settings.owner.audiences : settings.bridge.audiences,
  );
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
