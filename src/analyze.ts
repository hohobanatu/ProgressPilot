import { AnalyzerEngine } from './engine.js';
import type { PpOutput } from './types.js';
import { parseInput } from './validate.js';

/**
 * Analyzes an unknown pp@1 input and returns the advisory output object.
 * Throws InvalidInputError for any contract violation. Deterministic: no
 * clocks, randomness, I/O, or network access are used.
 */
export function analyze(input: unknown): PpOutput {
  const { nowMs, events } = parseInput(input);
  const engine = new AnalyzerEngine(nowMs);
  for (const event of events) engine.pushValidated(event);
  return engine.snapshot();
}
