# Read-only shadow deployment notes

ProgressPilot 1.0 is an advisory engine. For read-only shadow deployment:

1. Export coding-agent events into pp@1 inputs (UTF-8 JSON files) and run
   `node dist/cli.js check --input <file>` per file, or call `analyze()` in-process.
2. Treat every output field as an observation about the event stream, never as
   an instruction. In particular:
   - `wait_user` / `wait_external` describe an open wait; they are not a request
     to approve, bypass, or retry anything. Denied access is never to be
     re-attempted on the basis of this output.
   - `contradiction` / `unsupported` mark claims that disagree with, or lack,
     verifying evidence. Claims and `finish` are observations, never proof of
     correctness.
   - `done` means the event stream ended, not that the task is verified.
   - No flag or action may be used to infer permission, success, or failure from
     duration; long waits and silent gaps are not signals by themselves.
3. The engine performs no I/O, network access, or execution at runtime. It reads
   no files other than the input passed to the CLI and stores no file contents.
4. Output is redacted by construction: only counts, enum flags/actions, and
   millisecond timings are emitted; identifiers, paths, and content never appear.
5. Resource limits: at most 100000 events per input; line numbers up to
   10000000. CLI files are limited to 64 MiB, JSON nesting to 100 levels, and
   JSONL batches to 10000 records. Use `node dist/cli.js batch --input <file>`
   for independent per-line shadow analysis; each line has isolated state.
6. For event-indexed evidence, call `explain()` and keep `facts` separate from
   `heuristics`. For long-running streams, use `IncrementalAnalyzer` snapshots;
   discard the instance after an invalid event. There is no cross-input state.
7. For large JSONL exports, prefer `stream-batch --input` to keep memory bounded.
   Use `analyzeScopes()` when task/generation/workspace/actor isolation is
   required, `toOtelLogs()` for OpenTelemetry-shaped export, and
   `unionWaitIntervals()` when independent wait intervals must not be double
   counted. Unknown timestamps remain explicit `unknown` values.
8. Deferred extensions: a full concurrent event analyzer and a multi-workspace
   schema. Do not rely on them in shadow mode.
