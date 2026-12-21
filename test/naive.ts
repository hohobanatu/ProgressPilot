import type { PpAction, PpFlag, PpOutput } from '../src/types.js';

/**
 * Deliberately naive, obviously-correct reference implementation used only by
 * property tests. Assumes structurally valid input; uses plain arrays and
 * full re-normalization instead of the AVL interval set.
 */

type Range = [number, number];
type Coverage = 'full' | 'partial' | 'none';

function normalize(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Range[] = [];
  for (const [lo, hi] of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && lo <= last[1] + 1) {
      if (hi > last[1]) last[1] = hi;
    } else {
      merged.push([lo, hi]);
    }
  }
  return merged;
}

export function naiveCoverage(ranges: Range[], lo: number, hi: number): Coverage {
  let intersects = false;
  for (const [a, b] of normalize(ranges)) {
    if (a <= lo && b >= hi) return 'full';
    if (b >= lo && a <= hi) intersects = true;
  }
  return intersects ? 'partial' : 'none';
}

interface NaiveEvent {
  t: number;
  kind: string;
  [key: string]: unknown;
}

export function naiveAnalyze(input: {
  nowMs: number;
  events: NaiveEvent[];
}): PpOutput {
  const { nowMs, events } = input;
  const files = new Map<string, { rev: string; ranges: Range[] }>();
  const artifacts = new Map<
    string,
    { changeRev: string | null; verifies: Map<string, { rev: string; pass: boolean }> }
  >();
  const jobs = new Map<string, string>();

  let waitingMs = 0;
  let repeatReads = 0;
  let partialReads = 0;
  let contradictions = 0;
  let unsupported = 0;
  let investigation = 0;
  let repeatCount = 0;
  let stagnantSearch = false;
  let excessivePolling = false;
  let searchRunTopic: string | null = null;
  let searchRunCount = 0;
  let pollRunKey = '';
  let pollRunCount = 0;
  const waitIds = new Set<string>();
  let openWaitId: string | null = null;
  let openWaitReason = '';
  let openWaitStart = 0;
  let finished = false;

  const reset = (): void => {
    investigation = 0;
    repeatCount = 0;
    stagnantSearch = false;
    excessivePolling = false;
  };

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i] as NaiveEvent;
    if (ev.kind !== 'search' || ev.novel === true) {
      searchRunTopic = null;
      searchRunCount = 0;
    }
    if (ev.kind !== 'poll') {
      pollRunKey = '';
      pollRunCount = 0;
    }
    if (openWaitId !== null && (ev.kind !== 'wait_end' || ev.id !== openWaitId)) {
      throw new Error('naive: invalid wait sequence');
    }
    switch (ev.kind) {
      case 'wait_start':
        waitIds.add(ev.id as string);
        openWaitId = ev.id as string;
        openWaitReason = ev.reason as string;
        openWaitStart = ev.t;
        break;
      case 'wait_end':
        waitingMs += ev.t - openWaitStart;
        openWaitId = null;
        break;
      case 'read': {
        investigation += 1;
        const file = ev.file as string;
        const rev = ev.rev as string;
        let fs = files.get(file);
        if (fs === undefined || fs.rev !== rev) {
          fs = { rev, ranges: [] };
          files.set(file, fs);
        }
        const lo = ev.lo as number;
        const hi = ev.hi as number;
        const cov = naiveCoverage(fs.ranges, lo, hi);
        if (cov === 'full') {
          repeatReads += 1;
          repeatCount += 1;
        } else if (cov === 'partial') {
          partialReads += 1;
        }
        fs.ranges.push([lo, hi]);
        break;
      }
      case 'search':
        if (ev.novel === true) {
          reset();
        } else {
          investigation += 1;
          const topic = ev.topic as string;
          if (searchRunTopic === topic) searchRunCount += 1;
          else {
            searchRunTopic = topic;
            searchRunCount = 1;
          }
          if (searchRunCount >= 3) stagnantSearch = true;
        }
        break;
      case 'poll': {
        const job = ev.job as string;
        const state = ev.state as string;
        const last = jobs.get(job);
        if (last === undefined || last !== state) {
          jobs.set(job, state);
          reset();
        } else {
          investigation += 1;
        }
        const key = `${job}${state}`;
        if (pollRunKey === key) pollRunCount += 1;
        else {
          pollRunKey = key;
          pollRunCount = 1;
        }
        if (pollRunCount >= 4) excessivePolling = true;
        break;
      }
      case 'progress':
        reset();
        break;
      case 'change': {
        reset();
        const artifact = ev.artifact as string;
        let art = artifacts.get(artifact);
        if (art === undefined) {
          art = { changeRev: null, verifies: new Map() };
          artifacts.set(artifact, art);
        }
        art.changeRev = ev.rev as string;
        art.verifies.clear();
        files.delete(artifact);
        break;
      }
      case 'verify': {
        reset();
        const artifact = ev.artifact as string;
        let art = artifacts.get(artifact);
        if (art === undefined) {
          art = { changeRev: null, verifies: new Map() };
          artifacts.set(artifact, art);
        }
        art.verifies.set(ev.check as string, {
          rev: ev.rev as string,
          pass: ev.pass as boolean,
        });
        break;
      }
      case 'claim': {
        const art = artifacts.get(ev.artifact as string);
        const latest = art?.verifies.get(ev.check as string);
        if (latest === undefined) unsupported += 1;
        else if (latest.rev !== ev.rev) unsupported += 1;
        else if (art !== undefined && art.changeRev !== null && art.changeRev !== ev.rev) {
          unsupported += 1;
        } else if (latest.pass !== ev.pass) contradictions += 1;
        break;
      }
      case 'compact':
        for (const fs of files.values()) fs.ranges = [];
        break;
      case 'finish':
        finished = true;
        break;
      default:
        throw new Error(`naive: unknown kind ${ev.kind}`);
    }
  }
  if (openWaitId !== null) {
    waitingMs += nowMs - openWaitStart;
  }

  const elapsedMs = events.length === 0 ? 0 : nowMs - (events[0] as NaiveEvent).t;

  const flags: PpFlag[] = [];
  if (contradictions > 0) flags.push('contradiction');
  if (unsupported > 0) flags.push('unsupported');
  if (repeatCount >= 3) flags.push('repeat_reads');
  if (stagnantSearch) flags.push('stagnant_search');
  if (excessivePolling) flags.push('excessive_polling');
  if (investigation >= 15) flags.push('exploration_limit');
  flags.sort();

  let action: PpAction;
  if (openWaitId !== null && openWaitReason === 'approval') action = 'wait_user';
  else if (openWaitId !== null) action = 'wait_external';
  else if (contradictions > 0 || unsupported > 0) action = 'reconcile';
  else if (finished) action = 'done';
  else if (excessivePolling) action = 'await_event';
  else if (flags.length > 0) action = 'change_strategy';
  else action = 'continue';

  return {
    schema: 'pp@1',
    elapsedMs,
    waitingMs,
    activeMs: elapsedMs - waitingMs,
    repeatReads,
    partialReads,
    contradictions,
    unsupported,
    investigations: investigation,
    flags,
    action,
  };
}
