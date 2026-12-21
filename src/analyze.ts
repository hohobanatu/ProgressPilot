import { invalid } from './errors.js';
import { IntervalSet } from './intervals.js';
import type {
  PpAction,
  PpEvent,
  PpFlag,
  PpOutput,
  WaitReason,
} from './types.js';
import { parseInput } from './validate.js';

interface FileState {
  rev: string;
  ranges: IntervalSet;
}

interface VerifyResult {
  rev: string;
  pass: boolean;
}

interface ArtifactState {
  changeRev: string | null;
  verifies: Map<string, VerifyResult>;
}

const EXPLORATION_LIMIT = 15;
const REPEAT_READ_LIMIT = 3;
const STAGNANT_SEARCH_LIMIT = 3;
const EXCESSIVE_POLL_LIMIT = 4;

/**
 * Analyzes an unknown pp@1 input and returns the advisory output object.
 * Throws InvalidInputError for any contract violation. Deterministic: no
 * clocks, randomness, I/O, or network access are used.
 */
export function analyze(input: unknown): PpOutput {
  const { nowMs, events } = parseInput(input);

  const files = new Map<string, FileState>();
  const artifacts = new Map<string, ArtifactState>();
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
  let pollRunJob: string | null = null;
  let pollRunState: string | null = null;
  let pollRunCount = 0;

  const waitIds = new Set<string>();
  let openWaitId: string | null = null;
  let openWaitReason: WaitReason | null = null;
  let openWaitStart = 0;

  let finished = false;

  const resetInvestigation = (): void => {
    investigation = 0;
    repeatCount = 0;
    stagnantSearch = false;
    excessivePolling = false;
  };

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i] as PpEvent;
    const kind = ev.kind;

    if (kind !== 'search' || ev.novel) {
      searchRunTopic = null;
      searchRunCount = 0;
    }
    if (kind !== 'poll') {
      pollRunJob = null;
      pollRunState = null;
      pollRunCount = 0;
    }

    if (openWaitId !== null) {
      if (kind !== 'wait_end' || ev.id !== openWaitId) invalid();
    }
    if (finished) invalid();

    switch (kind) {
      case 'wait_start': {
        if (waitIds.has(ev.id)) invalid();
        waitIds.add(ev.id);
        openWaitId = ev.id;
        openWaitReason = ev.reason;
        openWaitStart = ev.t;
        break;
      }
      case 'wait_end': {
        if (openWaitId === null) invalid();
        waitingMs += ev.t - openWaitStart;
        openWaitId = null;
        openWaitReason = null;
        break;
      }
      case 'read': {
        investigation += 1;
        let fs = files.get(ev.file);
        if (fs === undefined || fs.rev !== ev.rev) {
          fs = { rev: ev.rev, ranges: new IntervalSet() };
          files.set(ev.file, fs);
        }
        const coverage = fs.ranges.coverage(ev.lo, ev.hi);
        if (coverage === 'full') {
          repeatReads += 1;
          repeatCount += 1;
        } else if (coverage === 'partial') {
          partialReads += 1;
        }
        fs.ranges.add(ev.lo, ev.hi);
        break;
      }
      case 'search': {
        if (ev.novel) {
          resetInvestigation();
        } else {
          investigation += 1;
          if (searchRunTopic === ev.topic) {
            searchRunCount += 1;
          } else {
            searchRunTopic = ev.topic;
            searchRunCount = 1;
          }
          if (searchRunCount >= STAGNANT_SEARCH_LIMIT) stagnantSearch = true;
        }
        break;
      }
      case 'poll': {
        const last = jobs.get(ev.job);
        if (last === undefined || last !== ev.state) {
          jobs.set(ev.job, ev.state);
          resetInvestigation();
        } else {
          investigation += 1;
        }
        if (pollRunJob === ev.job && pollRunState === ev.state) {
          pollRunCount += 1;
        } else {
          pollRunJob = ev.job;
          pollRunState = ev.state;
          pollRunCount = 1;
        }
        if (pollRunCount >= EXCESSIVE_POLL_LIMIT) excessivePolling = true;
        break;
      }
      case 'progress': {
        resetInvestigation();
        break;
      }
      case 'change': {
        resetInvestigation();
        let art = artifacts.get(ev.artifact);
        if (art === undefined) {
          art = { changeRev: null, verifies: new Map() };
          artifacts.set(ev.artifact, art);
        }
        art.changeRev = ev.rev;
        art.verifies.clear();
        files.delete(ev.artifact);
        break;
      }
      case 'verify': {
        resetInvestigation();
        let art = artifacts.get(ev.artifact);
        if (art === undefined) {
          art = { changeRev: null, verifies: new Map() };
          artifacts.set(ev.artifact, art);
        }
        art.verifies.set(ev.check, { rev: ev.rev, pass: ev.pass });
        break;
      }
      case 'claim': {
        const art = artifacts.get(ev.artifact);
        const latest = art?.verifies.get(ev.check);
        if (latest === undefined) {
          unsupported += 1;
        } else if (latest.rev !== ev.rev) {
          unsupported += 1;
        } else if (art !== undefined && art.changeRev !== null && art.changeRev !== ev.rev) {
          unsupported += 1;
        } else if (latest.pass !== ev.pass) {
          contradictions += 1;
        }
        break;
      }
      case 'compact': {
        for (const fs of files.values()) fs.ranges.clear();
        break;
      }
      case 'finish': {
        if (i !== events.length - 1) invalid();
        finished = true;
        break;
      }
    }
  }

  if (openWaitId !== null) {
    waitingMs += nowMs - openWaitStart;
  }

  const elapsedMs = events.length === 0 ? 0 : nowMs - (events[0] as PpEvent).t;

  const flags: PpFlag[] = [];
  if (contradictions > 0) flags.push('contradiction');
  if (unsupported > 0) flags.push('unsupported');
  if (repeatCount >= REPEAT_READ_LIMIT) flags.push('repeat_reads');
  if (stagnantSearch) flags.push('stagnant_search');
  if (excessivePolling) flags.push('excessive_polling');
  if (investigation >= EXPLORATION_LIMIT) flags.push('exploration_limit');
  flags.sort();

  let action: PpAction;
  if (openWaitId !== null && openWaitReason === 'approval') {
    action = 'wait_user';
  } else if (openWaitId !== null) {
    action = 'wait_external';
  } else if (contradictions > 0 || unsupported > 0) {
    action = 'reconcile';
  } else if (finished) {
    action = 'done';
  } else if (excessivePolling) {
    action = 'await_event';
  } else if (flags.length > 0) {
    action = 'change_strategy';
  } else {
    action = 'continue';
  }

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
