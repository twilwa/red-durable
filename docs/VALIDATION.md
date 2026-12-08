# Validation checkpoint — 2026-10-09

This is a development checkpoint, not a production-readiness certification.

## Passed

- TypeScript check for the main app.
- 67 automated tests: 58 Node tests and 9 Vitest release tests.
- Prettier formatting check.
- Wrangler **dry-run** bundling: approximately 4,680 KiB raw / 872 KiB gzip, with the expected SQLite DO, static assets and Worker Loader bindings.
- Separate TypeScript check and disabled-rollout dry run for the optional container controller.

### Actual local workerd tests

`test/runtime.mjs` ran the real Cloudflare local runtime, real Pi harness, actual Code Mode isolates and actual Durable Object facets. It verified:

1. Runtime startup and public health.
2. Missing-credential and cross-origin rejection.
3. Static app delivery and content-security policy.
4. No implicit paid inference when the subscription backend is absent.
5. Source staging, candidate validation, activation, stale-approval rejection and rollback; the facet's SQLite counter remains intact.
6. Code Mode calls a real capability connector.
7. Ambient outbound `fetch` from Code Mode is denied.
8. The active revision and facet database survive a stopped/restarted workerd process.
9. A simulated subscription result drives a real Pi tool call through Code Mode to a final assistant message; distinct owner/bridge credentials and chat request deduplication hold.
10. Conversation and archived messages survive a second process restart.
11. Attributed observations, proposed beliefs/commitments, owner acceptance, correction lineage and a persona charter work through the real HTTP/Code Mode routes.
12. The agent can inspect telemetry and pinned documentation, propose an evidence-linked skill, smoke-test its trigger, and have the owner activate it.
13. Charter, open commitments, corrected beliefs and active skills survive another process restart.

The model replies in these tests are deterministic fixtures. They establish protocol/runtime wiring, not model quality, real account access or autonomous task performance.

## Blocked or not performed

- **Visual browser QA:** automated Chromium launch is blocked by this execution host's socket permissions, including after an approved unsandboxed attempt. The separate cloud browser cannot reach the isolated local dev server; its URL policy disallows local file previews. No screenshot or desktop/mobile visual-pass claim is made. The optional `TEST_BROWSER=true` smoke remains available for a normal development machine.
- **Real ChatGPT sign-in/inference:** not attempted. No OAuth grants or credentials were created or transferred. Account model availability, subscription quota behavior, and fresh/rotated-session behavior need owner-authorized live checks.
- **Production Cloudflare deployment:** not performed. Dry-run output is not a deployed service.
- **Docker image execution:** unavailable here; the optional Cloudflare Container target remains a disabled integration scaffold.
- **Real held-out skill evaluation:** the evaluator is implemented and tested with fake predictors. It has not run against a real recorded dataset/model, and no TeleTune results have been reproduced.
- **Privacy retention/erasure:** no per-item erase or production backup/restore workflow exists yet. Corrections do not delete original history.
- **Whole-host self-redeployment:** the implemented update boundary is executable behavior/custom tools in a facet. It does not rewrite the protected Pi/authentication/memory supervisor.

## Reproduce

```sh
npm ci
npm run format:check
npm run check
npm run test:runtime
```

For browser-capable Linux hosts with Chromium installed:

```sh
TEST_BROWSER=true CHROMIUM_PATH=/usr/bin/chromium npm run test:runtime
```

For this restricted test host only, `TEST_LOOPBACK_ONLY=true` avoids unsupported network-interface enumeration while still binding workerd to 127.0.0.1. Runtime tests use fresh temporary storage and locally generated fake credentials. They do not use the owner's account.

## UI adaptation checkpoint — 2026-10-12

The browser interface now adapts the actual MIT-licensed Durable Pi playground
shell and interaction patterns, pinned to
`37165c619573dbaf425463038bbffecfe576beec`. The upstream Express/SDK runtime is not
imported. See [interface.md](interface.md) for the implementation boundary.

Verified against the updated source:

