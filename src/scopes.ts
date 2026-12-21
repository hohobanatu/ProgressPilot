import { AnalyzerEngine } from './engine.js';
import { invalid } from './errors.js';
import type { PpOutput } from './types.js';
import { checkIdentifier, checkKeys, isRecord, parseInput } from './validate.js';

export interface Scope {
  task: string;
  generation: string;
  workspace: string;
  actor: string;
}

export interface ScopedResult {
  scope: Scope;
  output: PpOutput;
}

export interface ScopedOutput {
  schema: 'pp@1-scopes@1';
  nowMs: number;
  results: ScopedResult[];
}

const MAX_SCOPES = 1000;
const MAX_TOTAL_EVENTS = 100000;

/** Analyzes independent task/generation/workspace/actor scopes without sharing state. */
export function analyzeScopes(input: unknown): ScopedOutput {
  if (!isRecord(input)) invalid();
  checkKeys(input, ['schema', 'nowMs', 'scopes']);
  if (input.schema !== 'pp@1-scopes@1') invalid();
  const nowMs = input.nowMs;
  if (typeof nowMs !== 'number' || !Number.isSafeInteger(nowMs) || nowMs < 0) invalid();
  if (!Array.isArray(input.scopes) || input.scopes.length > MAX_SCOPES) invalid();

  const seen = new Set<string>();
  const results: ScopedResult[] = [];
  let totalEvents = 0;

  for (const raw of input.scopes) {
    if (!isRecord(raw)) invalid();
    checkKeys(raw, ['task', 'generation', 'workspace', 'actor', 'events']);
    const scope: Scope = {
      task: checkIdentifier(raw.task),
      generation: checkIdentifier(raw.generation),
      workspace: checkIdentifier(raw.workspace),
      actor: checkIdentifier(raw.actor),
    };
    if (!Array.isArray(raw.events)) invalid();
    totalEvents += raw.events.length;
    if (totalEvents > MAX_TOTAL_EVENTS) invalid();
    const key = JSON.stringify(scope);
    if (seen.has(key)) invalid();
    seen.add(key);

    const parsed = parseInput({ schema: 'pp@1', nowMs, events: raw.events });
    const engine = new AnalyzerEngine(nowMs);
    for (const event of parsed.events) engine.pushValidated(event);
    results.push({ scope, output: engine.snapshot() });
  }

  return { schema: 'pp@1-scopes@1', nowMs, results };
}
