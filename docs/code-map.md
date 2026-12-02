# Repository map

Routing index only: implementation files remain authoritative. Runtime paths and deployment entrypoints are intentionally unchanged.

## Main paths

- **Skill discovery:** [`src/search.ts:100`](../src/search.ts#L100) loads catalogs and serves search/exact lookup; [`src/rank.ts:108`](../src/rank.ts#L108) owns ranking. [`src/metadata.ts:20`](../src/metadata.ts#L20) enriches descriptions; [`src/sources.ts:8`](../src/sources.ts#L8) resolves provenance.
- **BB-owned selection:** [`src/select.ts`](../src/select.ts) is the provider-neutral entry (`selectSkill`, `selectFromStdin`) over [`src/jev-skill-suggestion.ts`](../src/jev-skill-suggestion.ts); [`bb-plugin/server.ts`](../bb-plugin/server.ts) exposes it to BB over an authenticated route; [`extensions/jev-skill-suggestion-bb.ts`](../extensions/jev-skill-suggestion-bb.ts) is the Pi adapter that keeps the roster and attaches the advisory tag.
- **Prompt injection:** [`src/prompt-hook.ts:63`](../src/prompt-hook.ts#L63) coordinates shortlist search, gate decision, formatting, and query logging. [`src/skill-gate.ts:24`](../src/skill-gate.ts#L24) owns the Jev request/decision; [`src/pi-gate-telemetry.ts`](../src/pi-gate-telemetry.ts) formats Pi diagnostics; [`src/secrets.ts:96`](../src/secrets.ts#L96) owns the TypeSafe key; [`src/query-log.ts:41`](../src/query-log.ts#L41) records prompt/follow-up events.
- **Usage evidence:** [`src/usage-events.ts:12`](../src/usage-events.ts#L12) appends gate/load telemetry; [`src/skill-load-hook.ts:12`](../src/skill-load-hook.ts#L12) verifies non-Pi skill reads, while the Pi adapter tracks reads against each active user-message turn; [`src/usage-turn-dataset.ts`](../src/usage-turn-dataset.ts) owns exact turn joins; `scripts/build-usage-turn-dataset.ts` is its CLI wrapper. [`src/skill-usage-feedback.ts`](../src/skill-usage-feedback.ts) searches linked turns and appends private feedback snapshots; the CLI entrypoint is `src/skill-usage-feedback-cli.ts`.
- **MCP:** [`src/mcp.ts:184`](../src/mcp.ts#L184) owns skill-library and usage-feedback MCP tools; [`src/http-mcp.ts:16`](../src/http-mcp.ts#L16) exposes them over loopback HTTP. [`src/serve.ts`](../src/serve.ts) no longer serves the dashboard; its listener answers that the dashboard is retired. UI source remains in `src/ui/` and is not routed.
- **Host adapters:** [`src/picker-contract.ts:4`](../src/picker-contract.ts#L4) is shared by `extensions/skill-gateway.ts` and its Pi extension tests. The Pi extension owns the footer status and `/skill-gate` detail view. The Codex pointer implementation is [`src/codex-pointers.ts:27`](../src/codex-pointers.ts#L27), invoked by `scripts/sync-codex-skill-pointers.ts`.
- **Library maintenance/evaluation:** [`src/scan.ts:27`](../src/scan.ts#L27) scans skill sources; [`src/check.ts:13`](../src/check.ts#L13) checks declared targets; [`src/holdout.ts:40`](../src/holdout.ts#L40) scores the holdout fixture.

## Directory roles

| Path | Owns |
| --- | --- |
| `src/` | TypeScript runtime, reusable logic, and service entrypoints. `src/ui/` is the Svelte dashboard. |
| `test/` | Node tests, generally paired with the source module they exercise. |
| `extensions/` | Pi host extension. `jev-skill-suggestion-bb.ts` is the BB-backed adapter. |
| `bb-plugin/` | BB plugin that owns per-message selection and hosted composer mentions. The dashboard panel is retired. |
| `.agents/plugins/skill-gateway/` | Packaged plugin metadata, hooks, MCP configuration, and launcher. |
| `skills/gateway/` | Agent-facing gateway skill and its index. Other tracked `skills/` files are evaluation fixtures/catalog material, not the private skill library. |
| `scripts/` | Build-time page rendering, Codex pointer synchronization, and local usage-dataset CLI. |
| `docs/plans/` | Design/implementation plans; `docs/` also holds as-built notes and analyses. |
| `dist/` | Generated TypeScript/Vite output; edit its sources, not these files. |

## Change-impact shortcuts

- **Ranking or candidate lookup:** start with `src/rank.ts` and `src/search.ts`; check `test/rank.test.ts`, `test/search.test.ts`, plus consumers in `src/mcp.ts` and `src/prompt-hook.ts`.
- **Injection or gate behavior:** read `src/prompt-hook.ts`, `src/skill-gate.ts`, `src/pi-gate-telemetry.ts`, and the Pi extension; check the prompt-hook, gate, telemetry, and extension tests. Keep gate decisions separate from verified loads in `src/usage-events.ts` and `src/skill-load-hook.ts`; join them with `src/usage-turn-dataset.ts`.
- **Turn feedback labels:** use `src/skill-usage-feedback.ts` for exact-turn search, validation, and append-only snapshots; expose both MCP and CLI interfaces. Check the feedback module, CLI, and MCP tool tests.
- **Picker behavior:** change `src/picker-contract.ts` with `extensions/skill-gateway.ts`; check `test/picker-contract.test.ts` and `test/pi-extension.test.ts`.
- **BB-owned selection:** change `src/select.ts` and `bb-plugin/server.ts` together; check `test/select.test.ts` and `test/bb-skill-adapter.test.ts`, then rebuild `dist/select.js` and `bb plugin build bb-plugin`.
- **Dashboard in BB:** retired. `bb-plugin/app.tsx` registers no panel. `bb-plugin/server.ts` keeps `/select`, `/status`, and hosted mentions, and does not relay `/api` or start `serve.js`. Manage skills at `https://skills.inhouse.works`.
- **HTTP/MCP/UI behavior:** trace `src/http-mcp.ts`, `src/mcp.ts`, `src/serve.ts`, and `src/ui/`; check the corresponding MCP, HTTP, serve, and picker-HTTP tests.
- **Build/deployment:** `package.json`, `tsconfig.json`, and `vite.config.ts` define output layout. `dist/search.js` is invoked by the prompt hook and gateway skill; `dist/http-mcp.js` is invoked by the package script and plugin launcher; `dist/skill-usage-feedback-cli.js` is the global CLI fallback. Preserve these entrypoints unless updating every consumer.

The flat source/test layout is deliberate for now: module paths are small and correspond to stable build/runtime paths. Group files only when a feature gains enough internal structure to make a new directory clearer than the current ownership boundaries.

## Panel theming

The BB panel is retired, so `bb-plugin/app.tsx` registers no tabs and
`bb-plugin/server.ts` no longer injects a theme bridge. The old frame helper
remains in `bb-plugin/components/themed-dashboard.tsx` and is not mounted.

## Decision ledger

`src/select.ts` appends one `gate_decision` row per selection with the asking
host (`platform`), session, injected names, candidates, probability, reason,
and latency; `record: false` disables it for tests and embedding hosts.
`src/selection-log.ts` reads that ledger back for the dashboard's Selection
view, newest first, with status counts; `serve.ts` exposes it at
`/api/selection`. The dashboard's Analytics view keeps the older prompt-hook
search log, which still fills when a host does not use the gateway.

### `requests`: one entry per model call

Both writer paths record what they actually asked the model, in the same shape,
so one query spans hosts:

```json
"requests": [
  { "phase": "gate",   "status": "ok",    "reason": null,      "latency_ms": 393 },
  { "phase": "rerank", "status": "error", "reason": "timeout", "latency_ms": 2000 }
]
```

- `phase` — `gate` or `rerank` (`MODEL_PHASES` in `src/selection-log.ts`). The
  Jev path wrote `ranking` for its first call before the vocabulary was shared;
  the reader still reads those rows as `gate`.
- `status` — `ok` or `error`, describing that call, not the decision.
- `reason` — why the call failed (`timeout`, `http_429`,
  `invalid_answers`, …), `null` when it succeeded.
- `latency_ms` — that call's own wall time. The row's top-level `latency_ms`
  stays what it always meant: the gate call for the hook, the whole selection
  for `select.ts`.

An empty array means no call was attempted — a bypassed gate or no candidates —
which is not a failure. `src/prompt-hook.ts` writes one entry per call it made
(gate always when attempted, rerank when shadow or experiment mode ran it);
`src/select.ts` writes the Jev ranking and rerank calls. The reader turns the
first failed entry into `failure` (`gate timeout`), which the Selection view
shows beside the decision's reason.

A `gate_decision` row is the only source of the gate evaluations, and a label
only exists for a skill the host injected, so `src/skill-rerank-evaluation.ts`
draws its cases from labelled *passing* turns. Its report says so: live
exclusions split `gate_declined` from `gate_failed`, and `failed_gate_turns`
counts failed gates across every turn in the dataset — a coverage figure, not a
metric. Adding to either list must not change case counts or the existing
metrics. `gate_not_passed` survives only as a fallback for a turn whose gate rows
are missing or duplicated; a report that shows it is a data problem, not a
decline. Tests in `test/prompt-hook.test.ts` and
`test/select.test.ts` assert both writers stay inside `MODEL_PHASES`.

The plugin no longer has a `gateway-server` background service, so loading or
unloading it does not start or stop a dashboard listener. A LaunchAgent that
already runs `serve.js` is outside this plugin. `bb-plugin/server-supervision.ts`
still answers whether a plist names that entrypoint; the plugin does not call it.
