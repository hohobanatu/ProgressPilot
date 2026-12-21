#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { analyze } from './analyze.js';
import { InvalidInputError } from './errors.js';

const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const MAX_BATCH_LINES = 10000;
const MAX_JSON_DEPTH = 100;

function writeLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function invalidInput(): number {
  writeLine({ error: 'INVALID_INPUT' });
  return 3;
}

function ioInternal(): number {
  writeLine({ error: 'IO_OR_INTERNAL' });
  return 2;
}

function readLimited(file: string): string {
  const stat = statSync(file);
  if (stat.isFile() && stat.size > MAX_INPUT_BYTES) throw new InvalidInputError();
  return readFileSync(file, 'utf8');
}

function withinJsonDepth(text: string): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      depth += 1;
      if (depth > MAX_JSON_DEPTH) return false;
    } else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return true;
}

function runCheck(file: string): number {
  let input: unknown;
  try {
    const text = readLimited(file);
    if (!withinJsonDepth(text)) throw new InvalidInputError();
    input = JSON.parse(text);
  } catch (error) {
    if (error instanceof InvalidInputError || error instanceof SyntaxError) {
      return invalidInput();
    }
    return ioInternal();
  }
  try {
    writeLine(analyze(input));
    return 0;
  } catch (error) {
    if (error instanceof InvalidInputError) return invalidInput();
    return ioInternal();
  }
}

function runBatch(file: string): number {
  let text: string;
  try {
    text = readLimited(file);
  } catch (error) {
    if (error instanceof InvalidInputError) return invalidInput();
    return ioInternal();
  }

  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length > MAX_BATCH_LINES) return invalidInput();

  let exitCode = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const raw = lines[index] as string;
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    try {
      if (!withinJsonDepth(line)) throw new InvalidInputError();
      const input: unknown = JSON.parse(line);
      writeLine({ line: lineNumber, output: analyze(input) });
    } catch (error) {
      if (error instanceof InvalidInputError || error instanceof SyntaxError) {
        writeLine({ line: lineNumber, error: 'INVALID_INPUT' });
        if (exitCode === 0) exitCode = 3;
      } else {
        writeLine({ line: lineNumber, error: 'IO_OR_INTERNAL' });
        exitCode = 2;
      }
    }
  }
  return exitCode;
}

function main(argv: string[]): number {
  if (argv.length === 3 && argv[1] === '--input') {
    const file = argv[2] as string;
    if (argv[0] === 'check') return runCheck(file);
    if (argv[0] === 'batch') return runBatch(file);
  }
  return ioInternal();
}

process.exit(main(process.argv.slice(2)));
