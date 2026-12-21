# ProgressPilot 1.0

Portable, deterministic, offline advisory engine for coding agents. Implements the
frozen `pp@1` event-analysis contract plus additive incremental, explanation, and
JSONL batch APIs.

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

For shadow deployment, `batch` reads JSONL with one independent pp@1 input per
line and emits one result per line:

```bash
node dist/cli.js batch --input events.jsonl
```

Each output line is `{"line":N,"output":{...}}` or
`{"line":N,"error":"INVALID_INPUT"}`. The batch exits 0 when all records are
valid, 3 when any record is invalid, and 2 for I/O/internal failures. Empty input
files produce no output. Input files are limited to 64 MiB, JSON nesting to 100
levels, and batches to 10,000 records.

## Library API

```js
import { analyze, explain, IncrementalAnalyzer } from 'progresspilot';

const output = analyze(input); // unknown input; throws InvalidInputError
const explained = explain(input); // output + event-indexed facts and heuristics

const incremental = new IncrementalAnalyzer(nowMs);
incremental.push(event);
const current = incremental.snapshot();
```

`IncrementalAnalyzer` retains derived state rather than event history and enforces
configurable event/interval limits. After an `InvalidInputError`, discard the
instance. `explain()` uses zero-based event indices; its `facts` array describes
observed event outcomes and `heuristics` describes derived flag/action decisions.
Declarations are emitted in `dist/index.d.ts`.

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

- `src/` — validator, AVL interval set, shared engine, batch analyzer, incremental
  analyzer, explanation API, and CLI.
- `test/` — unit, witness, fixture, property, incremental, explanation, CLI, and
  resource-limit tests.
- `fixtures/` — deterministic labeled fixtures with paired negatives.
- `docs/` — audit, contract interpretations, and shadow-deployment notes.
- `scripts/` — fixture generator, benchmarks, and mutation testing.
- `artifacts/` — local delivery packages and evidence; not committed.

## Scope and audit

The `pp@1` core contract is unchanged. Incremental, explanation, and batch APIs
are additive. See [the audit and prioritization](docs/AUDIT.md) for findings,
research sources, upgrade decisions, and deferred higher-risk extensions.