- Main app TypeScript and the new typed browser owner API adapter passed.
- **97 automated tests passed:** 88 Node tests and 9 Vitest release tests.
  This includes **32 UI event/state regression tests**, replacing the original
  two. They cover session isolation, abort/stale responses, lock cleanup,
  duplicate admissions and stable retry IDs, interrupted login, owner rejection,
  drafts typed during requests, charter conflicts, tab/keyboard/mobile panel
  state, safe literal rendering and explicit source/skill approval payloads.
  Post-review cases also lock after a transport or nested helper has fulfilled
  but before its caller resumes: private views, drafts, notices and approvals
  stay cleared, and old actions cannot start follow-on requests. Desktop-to-mobile
  resize cases preserve one panel and valid focus, with Escape restoring chat.
- Full Prettier check passed.
- Wrangler dry-run bundle passed, including all four static UI assets. No
  production resources were deployed. The host's default Wrangler log directory
  is unavailable; a disposable writable HOME/config directory was used for the
  dry run without loading any account credentials.
- The real local workerd test passed all 13 runtime checkpoints again, including
  durable restarts, actual facets/Code Mode, source promotion/rollback, simulated
  subscription inference, attributed continuity and skill activation.

Browser QA was attempted again with `TEST_BROWSER=true`. Chromium cannot create
its process-singleton socket on this execution host (`Operation not permitted`)
and closes before any page loads. The browser test now includes the new panel
navigation, charter-draft preservation, desktop/mobile views and Escape/Lock
cleanup, but these browser assertions and screenshots have **not run here**.
The synthetic DOM tests do not establish CSS layout, accessibility behavior in a
real browser or a desktop/mobile visual pass. No screenshot is claimed.

The changes do not add or bypass authentication, provision secrets, sign into a
provider, enable automatic activation, push a repository or deploy a service.

Host-compatible aggregate check used:

```sh
npm run format:check
HOME=/tmp/red-ui-build-home XDG_CONFIG_HOME=/tmp/red-ui-build-home \
  WRANGLER_SEND_METRICS=false npm run check
TEST_LOOPBACK_ONLY=true npm run test:runtime
```

## Private Discord transport checkpoint — 2026-10-12

The optional Discord text transport is implemented and **disabled by default**.
See [discord-transport.md](discord-transport.md) for its boundaries and the
owner-assisted live cutover. The existing UI checkpoint above remains valid.

Verified against the final reviewed source:

- Main and browser-adapter TypeScript checks passed.
- **160 automated tests passed:** 151 Node tests and 9 Vitest release tests.
  The new transport coverage comprises **39 queue/protocol tests** and
  **24 relay tests**, including actual SQLite file close/reopen, interrupted
  writes, fixed identity/credential validation, bounded queues, immutable retry
  payloads, safe chunking/mentions, stale leases, offline-by-default behavior,
  fake Gateway heartbeat/resume, rate limits and conservative send uncertainty.
- All **20 real-workerd checkpoints** passed. The original 13 remain; seven
  additional checkpoints exercise disabled routes, owner/bridge/relay privilege
  isolation, invalid sender/channel input, durable ingress while browser
  inference is busy, restart recovery, real Code Mode execution within the
  Discord turn, final-text-only outbox routing, stable-nonce delivery receipts
  and later-browser output isolation. Model outputs remain synthetic fixtures.
- Independent review reproduced and verified fixes for three availability/
  correctness bugs: whitespace-only chunks rejected by the relay, a Gateway
  receipt racing a pending retry response, and a delayed inbox head allowing
  later conversation messages to overtake it. All 63 focused transport tests
  and the original race/reopen reproductions passed independently afterward.
- Full formatting, Node relay syntax checks and `git diff --check` passed.
  Wrangler dry-run bundling passed at approximately 4,698 KiB raw / 876 KiB
  gzip. No new package dependencies were added.
- `npm run discord:check` with the default environment exits with a disabled
  status and performs no service request or journal creation.

No real Discord token, account, Gateway, channel permission, Message Content
grant, production Worker, subscription inference, host service or message
delivery has been tested or configured. No service installation, secret
provisioning, push or deployment occurred. The all-Cloudflare Container target
remains disabled. This is not an exactly-once delivery or production-readiness
certification. Browser visual QA remains blocked/unclaimed as described above;
the optional Chromium stage was not rerun for this backend-only change.

Host-compatible final aggregate:

```sh
npm run format:check
HOME=/tmp/red-discord-build-home XDG_CONFIG_HOME=/tmp/red-discord-build-home \
  WRANGLER_SEND_METRICS=false npm run check
TEST_LOOPBACK_ONLY=true npm run test:runtime
git diff --check
```

