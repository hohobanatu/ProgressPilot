import { explain } from './explain.js';
import type { PpEvent } from './types.js';
import { parseInput } from './validate.js';

export interface OtelLogRecord {
  timeUnixNano: string;
  eventName: string;
  severityNumber: number;
  attributes: Record<string, string | number>;
}

export interface OtelLogsOutput {
  schema: 'pp@1-otel-logs@1';
  resource: { attributes: Record<string, string> };
  logRecords: OtelLogRecord[];
}

function nanos(timestampMs: number): string {
  return (BigInt(timestampMs) * 1000000n).toString();
}

/** Exports deterministic OpenTelemetry-shaped log records without SDK dependencies. */
export function toOtelLogs(input: unknown): OtelLogsOutput {
  const { nowMs, events } = parseInput(input);
  const explanation = explain(input);
  const logRecords: OtelLogRecord[] = [];

  const addRecord = (code: string, eventIndex: number, signal: string): void => {
    const event = eventIndex >= 0 ? (events[eventIndex] as PpEvent) : undefined;
    logRecords.push({
      timeUnixNano: nanos(event === undefined ? nowMs : event.t),
      eventName: code,
      severityNumber: 9,
      attributes: {
        'pp.event_index': eventIndex,
        'pp.signal': signal,
      },
    });
  };

  for (const fact of explanation.facts) addRecord(fact.code, fact.eventIndex, 'fact');
  for (const heuristic of explanation.heuristics) {
    addRecord(heuristic.code, heuristic.eventIndex, 'heuristic');
  }

  return {
    schema: 'pp@1-otel-logs@1',
    resource: {
      attributes: {
        'service.name': 'progresspilot',
        'pp.schema': 'pp@1',
      },
    },
    logRecords,
  };
}
