# red-durable

A personal, persistent AI companion built on Pi Durable and Cloudflare Durable Objects. It has a recoverable conversation, an evidence-linked memory tree, a versioned persona charter, commitments, operational self-inspection, and a bounded ability to rewrite its executable behavior.

**Status: locally tested development prototype. Not deployed, signed in, or production-certified.** The subscription bridge has been tested using simulated model responses; no live subscription inference has been claimed. The optional Cloudflare Container target is an explicitly disabled integration scaffold.

> **One-way store upgrade.** This build runs Pi Durable 1.6.1. Opening a store
> written by an earlier Red build (Pi 1.3.0) migrates it, and the earlier build
> can never open it again. Such a store is refused until the owner backs it up
> and sets `ALLOW_PI_STORE_UPGRADE="true"`. See
> [Upgrading an existing store](#upgrading-an-existing-store).

## Architecture

```text
Private browser UI
        │ owner authentication
        ▼
Cloudflare Worker → one RedAgent Durable Object per personal session
                       ├─ Pi Durable harness / alarm recovery
                       ├─ append-only originals + OptMem summary tree
                       ├─ persona charter, evidence, beliefs, commitments
                       ├─ bounded telemetry + proposed/active skill versions
                       ├─ isolated Code Mode → named capabilities only
                       ├─ versioned MutableAgent facet, its own SQLite
                       └─ durable inference queue
                                      ▲
                       outbound HTTPS poll/result
                                      │
                       personal Node/Pi subscription bridge
                       Mac or self-hosted cloud VM
                       OAuth session stays on that host
```

The bridge calls the model. Tools execute in the Durable Object under separate capability controls. The bridge credential cannot use owner activation routes. A laptop is not required during operation when the bridge runs on a personal cloud VM.

## Browser interface

A conversation-first desktop/mobile interface is included. Optional navigation
and an **About red** inspector expose personality, attributed memories,
commitments, learned skills, behavior-revision review and connection details.
The same session name returns to the same Durable Object on every device.

Its layout and interaction patterns adapt IndyDevDan's MIT-licensed Durable Pi
playground, with attribution retained. red keeps its own protected owner API and
in-memory-only token handling. See [interface.md](docs/interface.md) for the
adaptation boundary, interaction guarantees and remaining limitations.

## Current capabilities

- **Pi Durable:** persisted submissions, deferred inference, tools, resumable work and background maintenance. Operation IDs deduplicate repeated chat submissions.
- **OptMem/UniiChat memory:** exact stored originals, contextual binary summaries, stable IDs, `zoom` and `date`, persisted 128 KB → 64 KB view, and separate compactor view. The model sees bounded context and can retrieve finer evidence.
- **Companion continuity:** an owner-versioned charter; attributed observations; facts versus hypotheses; correction lineage; explicit commitments with evidence and state. A remembered claim or commitment never grants new tool permission.
- **Self-inspection:** bounded operational telemetry with no raw credentials, prompts, or private reasoning. Pinned Pi documentation is available through paged tools.
- **Skill learning:** descriptions specify when and when not to invoke a skill. Proposals include evidence, positive/negative routing examples, immutable revisions, smoke tests, owner review and reversible activation. Full instructions load on demand. The offline held-out evaluator is a preparation tool; real-model improvement has not been measured.
- **Self-modification:** the agent can read, write and validate executable JavaScript revisions for its `MutableAgent` facet. The owner reviews and activates them. The facet database survives promotion and code rollback.
- **Provider-specific prefix caching:** deterministic instruction/archive prefixes, isolated conversation/summary routing keys, native short-lived Claude breakpoints and truthful cache-token telemetry. Hits, retention and billing remain provider/model-dependent; see [prompt-caching.md](docs/prompt-caching.md).
- **Explicit provider choice:** ChatGPT remains the default, with owner-opted-in OpenRouter and OpenCode Zen keys on the trusted host. Metered model selection requires an explicit acknowledgement. Missing sign-in, quota problems, and offline inference never trigger provider fallback.

- **Bounded agent-owned experiments:** owner-armed, disabled-by-default isolated source proposal/test loops with durable dispatch/tool budgets and scoped stop. No automatic activation; see [experiment sessions](docs/experiment-sessions.md).

### The self-update boundary

The mutable facet contains executable custom tools and behavior instructions. It has its own database, no ambient network, and no account credentials. The supervisor keeps authentication, Pi, memory, release controls and recovery outside that mutable code.

This is a real runtime facet replacement, **not a deployment of a new supervisor Worker or Pi package**. Updating those requires a normal reviewed build/deploy. Code rollback does not undo data migrations. An untrusted revision's health response is a contract smoke test, not proof that all of its behavior is correct.

## Run without connecting an account

Requires Node 24 and npm. From this directory:

```sh
npm ci
npm run check
npm run test:runtime
npm run dev
```

No test signs in, invokes a paid model, or deploys resources. `build` is a Wrangler dry run. The runtime smoke test launches local workerd, uses disposable fake owner/bridge credentials, exercises actual facets and Code Mode, and simulates model replies.

Some restricted Linux hosts cannot enumerate network interfaces. For that specific test-host limitation, use `TEST_LOOPBACK_ONLY=true npm run test:runtime`; the test helper declares only the loopback interface for Wrangler and binds locally. This is not required on a normal workstation.

For an authenticated local UI, copy `.dev.vars.example` to `.dev.vars` and privately fill two **different**, random credentials of at least 32 characters. The pasted owner token is for local development only; a hosted build uses [Cloudflare Access](#hosted-behind-cloudflare-access). Blank values intentionally fail closed. The owner token stays in the browser tab's memory rather than persistent browser storage. Never paste credentials into chat or commit them. Without a subscription bridge, model execution remains unavailable; local tests remain runnable.

## Upgrading an existing store

Red's conversation lives in Pi's tables inside the session's Durable Object
storage. For `npm run dev` that is the project's `.wrangler/state` directory.
This build uses Pi Durable 1.6.1; earlier builds used 1.3.0. When 1.6.1 opens a
1.3.0 store it rebuilds the task table and rewrites in-flight tasks, and 1.3.0
cannot open the result. There is no downgrade path.

So this build refuses a store written by the 1.3.0 build. The session's requests
fail with `PiStoreUpgradeRefused` in the Wrangler log, and the store is not
touched. To upgrade on purpose:

1. Stop `npm run dev` and copy `.wrangler/state` somewhere safe. That copy is
   the only way back to the earlier build.
2. Add `ALLOW_PI_STORE_UPGRADE="true"` to `.dev.vars` (or the deployment's
   variables) and start again. Each session name has its own store, and a
   store migrates when its session is first opened with the setting present.
3. Open every session you used before the upgrade, then remove the setting. A
   migrated store opens without it. If you remove it too early, a session that
   was not opened yet is refused again with the same `PiStoreUpgradeRefused`
   log line and is left untouched; set it again and open that session.

New sessions and stores already migrated never need the setting. See
[VALIDATION.md](docs/VALIDATION.md) for what migrates and how it was tested.

## Connect providers in the local UI

Keep `npm run dev` running. In a second terminal, run `npm run bridge:dev`.
It privately reuses the two tokens already in this project's `.dev.vars`, without
copying or printing them. Open its printed loopback URL and
**About red → Providers**. ChatGPT uses
owner-operated browser sign-in; OpenRouter and OpenCode Zen use locally stored
API keys. Saving a key does not choose a model. Go remains unavailable until
coding-only sessions can be isolated from general companion/memory traffic.

See [providers.md](docs/providers.md) for exact setup, billing acknowledgements,
security boundaries and cloud-host limitations. No credentials are created,
imported, transferred or used by installation or automated tests.

## Connect the outbound inference process

Read [subscription-bridge.md](docs/subscription-bridge.md). It documents interactive owner consent, fixed provider selection, protected credential storage, model discovery, single refresh ownership, quota handling, and a personal VM/Docker setup.

1. Prepare the Worker and separate owner/bridge credentials privately.
2. Complete ChatGPT sign-in yourself on the trusted subscription host using the documented process.
3. Run the outbound bridge for the desired session.
4. In the private UI, choose a model advertised by the signed-in account.
5. Send a small test message, then verify a restart before enabling longer work.

The model catalog and plan allowance belong to the actual account. Subscription-backed does not mean unlimited or zero infrastructure cost. The application does not enable credit purchases or top-ups. OpenRouter and Zen are explicit model choices only, never fallback routes.

A personal self-hosted VM is the documented cloud runtime path. [cloud-subscription-host.md](docs/cloud-subscription-host.md) explains the optional all-Cloudflare Container design, its costs, and unfinished onboarding/storage integration. **Do not deploy that scaffold expecting a working subscription host.**

## Optional private Discord conversation

A disabled-by-default text transport can connect the existing MarkOne bot
identity to a single owner-only Discord channel. A separate Node relay on the
trusted host uses a narrow third credential, a durable inbox/outbox, isolated
conversation turns and explicit delivery receipts. Public Hermes remains a
separate bot. See [discord-transport.md](docs/discord-transport.md) for the
security boundary, staged setup and unverified live cutover steps. No Discord
account or channel has been connected by this source change.

## Hosted behind Cloudflare Access

A hosted Red can sit behind a Cloudflare Access sign-in while the model helper
keeps running on the owner's own computer. This is source and tests only;
nothing has been deployed or signed in, and validation used a locally generated
fake signing-key set, not a live Access deployment.

Create two Access applications for the Worker's hostname:

1. **Red** — the whole hostname, with an Allow policy whose only include rule is
   the owner's email address.
2. **Red helper** — the path `<host>/api/bridge/`, with a **Service Auth** policy
   for one service token. Access applies the more specific path, so the helper
   path is governed by the service token rather than the owner's sign-in.

Deploy the `hosted` environment of `wrangler.jsonc`, not the top-level target,
which stays unmarked for local development. The hosted target carries a
checked-in `ACCESS_REQUIRED="true"`: if the Access settings below are ever
missing (for example after a deploy that dropped them), every owner and helper
request gets 503 instead of accepting the pasted keys.

Set these five as Secret-type variables on the hosted Worker in the Cloudflare
dashboard (Worker > Settings > Variables and Secrets; placeholders shown, use
your own values). Secrets survive deploys; plain dashboard variables would be
replaced by the file's on the next deploy:

```text
ACCESS_TEAM_DOMAIN="https://<team>.cloudflareaccess.com"
ACCESS_OWNER_AUD="<aud of the Red application>"
ACCESS_OWNER_EMAIL="<owner email>"
ACCESS_BRIDGE_AUD="<aud of the Red helper application>"
ACCESS_BRIDGE_CLIENT_ID="<service token client id>"
```

`ACCESS_TEAM_DOMAIN` must be written exactly as shown: `https://`, the team
name in lowercase, and no trailing slash. Each `*_AUD` variable holds one
audience tag, and the two must differ. Any other spelling is refused as invalid
configuration rather than corrected.

With static assets and `run_worker_first`, the Worker does not receive an
already-verified identity, so it checks the `Cf-Access-Jwt-Assertion` header
itself, in the Worker entry and again in the Durable Object:

- before any credential check, at both layers: Red uses no WebSockets, so any
  upgrade request is refused, and under `/api/bridge/` only
  `POST /api/bridge/poll` and `POST /api/bridge/result` exist. The Durable
  Object applies this at its own entry, before the Agents SDK routes anything;
- RS256 signature from the team's keys at
  `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, cached for an hour
  and refetched on an unknown key ID (rotation), at most once every 30 seconds;
- exact issuer, an audience matching the application, and `exp`/`nbf` with 60
  seconds of clock leeway;
- owner routes: an `email` claim equal to `ACCESS_OWNER_EMAIL`
  (case-insensitive) and no service-token identity; requests from another
  origin are refused;
- helper routes (`/api/bridge/*`): a service-token identity whose `common_name`
  is `ACCESS_BRIDGE_CLIENT_ID` (the same value as the helper's
  `CF_ACCESS_CLIENT_ID`), **and** the existing `BRIDGE_TOKEN` bearer.

No route accepts both kinds of identity. A missing assertion gets 401; any
invalid one gets 403, with a fixed error body. If the signing keys cannot be
fetched and none are usable (including a key document with no usable key, or
a failed refresh for a key ID the cache has not seen while older keys are still
cached, which keep working), requests still fail closed but get 503 `Access
verification is unavailable`, so a key outage does not look like a bad
credential. If any `ACCESS_*` binding exists, even blank, all five must be
valid or every owner and helper request gets 503; Red never falls back to the
pasted keys. In Access mode the pasted owner key is not
accepted, and the browser's owner-token field is left blank. When the Access
sign-in ends (a login redirect, the login page, or a rejected identity), the
page locks the workspace and reloads so Access can sign the owner in again. An
edge error page with a failure status is treated as an outage, not as an ended
sign-in, so the workspace and draft stay.

The endpoint publishes the current and the previous signing key together (the
previous key stays valid for seven days after a rotation), so the Worker entry
and the Durable Object accept an assertion signed by either key whenever each
refreshes its own cache.

At cutover, remove any owner key left on the hosted Worker from an earlier
setup; the hosted target never accepts it:

```sh
cf workers secrets list --worker <hosted worker name>
cf workers secrets delete OWNER_TOKEN --worker <hosted worker name>
```

**The pasted owner key is for local development only.** With no `ACCESS_*`
binding at all, owner and helper authentication keeps its existing rules and
status codes.

On the helper's computer, add the service token to the runner environment as
`CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` (both or neither). The
helper names itself with a `red-durable-bridge/<version>` User-Agent rather
than a default library agent, which workers.dev's Browser Integrity Check can
reject (not verified against a live deployment). It still refuses redirects; a
redirect to the Access login page stops the request with a message that the
service token is missing or not accepted, and a 401 or 403 is reported as
rejected bridge or service-token credentials.

Not covered by this mode: the local `bridge:serve` conversation proxy forwards
owner requests with the pasted owner key, so it cannot reach an Access-protected
Red (use the hosted page for conversation), and the optional Discord relay's
routes are unchanged.

## Deployment preparation

The default target is `wrangler.jsonc`: one SQLite-backed Durable Object class, static assets and Worker Loader. Its `hosted` environment deploys the same code as a separate Worker (`red-durable-hosted`, with its own Durable Object storage) marked to require Cloudflare Access (see [Hosted behind Cloudflare Access](#hosted-behind-cloudflare-access)); `npm run build` dry-runs both. No Cloudflare account ID or credentials are included. Review the name, account, resource availability and costs before deployment.

The owner must configure secrets and authorize deployment in their own account. Existing Wrangler authentication on another computer is not automatically available here. The optional container configuration is separate and is not enabled by the default target.

There is no public repository push, infrastructure purchase, OAuth grant, secret provisioning, or production deployment bundled into this source delivery.

## Review and recovery

- Use **About red → Memory** to edit the charter and review proposed beliefs;
  **Work** holds commitments.
- Use **Changes** to inspect source, test a revision, then explicitly activate or roll back.
- Use **Skills** to review trigger descriptions, examples and evaluation provenance before activation.
- Stop a running turn before changing its model or behavior revision.
- A failed summary can require explicit retry after sign-in or quota recovery; do not assume an interrupted inference did not run.
- Keep exactly one bridge process responsible for a renewable OAuth session. Do not duplicate running credential directories.

## Important limits

- “Infinite memory” means an expanding stored history with bounded working context. Storage quotas, cost and retrieval quality remain finite. Summaries are lossy indexes; use originals to verify details.
- Summary generation is eventually consistent. A backlog can temporarily block new work rather than silently discard history.
- Prefix caching depends on the selected provider/model, matching content, token thresholds, retention and routing. No live cache-hit, latency, billing or subscription-quota improvement has been measured.
- There is no per-item erasure/retention UI yet. Corrections preserve history; they do not delete originals from Pi or memory storage. Do not import data you cannot retain under this limitation.
- No production backup/restore workflow, external messaging channels, voice, arbitrary shell, or autonomous outbound action permissions are configured.
- The starter facet offers a small persistent counter as a demonstrable extension contract. Useful custom tools are authored through the same tested revision mechanism.
- Live provider sign-in/inference remains untested. The bridge wraps Pi with an official JWT-validated ChatGPT OAuth flow; see provider documentation for the remaining account/host limitations.
- The app is single-owner with separate named sessions, not a multi-tenant identity system.
- Executor is optional and not connected. See [EXECUTOR.md](docs/EXECUTOR.md); local Codex MCP configuration does not connect the deployed agent.

## Sources and design

- [Victor Taelin's OptMem/UniiChat gist](https://gist.github.com/VictorTaelin/91837951a5ce5b38f341ec1ba1df6449)
- [Cloudflare Pi harness](https://developers.cloudflare.com/agents/harnesses/pi/)
- [Durable Object facets](https://developers.cloudflare.com/dynamic-workers/usage/durable-object-facets/)
- [Code Mode](https://developers.cloudflare.com/agents/tools/codemode/api-reference/)
- [Pi source](https://github.com/earendil-works/pi)
- [TeleTune paper](https://arxiv.org/abs/2610.05437)
- [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source)

The companion continuity model also draws on the owner's supplied design research, especially separating events, interpretations, commitments, and authority. That research is not included as personal history. The linked inspiration tweet could not be independently retrieved; its contents are not claimed as verified.