## Setup portability follow-up — 2026-10-12

- The optional Playwright stage now opens the login form's **Session settings**
  disclosure when the session field is hidden, waits for visibility, then fills
  the session. This corrects the collapsed-field timeout observed on the Mac.
- Both project formatting scripts now pass `--no-editorconfig`, preventing a
  parent/home EditorConfig from changing the project's expected indentation.
  A temporary parent configuration requiring tabs reproduced the failure without
  the flag; the same unchanged, space-indented probe passed with the flag.
- Only `package.json`, the browser section of `test/runtime.mjs`, and this note
  changed for this follow-up. A before/after source hash comparison confirmed no
  app-source formatting churn. The full 160-test suite, both typechecks,
  formatting and dry-run bundle passed again.

The optional Chromium stage itself was not run on this cloud host. The harness
fix still needs a browser-capable Mac rerun before claiming that stage passed.
No application, authentication, credentials or live Mac state changed here.

## Trusted-host provider setup checkpoint — 2026-10-14

Provider onboarding is implemented in a separate loopback bridge UI, leaving the
existing Wrangler dev process and runtime state alone. ChatGPT uses the official
public OAuth/Responses flow with signed ID-token validation and saved client
registration. OpenRouter and OpenCode Zen use owner-entered API keys; metered
selection requires explicit approval for conversation and background memory use.
Go is displayed but unavailable because this companion does not yet isolate
coding-only sessions. See [providers.md](providers.md).

Verified on the final source:

- Both main-app and typed browser API TypeScript checks passed.
- **246 automated tests passed: 237 Node tests and 9 Vitest tests.** This includes
  52 UI event/state tests, 23 signed OAuth tests, 25 provider runtime tests and eight
  independent review regressions. All account credentials and model replies are
  synthetic fixtures.
- Official OAuth tests cover PKCE/state/nonce, signature/issuer/audience/expiry,
  registration reuse and subject pinning, denial, timeout/cancel at callback,
  token exchange/JWKS/body reads, rotating refresh and bounded responses.
- Provider tests exercise exact service/model routing, no ambient credentials,
  fixed inference URL allowlists, current Zen endpoints, fair bounded catalogs,
  API-key validation without a paid generation, cancellation before flow-ID
  creation and during persistence, reconnect/removal, expiry and error redaction.
  Actual pinned Pi adapters consume synthetic streamed Responses/function-call
  fixtures and replay tool results through the public ChatGPT payload format.
- Independent review reproduced and fixed early-login cancellation, status reads
  during live credential rotation, legacy OAuth metadata mistakenly creating an
  uncertain-refresh marker, large-history proxy rejection and one provider
  starving another from the bounded catalog. It also verifies oversized proxy
  bodies are cancelled while streaming. Actual OpenAI/Anthropic SDK regressions
  also verify that inherited debug logging cannot expose provider response
  bodies or conversation content; ambient custom/admin credentials are ignored
  and unrelated organization/project headers are stripped.
- All **21 real-workerd checkpoints passed**, including the existing 20 and a new
  provider boundary checkpoint: hosted credential writes reject, bridge tokens
  cannot access owner provider state, metered model selection requires explicit
  consent, and Go model IDs reject. Real Pi/Code Mode/facets, durable restarts,
  owner/bridge/relay separation and disabled-by-default Discord behavior remain
  covered with simulated model output.
- Full Prettier checks, bridge/harness syntax checks and `git diff --check` passed.
  Wrangler dry-run bundling passed at approximately 4700 KiB raw/876 KiB gzip.
  No production deployment, account grant, secret import or spend occurred.

**Browser QA remains blocked here.** The actual new
`npm run test:provider-browser` harness was attempted; installed Chromium failed
before any page loaded because its process-singleton socket was not permitted
(`Operation not permitted`). No provider screenshot or desktop/mobile visual
pass is claimed. The harness is ready for a browser-capable machine: it uses a
fresh browser context, actual local setup server on an ephemeral port, injected
fake providers/upstream, and blocks every external browser request. It does not
read local credentials, start Wrangler or touch an existing dev server.

**Live provider verification remains unperformed.** No real ChatGPT sign-in,
renewal, account entitlement, live inference, OpenRouter key, Zen key, provider
quota or billing outcome has been tested. OpenRouter OAuth is not exposed by this
release. Zen Gemini is excluded because the pinned Google adapter cannot use
the required redirect-denying transport. Local removal does not revoke remote
provider grants. Hosted onboarding/Cloudflare Container deployment remains out
of scope and disabled.

