import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { routePilotCustomerRequest } from '../../../scripts/native-pilot-customer-bridge.mjs';
import { startStaffPreview } from './staff-preview.mjs';
import { CustomerFavouritesClient, RealtorApiClient } from '@realtor/api-client';
import { readMobilePilotProperty } from '../../mobile/src/pilot-catalogue.ts';
const mode = 'synthetic-mobile-customer-v1';
const config = { port: 0, enquiryPreview: 'synthetic-v1', enquiryCatalogue: 'synthetic-v1' };
test('separate customer bridge forwards only explicit customer routes and retains upstream identity checks', async () => {
  const p = await startStaffPreview({ ...config, customerPilotMode: mode });
  const bridge = createServer(async (req, res) => {
    if (!(await routePilotCustomerRequest(req, res, p.origin))) {
      res.writeHead(404);
      res.end('{}');
    }
  });
  try {
    await new Promise((resolve) => bridge.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + bridge.address().port;
    const response = await fetch(origin + '/dev/mobile-customer/session', {
      method: 'POST',
      headers: { 'X-Realtor-Preview-Customer': 'b' },
    });
    assert.equal(response.status, 200);
    const g = await response.json();
    assert(g.customerId.endsWith('15'));
    const sdk = new CustomerFavouritesClient({
      baseUrl: origin,
      allowLoopbackHttp: true,
      scope: { tenantId: g.tenantId, customerId: g.customerId },
    });
    assert.equal((await sdk.getAccount({ bearerToken: g.bearerToken })).customerId, g.customerId);
    assert.equal((await sdk.listFavourites({ bearerToken: g.bearerToken })).items.length, 0);
    assert.equal(
      (
        await fetch(origin + '/v2/staff/listings', {
          headers: { Authorization: 'Bearer ' + g.bearerToken },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(origin + '/v2/properties/search', {
          headers: { Authorization: 'Bearer ' + g.bearerToken },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(origin + '/v2/customer/account', {
          headers: { Authorization: 'Bearer ' + g.bearerToken, Cookie: 'x=y' },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(origin + '/dev/mobile-customer/session', {
          method: 'POST',
          headers: { 'X-Realtor-Preview-Customer': 'admin' },
        })
      ).status,
      403,
    );
  } finally {
    bridge.closeAllConnections();
    await new Promise((resolve) => bridge.close(resolve));
    await p.close();
  }
});
test('current catalogue opt-in binds two real signed customers to the same public SQL listing', async () => {
  for (const tenantSlug of ['realtime-estates', 'sample-homes']) {
    const p = await startStaffPreview({ ...config, tenantSlug, customerPilotMode: mode });
    try {
      const api = new RealtorApiClient({
        baseUrl: p.origin,
        allowLoopbackHttp: true,
        privacyNoticeVersion: 'synthetic-staff-notice-v1',
      });
      const target = (await api.searchPropertiesV2({ purpose: 'rent', period: 'month', beds: '0' }))
        .items[0];
      assert(target);
      const detailConfig = {
        mode: 'synthetic-public-pilot-v1',
        tenantSlug,
        apiOrigin: p.origin,
        allowLoopbackHttp: true,
      };
      const freshDetail = await readMobilePilotProperty(
        detailConfig,
        target.id,
        new AbortController().signal,
      );
      assert.equal(freshDetail.status, 'found');
      assert.equal(freshDetail.property.id, target.id);
      const grants = [];
      for (const persona of ['a', 'b']) {
        const r = await fetch(p.origin + '/dev/mobile-customer/session', {
          method: 'POST',
          headers: { 'X-Realtor-Preview-Customer': persona },
        });
        assert.equal(r.status, 200);
        assert.equal(r.headers.get('cache-control'), 'no-store');
        const g = await r.json();
        grants.push(g);
        assert.equal(
          g.customerId,
          '00000000-0000-4000-8000-0000000000' + (persona === 'a' ? '13' : '15'),
        );
        const payload = JSON.parse(
          Buffer.from(g.bearerToken.split('.')[1], 'base64url').toString(),
        );
        assert.equal(payload.sub, g.customerId);
        assert.equal(new Date(payload.exp * 1000).toISOString(), g.expiresAt);
        assert(payload.exp - payload.iat <= 120 && Date.parse(g.expiresAt) > Date.now());
      }
      const clients = grants.map(
        (g) =>
          new CustomerFavouritesClient({
            baseUrl: p.origin,
            scope: { tenantId: g.tenantId, customerId: g.customerId },
            allowLoopbackHttp: true,
          }),
      );
      const auth = grants.map((g) => ({ bearerToken: g.bearerToken }));
      assert.equal((await clients[0].getAccount(auth[0])).customerId, grants[0].customerId);
      const state = await clients[0].getFavourite(target.id, auth[0]);
      assert.equal(state.saved, false);
      const command = {
        policy: 'customer-favourite-command-v1',
        operationId: randomUUID(),
        listingId: target.id,
        expectedVersion: state.version,
        saved: true,
      };
      const saved = await clients[0].setFavourite(command, auth[0]);
      assert.equal(saved.saved, true);
      assert.deepEqual(await clients[0].setFavourite(command, auth[0]), saved);
      const list = await clients[0].listFavourites(auth[0]);
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].listingId, target.id);
      assert.equal((await clients[1].listFavourites(auth[1])).items.length, 0);
      assert.equal((await clients[1].getFavourite(target.id, auth[1])).saved, false);
      const refused = await fetch(p.origin + '/v2/staff/listings', {
        headers: { Authorization: 'Bearer ' + grants[0].bearerToken },
      });
      assert.equal(refused.status, 403);
      const removed = await clients[0].setFavourite(
        { ...command, operationId: randomUUID(), expectedVersion: saved.version, saved: false },
        auth[0],
      );
      assert.equal(removed.saved, false);
      assert.equal((await clients[0].listFavourites(auth[0])).items.length, 0);
      const staff = { bearerToken: p.enquiryStaff.admin.bearerToken };
      const current = await api.getStaffListingV2(target.id, staff);
      await api.controlListingV2(
        {
          operationId: randomUUID(),
          kind: 'set_publication',
          listingId: target.id,
          expectedListingVersion: current.version,
          publicationStatus: 'paused',
        },
        staff,
      );
      assert.equal(
        (await readMobilePilotProperty(detailConfig, target.id, new AbortController().signal))
          .status,
        'unavailable',
      );
      for (const headers of [
        { Origin: p.origin },
        { 'Sec-Fetch-Site': 'same-origin' },
        { Authorization: 'Bearer ' + grants[0].bearerToken },
        { Cookie: 'x=y' },
        { 'X-Realtor-Preview-Customer': 'admin' },
      ]) {
        const r = await fetch(p.origin + '/dev/mobile-customer/session', {
          method: 'POST',
          headers: { 'X-Realtor-Preview-Customer': 'a', ...headers },
        });
        assert.equal(r.status, 404);
      }
      assert.equal(
        (
          await fetch(p.origin + '/dev/mobile-customer/session?tenant=other', {
            method: 'POST',
            headers: { 'X-Realtor-Preview-Customer': 'a' },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(p.origin + '/dev/mobile-customer/session', {
            method: 'POST',
            headers: { 'X-Realtor-Preview-Customer': 'a' },
            body: 'x',
          })
        ).status,
        404,
      );
      assert.equal((await fetch(p.origin + '/v2/customer/favourites?limit=20')).status, 401);
    } finally {
      await p.close();
    }
  }
});
test('guest catalogue remains without customer routes and invalid combinations refuse before startup', async () => {
  await assert.rejects(() => startStaffPreview({ port: 0, customerPilotMode: mode }));
  await assert.rejects(() => startStaffPreview({ ...config, customerPilotMode: 'unknown' }));
  const p = await startStaffPreview(config);
  try {
    assert.equal(
      (
        await fetch(p.origin + '/dev/mobile-customer/session', {
          method: 'POST',
          headers: { 'X-Realtor-Preview-Customer': 'a' },
        })
      ).status,
      404,
    );
    assert.equal((await fetch(p.origin + '/v2/customer/account')).status, 404);
  } finally {
    await p.close();
  }
});
