import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SupportWorkspace from '../dist/tests/components/SupportWorkspace.js';
test('support screen starts without private facts and explains approval, separate identity, bounded scope and audit limits', () => {
  const html = renderToStaticMarkup(
    React.createElement(SupportWorkspace, {
      instanceId: '00000000-0000-4000-8000-000000000099',
      scope: {
        instanceId: '00000000-0000-4000-8000-000000000099',
        tenantId: '00000000-0000-4000-8000-000000000001',
        actorId: '00000000-0000-4000-8000-000000000010',
      },
    }),
  );
  for (const label of [
    'Company admin consent',
    'Named operator UUID',
    'Duration in seconds',
    'Approve limited support',
    'Read company state and audit',
    'Revoke support now',
    'Separate operator view',
    'Read audited support counts',
  ])
    assert.ok(html.includes(label));
  assert.match(html, /No company or operator data loaded/);
  assert.match(html, /does not permit edits or contact access/);
  assert.doesNotMatch(html, /signature|Listings:|Audit receipt:/);
});