Reproduce offline validation:

```sh
npm run format:check
HOME=/tmp/red-provider-build-home XDG_CONFIG_HOME=/tmp/red-provider-build-home \
  WRANGLER_SEND_METRICS=false npm run check
TEST_LOOPBACK_ONLY=true npm run test:runtime
git diff --check
```

On a normal browser-capable machine in an isolated checkout:

```sh
npm ci
npm run test:provider-browser
```

Set `CHROMIUM_PATH` if the installed Chromium/Chrome is not in the harness's
standard macOS/Linux location. Successful synthetic browser QA still does not
establish a real subscription or API-key connection.

## Local development launcher follow-up — 2026-10-15

`npm run bridge:dev` now reads this checkout's existing `.dev.vars` privately and
maps `OWNER_TOKEN`/`BRIDGE_TOKEN` into the bridge's in-memory configuration. It
defaults to the local Wrangler origin, default session and separate setup port;
explicit overrides remain supported. There is no second credential file,
credential migration, printed token, shell evaluation or change to production
`bridge:serve`. Relative paths are anchored to the checkout rather than the
calling shell's directory. Setup documentation now uses the visible **Providers**
tab label.

Nine additional synthetic launcher tests cover defaults, explicit precedence,
blank/missing/short/equal credentials, target/session/port conflicts, inert dotenv
content, redacted failures, no environment/file mutation and working-directory
independence. The final aggregate is **255 tests: 246 Node and 9 Vitest**; both
TypeScript checks, full formatting and dry-run bundling pass. Independent review
also reran the launcher, server and provider-security boundary fixtures. No real
`.dev.vars` values were loaded or used during these tests.

Separate isolated Mac browser QA passed for source commit
`931859da500c384c2e1779ba6d1c5183d5f5da9c`, using desktop 1280×960 and
mobile 390×844 Chrome views. It covered repeated clicks, cancellation, expiration,
unsafe auth URL rejection, secret clearing, metered approval/model switches,
local removal, focus/mobile behavior, empty browser storage and no external
requests or page errors. The UI, browser transport and fake-provider harness
files are byte-identical in this launcher follow-up, so that browser evidence
carries forward. The cloud host's Chromium launch restriction described above
remains; real account consent and provider inference remain untested. The Mac's
existing development process and live source were left untouched during that
isolated QA.

## Provider prefix-cache checkpoint — 2026-10-16

The trusted-host bridge now has explicit, conservative cache capabilities for
ChatGPT public Responses, OpenRouter, and supported OpenCode Zen routes. Go
remains disabled. See [prompt-caching.md](prompt-caching.md) for exact controls,
cache-write pricing caveats, isolation, the off switch, and limits.

Verified against this checkpoint:

- **289 automated tests passed: 280 Node tests and nine Vitest release tests.**
  New tests cover actual pinned provider request serialization, allowed/omitted
  cache fields and routing headers, tool-round replay, synthetic streamed cache
  counters, namespace isolation and reconnect, legacy jobs, malformed scopes,
  failed/corrupt namespace storage, ambient retention suppression, and the off
  switch. Prompt tests cover Pi section/tool semantics, byte-stable prefixes,
  Unicode, appends, compaction invalidation, exact originals, and real SQLite
  close/reopen. Telemetry tests cover legacy rows, bounded numeric allowlists,
  retention, exact totals, reopen and no prompt/key leakage.
- Independent review found no blocking correctness or security defects and
  passed 75 focused/provider-security regressions. Its additional actual Pi
  Claude Chat Completions serialization case was added to the permanent tests.
- Both TypeScript checks, full Prettier and `git diff --check` passed. Pinned
  dependencies remain unchanged. Wrangler dry-run bundling passed at approximately
  4754 KiB raw / 879 KiB gzip. No deployment occurred.
- **All 22 real-workerd checkpoints passed.** The new checkpoint verifies actual
  Pi prompt-section ordering, durable cache scope and synthetic read/write token
  telemetry. Existing real Pi deferred calls, Code Mode isolation, facets,
  lifecycle restarts, exact archive continuity, approvals, provider selection and
  private Discord boundaries still pass. A runtime test-only assertion initially
  queried telemetry from the wrong owner endpoint; it was corrected to the
  existing `/api/skills` endpoint, then the entire runtime harness passed.

