import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IntervalSet } from '../src/intervals.js';
import { Rng } from './helpers.js';
import { naiveCoverage } from './naive.js';

describe('IntervalSet', () => {
  it('classifies coverage and merges adjacency', () => {
    const set = new IntervalSet();
    assert.equal(set.coverage(1, 10), 'none');
    set.add(1, 10);
    assert.equal(set.coverage(1, 10), 'full');
    assert.equal(set.coverage(5, 15), 'partial');
    assert.equal(set.coverage(11, 20), 'none');
    set.add(11, 20);
    assert.equal(set.coverage(1, 20), 'full');
    assert.equal(set.size, 1);
  });

  it('clear resets visibility', () => {
    const set = new IntervalSet();
    set.add(1, 10);
    set.clear();
    assert.equal(set.coverage(1, 10), 'none');
    assert.equal(set.size, 0);
  });

  it('matches naive union on seeded random workloads', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const rng = new Rng(seed);
      const set = new IntervalSet();
      const ranges: Array<[number, number]> = [];
      for (let op = 0; op < 200; op += 1) {
        if (rng.bool() || ranges.length === 0) {
          const lo = 1 + rng.int(60);
          const hi = lo + rng.int(30);
          set.add(lo, hi);
          ranges.push([lo, hi]);
        } else {
          const lo = 1 + rng.int(60);
          const hi = lo + rng.int(30);
          assert.equal(
            set.coverage(lo, hi),
            naiveCoverage(ranges, lo, hi),
            `seed ${seed} op ${op} coverage(${lo},${hi})`,
          );
        }
      }
      for (let q = 0; q < 50; q += 1) {
        const lo = 1 + rng.int(60);
        const hi = lo + rng.int(30);
        assert.equal(set.coverage(lo, hi), naiveCoverage(ranges, lo, hi));
      }
    }
  });

  it('handles many disjoint ranges without degradation', () => {
    const set = new IntervalSet();
    const count = 20000;
    for (let i = 0; i < count; i += 1) {
      set.add(i * 3 + 1, i * 3 + 2);
    }
    assert.equal(set.size, count);
    assert.equal(set.coverage(1, 2), 'full');
    assert.equal(set.coverage(2, 4), 'partial');
    assert.equal(set.coverage(count * 3 - 2, count * 3 - 1), 'full');
  });
});
