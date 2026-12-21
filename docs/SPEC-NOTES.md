# pp@1 contract interpretation notes

Decisions made where the contract text admits more than one reading. These are
deliberate, documented choices, not accidents.

## Investigation reset clears transient warnings

The contract says search/poll flags are retained "until investigation reset" and
that the investigation counter resets on `progress`, `change`, novel `search`,
first/changed `poll`, or `verify`. We treat all five as investigation resets that
also clear the `stagnant_search` / `excessive_polling` latches and the
fully-covered-read counter. The sentence "progress and change reset investigation
count and current search/poll warnings" is consistent with this (it does not say
"only those two").

## Claim without any prior change

For `claim`, the sub-condition "claim rev differs from most recent change" is
vacuous when no `change` has occurred for that artifact. This is required by
witness 4a (verify false, then claim true, with no change => contradiction, not
unsupported).

## Flag semantics

- `contradiction` / `unsupported`: present iff the corresponding historical
  count is positive (counts never reset).
- `repeat_reads`: level flag, active while fully-covered reads since the last
  investigation reset are >= 3.
- `exploration_limit`: level flag, active while the investigation counter >= 15.
- `stagnant_search` / `excessive_polling`: latched once triggered, cleared only
  by an investigation reset.
- `flags` are unique and sorted by ASCII code unit order.

## Read coverage

- Ranges that overlap OR are adjacent (e.g. `[1,10]` and `[11,20]`) merge into
  contiguous coverage, so `[1,20]` afterwards is a repeat.
- A revision change for a file drops its visible ranges, even if the revision
  later reverts. `compact` clears all visible ranges but no counters.
- `change` additionally drops read ranges whose file equals the artifact.
- Classification happens against the union before merging; historical
  repeat/partial counts never reset.

## Waits and time

- While a wait is open, only the matching `wait_end` is a valid event; anything
  else (including another `wait_start` or `finish`) makes the input invalid.
- Start ids are unique across the whole input, even after closing.
- An open final wait counts as waiting until `nowMs`.
- `elapsedMs = nowMs - first event t` (0 for empty input);
  `activeMs = elapsedMs - waitingMs`. Time gaps alone never imply idle/stall.

## CLI error mapping

- Malformed JSON and contract violations => exit 3, `{"error":"INVALID_INPUT"}`.
- Unreadable input file and wrong CLI usage => exit 2, `{"error":"IO_OR_INTERNAL"}`.
- Error objects are printed to stdout as one compact JSON line, matching the
  success-output shape. No stack traces or filesystem paths are ever printed.

## Robustness

- Identifiers must match `^[A-Za-z0-9_.:-]{1,96}$` (ASCII only); validation uses
  explicit character classes, never string-to-number conversion.
- All state is kept in `Map`/`Set`, so identifiers such as `__proto__` or
  `constructor` are inert data.
- The interval set is a deterministic AVL tree: O(log n) per operation
  regardless of insertion order, so adversarial inputs cannot cause quadratic
  scans. Verified by seeded property tests against a naive reference.

## Additive extension profile

- `IncrementalAnalyzer` accepts the same event shapes and produces the same
  `PpOutput` as batch analysis at each snapshot. Open waits are counted only in
  the snapshot result and are not double-counted after a later `wait_end`.
- Explanation event indices are zero-based. `facts` contains one entry per
  event; `heuristics` contains flag transitions and the final action. Empty
  input uses action event index `-1`.
- `batch` treats each JSONL line as an independent input. It emits line-numbered
  results, continues after invalid records, and exits 3 if any record is invalid.
- CLI resource limits are 64 MiB per input file, 100 JSON nesting levels, and
  10,000 JSONL records. Exceeding them is an invalid-input result (exit 3).

## Second extension profile

- `stream-batch` reads chunks rather than whole files. Lines are capped at 1 MiB
  and batches at 100,000 records; oversized lines are rejected without being
  retained in full.
- `analyzeScopes()` accepts `pp@1-scopes@1` inputs with at most 1,000 unique
  task/generation/workspace/actor scopes and 100,000 total events. Each scope
  has independent analyzer state.
- `detectNoisyLoops()` treats only read/search/poll cycles of length 1–3 repeated
  at least three times as heuristics. Other event kinds break a cycle.
- `toOtelLogs()` emits nanosecond timestamps as decimal strings to avoid
  precision loss and includes fact/heuristic signal attributes.
- `unionWaitIntervals()` merges overlapping or adjacent `[start,end)` intervals.
  Missing or ambiguous timestamps produce `unknown` rather than inferred values;
  `knownWaitingMs` remains available for known intervals.
