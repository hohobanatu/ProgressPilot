#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { analyze } from './analyze.js';
import { InvalidInputError } from './errors.js';

function writeLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function main(argv: string[]): number {
  if (argv.length !== 3 || argv[0] !== 'check' || argv[1] !== '--input') {
    writeLine({ error: 'IO_OR_INTERNAL' });
    return 2;
  }
  const file = argv[2] as string;
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    writeLine({ error: 'IO_OR_INTERNAL' });
    return 2;
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    writeLine({ error: 'INVALID_INPUT' });
    return 3;
  }
  try {
    writeLine(analyze(input));
    return 0;
  } catch (error) {
    if (error instanceof InvalidInputError) {
      writeLine({ error: 'INVALID_INPUT' });
      return 3;
    }
    writeLine({ error: 'IO_OR_INTERNAL' });
    return 2;
  }
}

process.exit(main(process.argv.slice(2)));
