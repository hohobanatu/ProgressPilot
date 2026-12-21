# ProgressPilot audit and enhancement plan

## Audit summary

### Code quality
- Strict TypeScript, small modules, deterministic transitions, and a naive reference implementation for property tests are strengths.
- The analyzer was refactored into a shared stateful engine so batch, incremental, and explanation APIs use identical rules. The frozen `pp@1` output contract is unchanged.
- Technical debt reduced: no separate event-history implementation, no duplicated transition logic, and mutation tests now cover the shared engine.

### Security
- Zero runtime dependencies; analysis performs no I/O, network access, execution, or clock/randomness use.
- Untrusted identifiers use `Map`/`Set`, including prototype-like names.
- CLI input is now capped at 64 MiB, JSON nesting at 100 levels, and JSONL batches at 10,000 records. Engine event and interval caps bound derived state.
- Errors remain redacted: no stack traces, filesystem paths, file contents, or identifiers are emitted.
- `npm audit` reports zero vulnerabilities. A streaming JSON parser was deliberately not added because untrusted-input parser risks and the zero-runtime-dependency constraint outweigh the benefit.

### Performance
- AVL interval sets avoid quadratic behavior on disjoint or adversarial ranges.
- Incremental analysis retains derived state rather than event history; explanation flag diffs are computed only when requested.
- Existing 1k/10k/100k benchmarks remain the regression baseline.

### Documentation and delivery
- README, contract notes, and shadow-deployment notes are updated for the additive extension profile.
- CI now runs locked installs, typecheck, tests, and dependency audit. Dependabot covers npm and GitHub Actions.
- Delivery artifacts remain local and untracked; source and compiled packages are reproducible.

## Prioritized enhancements

Priority considers impact, effort, and regression risk. All five are implemented without changing `check` output.

| Priority | Enhancement | Impact | Effort | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Untrusted-input resource hardening | High | Low | Low | Implemented: byte/depth/batch limits and engine caps |
| 2 | CI, supply-chain hardening, and supported dependency upgrades | High | Low | Low | Implemented: CI, Dependabot, audit script, lockfile update |
| 3 | Event-indexed explanation API separating facts from heuristics | High | Medium | Low | Implemented: `explain()` |
| 4 | JSONL batch command with per-record isolation | High | Medium | Low | Implemented: `batch --input` |
| 5 | Incremental API with snapshots, limits, and batch parity | High | Medium | Medium | Implemented: `IncrementalAnalyzer`; shared-engine regression suite |

The first-round higher-risk items are now handled as separate additive primitives where safe: scoped isolation, noisy-loop heuristics, OpenTelemetry-shaped logs, streaming JSONL, and wait-union/unknown-time handling. A full concurrent event analyzer and a multi-workspace schema remain deferred.

## Second enhancement round

| Priority | Enhancement | Impact | Effort | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Streaming JSONL with byte-bounded lines | High | Medium | Low | Implemented: `stream-batch --input` |
| 2 | Task/generation/workspace/actor scoped isolation | High | Medium | Medium | Implemented: `analyzeScopes()` |
| 3 | OpenTelemetry-shaped deterministic log export | High | Medium | Low | Implemented: `toOtelLogs()` |
| 4 | Wait interval unions with explicit unknown time | High | Medium | Medium | Implemented: `unionWaitIntervals()` |
| 5 | Noisy-loop detection with advisory next steps | Medium | Medium | Medium | Implemented: `detectNoisyLoops()` |

Additional research: [JSONL streaming](https://jsonl.co/guide/jsonl-streaming), [AWS tenant isolation for agents](https://aws.amazon.com/blogs/machine-learning/implementing-tenant-isolation-using-agents-for-amazon-bedrock-in-a-multi-tenant-environment/), [OpenTelemetry logs data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/), and [Flink watermarks](https://docs.confluent.io/cloud/current/flink/concepts/timely-stream-processing.html).

## Upgrade handling

- Updated supported development ranges to `@types/node ^22.20.8` and `typescript ^5.9.3`; lockfile regenerated.
- Node engine remains `>=22`; no runtime dependency was introduced.
- Major upgrades to TypeScript 7 and `@types/node` 26 are deferred pending compatibility review, not applied blindly.
- Second upgrade review: no supported-major updates were required; wanted versions match the lockfile. Major-version deferrals remain unchanged.
- `npm run audit:dependencies` is available locally and in CI.

## Research sources

- [OpenTelemetry: AI Agent Observability](https://opentelemetry.io/blog/2025/ai-agent-observability/) (reference `NQjRq3DD`) — traces, metrics, logs, and stable agent/task context.
- [Axoniq: AI Agent Explainability and Event Sourcing](https://www.axoniq.io/blog/ai-agent-explainability-event-sourcing-infrastructure) (reference `etg4SpAJ`) — reconstructing decisions from event history.
- [Node.js security guidance](https://github.com/nodejs/node/blob/main/SECURITY.md) (reference `lqutJYPA`) — validate untrusted input and limit expensive operations.
- [stream-json security warning](https://github.com/uhop/stream-json) (reference `LpMOt3H8`) — streaming parsers still require hostile-input limits.
- [Locked dependency CI practices](https://charlesjones.dev/blog/npm-supply-chain-attacks-ci-cd-locked-dependencies) (reference `6JpjT9JR`) — committed lockfiles, `npm ci`, audits, and reviewable upgrades.