The stable prompt layout changes only outgoing requests. The stored originals,
OptMem merge algorithm, charter authority, approved skills/facet activation,
credential separation, metered acknowledgement and no-fallback policy remain.
Cache routing identity is distinct from durable job idempotency and leases;
conversation and background summary identities are separated.

**Not verified live:** provider cache hits, token thresholds, TTL/eviction,
upstream affinity, real subscription quota savings, billing or latency. All
provider streams and account records in these tests are synthetic. No sign-in,
credential import, real inference, paid generation, remote push or production
change was performed. No browser/UI files changed; optional browser visual QA
was not rerun for this backend/prompt-only checkpoint.

Reproduce:

```sh
npm run format:check
HOME=/tmp/red-prefix-build-home XDG_CONFIG_HOME=/tmp/red-prefix-build-home \
  WRANGLER_SEND_METRICS=false npm run check
TEST_LOOPBACK_ONLY=true npm run test:runtime
git diff --check
```

## Pi Durable upgrade checkpoint — 2026-10-19

Updated the published Pi Durable, Pi AI and Chord packages from 1.1.0 to exact
1.3.0 pins, with the lockfile regenerated. The npm registry's `latest` tags were
checked on 2026-10-19. All three resolve to one compatible 1.3.0 installation;
`agents` remains pinned to 0.28.0 and its declared Pi peer ranges accept 1.3.0.
Unrelated direct dependencies were not upgraded.

The Pi 1.2 tool-result API renamed `content` to `output`; Red's shared tool-result
adapter now returns that field. The embedded Pi README, SHA-256 and versioned
source link now match the installed package. A regression test checks the exact
manifest/lockfile/installed versions and every byte of that snapshot.

A synthetic SQLite fixture generated using the actual 1.1.0 harness covers an
old pending model-issued tool call and an unsafe call interrupted after intent.
The 1.3.0 harness reopens that database, migrates both tasks to `pi.tool` v2,
executes only the never-started call, reports the unsafe interrupted call as
failed, and preserves the original transcript. A second close/reopen does not
repeat either call. This is upgrade/recovery coverage, not a backup/restore
certification for a deployed account.

Verified locally:

- Both TypeScript checks, Prettier and `git diff --check`.
- 292 automated tests: 283 Node tests and nine Vitest release tests.
- Wrangler dry-run bundle: 4779.47 KiB raw / 897.25 KiB gzip.
- All 22 real-workerd checkpoints, including actual Pi deferred inference,
  tool-result delivery through Code Mode, facet upgrade/rollback and persistence,
  provider/billing isolation, prompt-cache behavior, and Discord recovery.

Pi 1.3.0 adds optional SQLite table prefixes and fixes post-compaction system
baseline placement. Red keeps its existing Agents session-store adapter and
prefix, so this upgrade does not rename or abandon existing tables. Chord's
remote-object API changes do not apply to Red's public transport: Red does not
expose Chord remote links. New Pi built-in Code Mode/image packages are transitive
dependencies only; Red still uses its existing network-denied Cloudflare Code
Mode boundary and does not enable shell, image, or additional agent tools.

Upstream `main` has unreleased schema-v2/sleep APIs with a rollback restriction;
those changes are deliberately excluded. Future upgrades must reassess migration
and rollback behavior rather than assuming a minor version is compatible.

No live provider calls, account sign-in, deployment, dependency auto-update,
permission expansion or browser visual-pass claim is included.

## Integrated work journal checkpoint — 2026-10-19

The Pi 1.3.0 upgrade is integrated with the source-linked Work journal. The journal
projects persisted commitment transitions, labels completion as recorded rather than
independently verified, and provides owner-authenticated paginated evidence reads.
Lock, stale-view, duplicate-click and owner-rejection cases have regression coverage.
Output is bounded; existing retained commitment history is not a bounded storage model.

The combined tree passed formatting, both typechecks, the complete Node/Vitest suite
and Wrangler dry-run build (4823.78 KiB raw / 899.20 KiB gzip). All 23 real-workerd
checkpoints passed, including journal/source persistence across a process restart.
Independent final code review found no blocking issue.

