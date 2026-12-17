import test from 'node:test';
import assert from 'node:assert/strict';
import { installDepartureWarning } from '../dist/tests/lib/departure-warning.js';

test('native departure cancellation follows current dirty state, including reverting unsent edits', () => {
  const target = new EventTarget();
  let dirty = false;
  const dispose = installDepartureWarning(target, () => dirty);
  const attempt = () => {
    const e = new Event('beforeunload', { cancelable: true });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(attempt(), false);
  dirty = true;
  assert.equal(attempt(), true);
  assert.equal(attempt(), true);
  dirty = false;
  assert.equal(attempt(), false);
  dispose();
});

test('private workspace unmount removes its warning even while unsent edits remain dirty', () => {
  const target = new EventTarget();
  const dispose = installDepartureWarning(target, () => true);
  dispose();
  dispose();
  const e = new Event('beforeunload', { cancelable: true });
  target.dispatchEvent(e);
  assert.equal(e.defaultPrevented, false);
});
