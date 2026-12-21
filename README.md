# ProgressPilot 1.0

Portable, deterministic, offline advisory engine for coding agents. Implements the
frozen `pp@1` core plus additive incremental, explanation, batch, isolation,
telemetry, loop-detection, and wait-union APIs.

- Zero runtime dependencies; Node.js >= 22; strict TypeScript ESM.
- No clocks, randomness, network, credentials, file contents, or I/O inside
  analysis. Event fields are treated as inert data.
- MIT licensed for original work.

## Quick start

```bash
npm ci
npm run build
node dist/cli.js check --input event.json
```

`check` reads one UTF-8 JSON pp@1 input and prints exactly one compact JSON object
plus a newline. Valid input exits 0, invalid input exits 3 with
`{"error":"INVALID_INPUT"}`, and I/O or usage errors exit 2 with
`{"error":"IO_OR_INTERNAL"}`.

For shadow deployment, process independent JSONL records with either command:

```bash
node dist/cli.js batch --input events.jsonl
node dist/cli.js stream-batch --input large-events.jsonl
```

Both emit `{"line":N,"output":{...}}` or `{"line":N,"error":"INVALID_INPUT"}`
per record. `batch` loads a file capped at 64 MiB and 10,000 records;
`stream-batch` uses bounded-memory chunked reading with a 1 MiB line limit and
100,000-record limit. Empty input produces no output. Batch commands exit 0 when
all records are valid, 3 when any record is invalid, and 2 for I/O/internal
failures.

## Library API

```js
import {
  analyze,
  explain,
  IncrementalAnalyzer,
  analyzeScopes,
  detectNoisyLoops,
  toOtelLogs,
  unionWaitIntervals,
} from 'progresspilot';

const output = analyze(input);
const explained = explain(input);
const incremental = new IncrementalAnalyzer(nowMs);
incremental.push(event);
const current = incremental.snapshot();
```

Additional additive APIs:

- `analyzeScopes()` isolates task/generation/workspace/actor scopes.
- `detectNoisyLoops()` reports repeated read/search/poll cycles as heuristics.
- `toOtelLogs()` exports deterministic OpenTelemetry-shaped log records without
  an SDK dependency.
- `unionWaitIntervals()` computes wait unions and returns explicit `unknown`
  values for missing or ambiguous timestamps.

`IncrementalAnalyzer` retains derived state rather than event history. After an
`InvalidInputError`, discard the instance. `explain()` uses zero-based event
indices; `facts` describes observed outcomes and `heuristics` describes derived
decisions. Declarations are emitted in `dist/index.d.ts`.

## Development

```bash
npm run typecheck
npm test
npm run bench
npm run mutation
npm run audit:dependencies
node scripts/generate-fixtures.mjs
```

CI runs `npm ci`, typecheck, tests, and dependency audit on Node 22. Dependabot
covers npm and GitHub Actions updates.

## Layout

- `src/` — validator, AVL interval set, shared engine, incremental/explanation
  APIs, scoped isolation, noisy-loop detection, telemetry, wait unions, and CLIs.
- `test/` — unit, witness, fixture, property, extension, CLI, and resource-limit
  tests.
- `fixtures/` — deterministic labeled fixtures with paired negatives.
- `docs/` — audit, contract interpretations, and shadow-deployment notes.
- `scripts/` — fixture generator, benchmarks, and mutation testing.
- `artifacts/` — local delivery packages and evidence; not committed.

## Scope and audit

The `pp@1` core contract is unchanged. All extension APIs are additive. See
[the audit and prioritization](docs/AUDIT.md) for findings, research sources,
upgrade decisions, and deferred higher-risk work.