Browser visual QA was attempted but could not launch Chromium because this host
denied its process-singleton socket. The supported escalation also failed before
execution. Browser test scenarios are included, but no visual-pass claim is made.
No account sign-in, real inference or deployment was performed.

## Agent-owned bounded experiment sessions — 2026-10-19

The disabled-by-default experiment controller is separate from manual bootstrap
and owner chat. A single explicit start can run source reading, proposal,
disposable candidate validation and reporting within a fixed policy. This is a
restricted source experimentation loop, not general autonomous exploration.

Verification used synthetic model replies only: real SQLite reservation/reopen
and controller tests, queue dispatch/lease/cancellation tests, owner UI state
regressions, guarded release/evidence-only tests, full TypeScript/format checks,
and Wrangler dry-run bundle. The full real-workerd suite passed with new
three-generation proposal/test/report, no owner-history attribution or activation
eligibility, credential isolation, stop/late-result rejection and process-restart
interruption. Existing chat/provider/cache/Discord regressions passed.

Every Durable Object reconstruction, including eviction while awaiting inference,
interrupts an armed experiment. It never automatically resumes an uncertain run.
This conservative prototype therefore does not promise unattended continuity
through eviction. Reservations remain spent; owner start can use only remaining
configured budget. Source proposals already staged remain reviewable.

Requested output tokens are planning reservations, not a provider-enforced cap.
Reported output exceeding that allowance halts future work; already spent tokens
are not reversed. No live provider/account access, automatic activation, deployment
or browser visual pass was performed or claimed.

## Pi Durable 1.6.1 upgrade checkpoint — 2026-12-04

**One-way.** Opening an existing store with this build migrates it, and no
earlier Red build can open it again. A store written by the earlier Pi 1.3.0
build is refused unless the owner sets `ALLOW_PI_STORE_UPGRADE="true"` (see
below). Back up the local state before setting it.

Updated `agents` from 0.28.0 to exact 0.34.1, and Pi Durable, Pi AI and Chord
from 1.3.0 to exact 1.6.1, with the lockfile regenerated. npm publish dates were
checked on 2026-12-04. This is the newest pair at least seven days old: agents
0.34.1 (25 November) declares `~1.6.1` for every Pi package. Pi 1.7.0 was
published on 27 November at 16:59 UTC, under seven days before this check, and no
agents release accepts it: agents 0.35.0 (published today) requires `~1.8.0`.

Changes the upgrade forced:

- `@earendil-works/pi-schema` 1.6.1 is now a direct exact pin. Pi AI no longer
  exports TypeBox's `Type`, and agents 0.34.1 lists pi-schema as a Pi peer. Red's
  tool schemas are built with pi-schema's `obj(..., { open: true })`, which
  accepts the same arguments as the TypeBox objects did. The JSON differs only in
  key order (`required` after `properties`), and `behavior_call.args` is
  `additionalProperties: {}` instead of `patternProperties: { "^.*$": {} }`.
  The tool declarations are model-visible, so the first request after upgrade
  writes a new prompt-cache prefix.
- The Pi harness factory passes agents' `onWake` to `Harness.open`, so the
  object can hibernate while Pi tasks sleep (retry backoffs, deferred-response
  polls) and wakes on its alarm. Without it agents 0.34.1 logs a warning.
