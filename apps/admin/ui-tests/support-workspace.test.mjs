import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SupportWorkspace from '../dist/tests/components/SupportWorkspace.js';
test('support screen mounts no private form or retained detail until current bounded admin access', () => {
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
  assert.match(html, /Checking current support admin access/);
  assert.doesNotMatch(
    html,
    /textarea|fieldset|Named operator UUID|Original grant|signature|Listings:|Audit receipt:/,
  );
});
