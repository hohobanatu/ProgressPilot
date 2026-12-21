import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { analyze } from '../src/index.js';

const cliPath = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));
const maxInputBytes = 64 * 1024 * 1024;
let dir: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pp-batch-test-'));
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runCli(args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });
}

function writeInput(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

describe('batch CLI and resource limits', () => {
  it('processes JSONL records independently', () => {
    const first = { schema: 'pp@1', nowMs: 0, events: [] };
    const second = {
      schema: 'pp@1',
      nowMs: 100,
      events: [{ t: 1, kind: 'read', file: 'f', rev: 'v1', lo: 1, hi: 10 }],
    };
    const invalid = { schema: 'pp@1', nowMs: 5, events: [{ t: 1, kind: 'wait_end', id: 'x' }] };
    const path = writeInput(
      'mixed.jsonl',
      `${JSON.stringify(first)}\n${JSON.stringify(invalid)}\n${JSON.stringify(second)}\n`,
    );
    const result = runCli(['batch', '--input', path]);
    assert.equal(result.status, 3);
    assert.equal(result.stderr, '');
    const lines = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(lines, [
      { line: 1, output: analyze(first) },
      { line: 2, error: 'INVALID_INPUT' },
      { line: 3, output: analyze(second) },
    ]);
  });

  it('returns zero for an all-valid or empty batch', () => {
    const valid = writeInput(
      'valid.jsonl',
      '{"schema":"pp@1","nowMs":0,"events":[]}\n',
    );
    const validResult = runCli(['batch', '--input', valid]);
    assert.equal(validResult.status, 0);
    assert.equal(validResult.stdout.trim().split('\n').length, 1);

    const empty = writeInput('empty.jsonl', '');
    const emptyResult = runCli(['batch', '--input', empty]);
    assert.equal(emptyResult.status, 0);
    assert.equal(emptyResult.stdout, '');
  });

  it('enforces batch line and input byte limits', () => {
    const tooManyLines = writeInput('too-many.jsonl', '{}\n'.repeat(10001));
    const linesResult = runCli(['batch', '--input', tooManyLines]);
    assert.equal(linesResult.status, 3);
    assert.equal(linesResult.stdout, '{"error":"INVALID_INPUT"}\n');

    const largePath = join(dir, 'large.json');
    const fd = openSync(largePath, 'w');
    ftruncateSync(fd, maxInputBytes + 1);
    closeSync(fd);
    const largeResult = runCli(['check', '--input', largePath]);
    assert.equal(largeResult.status, 3);
    assert.equal(largeResult.stdout, '{"error":"INVALID_INPUT"}\n');
  });

  it('rejects excessive JSON nesting without leaking paths', () => {
    const path = writeInput('deep.json', `${'['.repeat(101)}0${']'.repeat(101)}`);
    const result = runCli(['check', '--input', path]);
    assert.equal(result.status, 3);
    assert.equal(result.stdout, '{"error":"INVALID_INPUT"}\n');
    assert.ok(!result.stdout.includes(dir));
  });

  it('keeps missing-file behavior as an I/O error', () => {
    const result = runCli(['batch', '--input', join(dir, 'missing.jsonl')]);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '{"error":"IO_OR_INTERNAL"}\n');
  });
});