- Lockfile moves inside the Pi/agents dependency trees only: Pi Code Mode and Pi
  Telemetry 1.6.1, `@modelcontextprotocol/client`/`core` 2.4.0 (agents' peer),
  `openai` 7.59.0 and `@google/genai` 3.6.1 (Pi AI's dependencies), and
  `@opentelemetry/api` 1.10.0. The MCP server/SDK, Express and TypeBox packages
  left the tree because nothing requires them any more. `@cloudflare/codemode`
  (0.5.3), Wrangler, workerd, Vitest and workers-types are unchanged.

What migrates when this build opens an older store:

- Pi's SQLite schema goes from version 1 to 2 (the task table is rebuilt to allow
  `sleeping`). Pi 1.3.0 refuses a version 2 store.
- Live `pi.tool` tasks become version 4 and `pi.generation` tasks version 3.
  Any Pi below 1.6 blocks these tasks (`task_too_old`), so it cannot run their
  tool calls or model requests.
- `pi.live` documents are rewritten at version 3 on their next commit.

Behavior changes on Red's paths, from the Pi 1.4–1.6 and agents 0.29–0.34
changelogs:

- A model request in flight when the host dies is not resent on open. It counts
  as a failed attempt under the retry policy; with no retry left the run ends
  `interrupted` and its inputs settle unanswered. A deferred poll in flight polls
  the same response again.
- A task cut off by five restarts in a row ends with a visible `restart_limit`
  result instead of retrying forever.
- Retry backoffs and deferred polls sleep instead of holding the object awake.
  An armed experiment is still interrupted by any object reconstruction, which
  hibernation can now cause during such a sleep.
- A failed request through agents' Lifecycle returns a generic 500 without the
  error's stack. The full error is still logged.
- Sleep, signal, parking-tool and `onYield`/`afterTools` task APIs are new in
  this range. Red uses none of them.

Upgrade guard: Red's constructor reads `pi_durable_schema` before anything can
open Pi. A store below version 2, or with a missing or non-integer version, is
refused with `PiStoreUpgradeRefused` unless
the deployment sets `ALLOW_PI_STORE_UPGRADE="true"`. This is a deploy-time
environment setting; no model, tool or bridge route can set it. A new object (no
Pi store) and an already migrated store open without it. Schema version 1 covers
Pi 1.0 to 1.3. Pi 1.4 and 1.5 stores, which Red never shipped, record version 2
and are not distinguished from 1.6 stores.

Upgrade/recovery coverage, synthetic fixtures only:

- A new fixture captured from the real 1.3.0 harness by killing its process mid-run
  (`test/fixtures/pi-durable-1.3.0.json`, with its generator). It uses Red's `pi_`
  table prefix and holds a generation waiting on its tools, an unsafe call
  interrupted after intent, and a second call never started. The model is pi-ai's
  faux provider, labelled `fixture`. On 1.6.1 the interrupted call fails as
  `interrupted` without running, the never-started call runs once, one model
  request finishes the run, and the original user and assistant entries survive.
  The schema reaches version 2. A second close/reopen repeats no tool call and no
  model request.
- The 1.1.0 fixture test now runs against 1.6.1 and still passes: both tasks
  migrate to `pi.tool` v4, only the never-started call runs, and reopen repeats
  nothing.
- The guard's tests use real SQLite files. A 1.3.0 store is refused and left
  unchanged: every table's schema and every row compare equal before and
  after. A corrupt (non-integer) or missing version is also refused. With the
  setting, the real 1.6.1 open migrates it, and afterwards the store opens without
  the setting. A store without Pi tables opens.
- Real workerd covers the wiring. After the existing suite, the test stops workerd,
  sets the persisted session's Pi schema back to version 1, and restarts. The
  owner API returns 500 and the store stays at version 1. A restart with the
  setting serves the same history and migrates the store to version 2, and a
  restart without the setting still works. With the constructor guard removed,
  this checkpoint fails.
- Manual reproduction against the real old build (scratch copy of the previous
  commit, not a committed test, because it needs the 1.3.0 install). The old build
  ran under `wrangler dev` with default persistence and its store landed in
  `.wrangler/state/v3/do/red-durable-RedAgent/`, with `pi_durable_schema` at
  version 1. One synthetic turn completed through the mock bridge. A second turn
  was left mid-inference with its bridge job leased, and the old build was stopped.
  On a copy of that state the new build without the setting returned 500 and
  logged `PiStoreUpgradeRefused`. Afterwards `sqlite_master` and every table's
  row count were identical to the old build's. On a second copy with the setting,
  the history was identical. The bridge then delivered the original leased job's
  result with its original lease token, and the turn finished without a new
  conversation inference job. The schema reached version 2. The only change to
  `sqlite_master` was the rebuilt `pi_tasks`; agents' tables were unchanged. A
  restart without the setting kept the same history, left nothing pending and
  queued only a memory-summary job. The old build pointed at the migrated copy
  returned 500 with "Durable SQLite schema version 2 is newer than supported
  version 1".

Verified locally:

- Prettier, both TypeScript checks and the Wrangler dry-run bundle (5052.32 KiB
  raw / 972.36 KiB gzip).
- 349 automated tests: 333 Node tests and 16 Vitest tests.
- All 28 real-workerd checkpoints, including actual Pi deferred inference, Code
  Mode tool delivery, facet upgrade/rollback, provider/billing isolation, prompt
  cache, Discord recovery and the new upgrade guard. Before the upgrade, the same
  suite passed its 27 checkpoints on this host.
- The optional `TEST_BROWSER=true` stage launched Chromium
  (`CHROMIUM_PATH=/usr/local/bin/chromium`) and its automated desktop/mobile
  assertions passed. No manual visual review was done.

Rollback: there is none for a store this build has opened. Redeploying the earlier
code fails to open it (Pi 1.3.0 refuses schema version 2) or, on any Pi below 1.6,
leaves its tool calls and model requests blocked. Fix a bad upgrade by rolling
forward. A code rollback also leaves facet database migrations in place, as before.

Excluded: Pi 1.7/1.8 and agents 0.35, the new sleep/signal/parking APIs, the
data export, the login screen and any deployment or account work. No live provider
call, sign-in, deployment, secret or spending was involved.

## Cloudflare Access sign-in checkpoint — 2026-12-07

Source, tests and documentation only. Nothing was deployed, no Access
application, service token or sign-in was created or used, and no request went
to Cloudflare. All Access behaviour below was verified against locally
generated RSA keys and a fake signing-key set served through an injected fetch,
not against a live Access deployment.

- `test/access.test.ts` (Node, no network): a valid owner token; wrong
  audience, wrong issuer, expired, not-yet-valid, wrong or missing email, bad
  signature, non-RS256 and malformed tokens refused with a fixed 403 body; a
  missing assertion refused with 401 even when the pasted owner key is present;
  an unknown key ID refetching the key set once, with a cooldown, and accepting
  the rotated key; an unreachable, failing, malformed or stale key endpoint
  failing closed with 503 `Access verification is unavailable` rather than a
  credential error; an oversized key response abandoned after a few chunks; cross-origin owner
  requests refused; the helper path requiring both the service-token identity and
  the bridge key; owner and service tokens refused on each other's routes, even
  with overlapping audiences; blank, partial or invalid settings, including a
  non-canonical team domain or an audience list, returning 503 without
  falling back; and the unchanged pasted-key mode.
- `test/bridge.test.ts`: the named User-Agent and the service-token headers
  (only when both are set); a half-set token refused at startup; a real local
  HTTP redirect to an Access login page not followed and reported by `bridge run`
  as a missing or rejected service token, without printing the secret.
- `test/ui.test.ts`: a blank owner token connects without an Authorization
  header; with a blank token, a login redirect, the login page's HTML or a
  rejected identity locks the workspace and reloads the page, while a pasted
  token's rejection locks without reloading; an edge HTML error page (502)
  during refresh keeps the workspace and draft; and a blank token rejected at
  connect names both sign-in paths without reloading.
- Review follow-up: `test/access.test.ts` also covers the hosted
  `ACCESS_REQUIRED` marker refusing valid local keys with no Access settings
  (503), a warm key cache whose refresh for a new key ID fails (503, with the
  cached key still accepted), a key document with no usable key (503) and
  non-finite `exp`/`nbf` (403). `test/routes.test.ts` covers the route
  guard: any upgrade refused, and only `POST /api/bridge/poll` and
  `POST /api/bridge/result` under the helper prefix. A key document whose only
  RSA key has an empty key ID is unusable: 503 with a cold cache, and with a
  warm cache the miss is 503 while the cached key still authenticates. The
  workerd hosted-marker stage runs the real `--env hosted` target with no
  override, and unauthenticated refused helper requests get the Worker guard's
  405/400 rather than 401. Removing the hosted marker or the Worker guard makes
  those stages fail (200 and 401).
- `npm run test:runtime` (real local workerd): with placeholder Access settings,
  the pasted owner key, the bridge key alone and malformed or unsigned assertions
  are refused before any signing-key fetch; Access bindings that exist but are
  blank return 503, and so does the hosted marker with no Access settings and
  valid local keys; after removing them the pasted keys work again on the same
  persisted state. With valid helper and owner keys, the Worker refuses
  WebSocket upgrades (400), `GET /api/bridge/poll` (405) and other helper-prefix
  routes (404). A test-only fixture Worker (`test/fixtures/do-entry/`) forwards
  requests straight to the Durable Object, and the object's own entry refuses the
  same requests before the Agents SDK routes them, while still applying its own
  helper credential check. Without that entry check the object accepted the
  upgrade (101). The
  signed-token cases are not repeated in workerd because that would need a
  network fetch or a test-only key-URL override, which this build does not have.
