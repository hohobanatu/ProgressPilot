import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { analyze } from '../src/index.js';

const cliPath = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));
let dir: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pp-stream-test-'));
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runStream(path: string) {
  return spawnSync(process.execPath, [cliPath, 'stream-batch', '--input', path], {
    encoding: 'utf8',
  });
}

describe('streaming JSONL CLI', () => {
  it('streams valid and invalid records with per-line isolation', () => {
    const valid = { schema: 'pp@1', nowMs: 0, events: [] };
    const invalid = { schema: 'pp@1', nowMs: 5, events: [{ t: 1, kind: 'wait_end', id: 'x' }] };
    const path = join(dir, 'stream.jsonl');
    writeFileSync(path, `${JSON.stringify(valid)}\n${JSON.stringify(invalid)}\n`, 'utf8');
    const result = runStream(path);
    assert.equal(result.status, 3);
    assert.equal(result.stderr, '');
    const lines = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(lines, [
      { line: 1, output: analyze(valid) },
      { line: 2, error: 'INVALID_INPUT' },
    ]);
  });

  it('handles empty files, CRLF, and missing files', () => {
    const empty = join(dir, 'empty.jsonl');
    writeFileSync(empty, '', 'utf8');
    const emptyResult = runStream(empty);
    assert.equal(emptyResult.status, 0);
    assert.equal(emptyResult.stdout, '');

    const valid = { schema: 'pp@1', nowMs: 0, events: [] };
    const crlf = join(dir, 'crlf.jsonl');
    writeFileSync(crlf, `${JSON.stringify(valid)}\r\n`, 'utf8');
    const crlfResult = runStream(crlf);
    assert.equal(crlfResult.status, 0);
    assert.equal(JSON.parse(crlfResult.stdout).line, 1);

    const missingResult = runStream(join(dir, 'missing.jsonl'));
    assert.equal(missingResult.status, 2);
    assert.equal(missingResult.stdout, '{"error":"IO_OR_INTERNAL"}\n');
  });

  it('matches batch output across chunk boundaries', () => {
    const valid = { schema: 'pp@1', nowMs: 0, events: [] };
    const invalid = { schema: 'pp@1', nowMs: 5, events: [{ t: 1, kind: 'wait_end', id: 'x' }] };
    const lines = [
      JSON.stringify(valid),
      `${' '.repeat(100000)}${JSON.stringify(valid)}`,
      JSON.stringify(invalid),
      ...Array.from({ length: 100 }, () => JSON.stringify(valid)),
    ];
    const path = join(dir, 'parity.jsonl');
    writeFileSync(path, `${lines.join('\n')}\n`, 'utf8');
    const streamResult = runStream(path);
    const batchResult = spawnSync(
      process.execPath,
      [cliPath, 'batch', '--input', path],
      { encoding: 'utf8' },
    );
    assert.equal(streamResult.status, batchResult.status);
    assert.equal(streamResult.stdout, batchResult.stdout);
  });

  it('rejects an overlong line without reading the whole file', () => {
    const path = join(dir, 'long-line.jsonl');
    writeFileSync(path, `${' '.repeat(1024 * 1024 + 1)}\n`, 'utf8');
    const result = runStream(path);
    assert.equal(result.status, 3);
    assert.equal(result.stdout, '{"line":1,"error":"INVALID_INPUT"}\n');
  });
});
