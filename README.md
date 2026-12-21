# ProgressPilot 1.0

Portable, deterministic, offline advisory engine for coding agents. Implements the
frozen `pp@1` event-analysis contract: given a sequential timeline of inert,
untrusted events, it computes waiting/active time, read coverage statistics,
claim/verify consistency counts, investigation pressure, advisory flags, and a
single next-action recommendation.

- Zero runtime dependencies; Node.js >= 22; strict TypeScript ESM.
- No clocks, randomness, network, credentials, file contents, or I/O inside
  analysis. Event fields are treated as inert data (prototype-like identifiers
  are safe; all lookups use `Map`).
- MIT licensed for original work.

## Quick start

```bash
npm ci
npm run build          # produces dist/cli.js and dist/index.js (+ declarations)
node dist/cli.js check --input event.json
```

Input is UTF-8 JSON: `{"schema":"pp@1","nowMs":100,"events":[...]}`.
The CLI prints exactly one compact JSON object plus a newline on stdout.

| Situation | Exit code | Output |
| --- | --- | --- |
| Valid input (including findings) | 0 | analysis result object |
| Invalid input / malformed JSON | 3 | `{"error":"INVALID_INPUT"}` |
| I/O or internal error, bad CLI usage | 2 | `{"error":"IO_OR_INTERNAL"}` |

## Library API

```js
import { analyze, InvalidInputError } from 'progresspilot';

const output = analyze(input); // input: unknown; throws InvalidInputError when invalid
```

`dist/index.d.ts` declares `analyze(input: unknown)` and all pp@1 types.

## Development

```bash
npm run typecheck   # strict typecheck of src + test
npm test            # build + unit/witness/fixture/property/CLI tests
npm run bench       # 1k/10k/100k benchmarks -> artifacts/bench-results.json
npm run mutation    # 12 deliberate code mutations -> artifacts/mutation-results.json
node scripts/generate-fixtures.mjs  # regenerate deterministic fixtures
```

## Layout

- `src/` — validator, AVL-based interval set, analyzer, CLI, public API.
- `test/` — unit tests, mandatory witnesses, seeded property tests against a
  naive reference implementation, CLI integration tests, fixture runner.
- `fixtures/` — deterministic labeled fixtures with paired negatives and
  boundary cases (expected outputs hand-computed from the contract).
- `docs/` — contract interpretation notes and read-only shadow integration notes.
- `scripts/` — fixture generator, benchmarks, mutation testing.
- `artifacts/` — locally generated delivery packages and evidence (not committed).

## Scope

This release delivers CORE `pp@1` only. EXTENSIONS (incremental API, explanation
codes with event indices, multi-workspace isolation, concurrent wait unions,
noisy-loop heuristics) are not implemented. See `docs/SPEC-NOTES.md` for
interpretation decisions and `docs/INTEGRATION.md` for shadow-deployment notes.
