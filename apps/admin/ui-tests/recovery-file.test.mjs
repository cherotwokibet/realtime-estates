import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import RecoveryFileControls from '../dist/tests/components/RecoveryFileControls.js';
const render = (kind, patch = {}) =>
  renderToStaticMarkup(
    React.createElement(RecoveryFileControls, {
      kind,
      label: kind,
      recovery: {
        ready: true,
        busy: false,
        pending: null,
        exportRetained: async () => {
          throw Error('SSR must not read');
        },
        importRetained: async () => {
          throw Error('SSR must not write');
        },
        cancel: () => {
          throw Error('SSR must not cancel');
        },
        ...patch,
      },
    }),
  );
test('all recovery kinds expose an explicit scoped file chooser, no automatic export and no private original values', () => {
  for (const kind of [
    'settings',
    'report',
    'deletion-triage',
    'deletion-privacy',
    'capture-admin',
    'capture-agent',
    'support-consent',
  ]) {
    const html = render(kind);
    assert.match(html, /type="file"/);
    assert.match(html, /accept=".json,application\/json"/);
    assert.match(html, /same workspace and current/);
    assert.doesNotMatch(html, /Save encrypted recovery file/);
    assert.doesNotMatch(html, /PRIVATE_529|synthetic.bearer/);
  }
});
test('unready or busy controls stay disabled; retained originals allow export but refuse replacement import', () => {
  for (const patch of [{ ready: false }, { busy: true }])
    assert.match(
      render('report', patch),
      /<fieldset aria-label="Encrypted recovery file" disabled=""/,
    );
  const html = render('report', { pending: { operationId: 'PRIVATE_529' } });
  assert.match(html, /<input[^>]*disabled=""/);
  assert.match(html, /Save encrypted recovery file/);
  assert.doesNotMatch(html, /PRIVATE_529/);
});
