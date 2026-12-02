import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCompanyOnboarding, companyHostname } from '../dist/index.js';
const onboarding = () => {
  const tenantId = '00000000-0000-4000-8000-000000511001';
  return {
    policy: 'company-onboarding-v1',
    operationId: '00000000-0000-4000-8000-000000512001',
    tenantId,
    hostname: 'synthetic-company.example.invalid',
    ownerEmail: 'owner@example.invalid',
    quotas: { maxListings: 1, maxStaff: 2, maxMediaRegistrations: 1 },
    brand: {
      tenantId,
      slug: 'synthetic-company',
      companyName: 'Synthetic company',
      colors: {
        primary: '#102030',
        secondary: '#304050',
        accent: '#506070',
        background: '#ffffff',
      },
      logo: { url: '/synthetic.svg', alt: 'Synthetic' },
      contact: { email: 'contact@example.invalid', phone: '0700000000' },
      locale: 'en-KE',
      currency: 'KES',
      features: { viewings: false, customerAccounts: false },
    },
  };
};
test('onboarding command binds a new canonical company, public brand, owner email, hostname and finite capacities', () => {
  const input = onboarding(),
    value = validateCompanyOnboarding(input);
  assert.ok(Object.isFrozen(value));
  assert.ok(Object.isFrozen(value.brand));
  assert.ok(Object.isFrozen(value.quotas));
  for (const changed of [
    { tenantId: '../foreign' },
    { operationId: value.tenantId },
    { role: 'admin' },
    { ownerEmail: 'Owner@example.invalid' },
    { quotas: { ...value.quotas, maxStaff: 0 } },
    { brand: { ...value.brand, tenantId: 'foreign' } },
    { hostname: 'Example.invalid' },
  ])
    assert.throws(() => validateCompanyOnboarding({ ...input, ...changed }));
  for (const hostname of [
    'https://company.invalid',
    'company.invalid:443',
    '*.company.invalid',
    'company.invalid.',
    '127.0.0.1',
    'company..invalid',
    'a'.repeat(64) + '.invalid',
  ])
    assert.throws(() => companyHostname(hostname));
});
