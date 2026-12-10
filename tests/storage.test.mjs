import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldSaveProgress } from '../src/lib/storage.js';

test('playback progress saves once per five-second change, including backward seeks', () => {
  assert.equal(shouldSaveProgress(Number.NEGATIVE_INFINITY, 0), true);
  assert.equal(shouldSaveProgress(0, 0.25), false);
  assert.equal(shouldSaveProgress(0, 5), true);
  assert.equal(shouldSaveProgress(10, 4), true);
  assert.equal(shouldSaveProgress(10, 11), false);
  assert.equal(shouldSaveProgress(10, Number.NaN), false);
});
