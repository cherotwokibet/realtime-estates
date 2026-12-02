import { readFile } from 'node:fs/promises';
import { fixture, asActor } from '../../../database/tests/public-media-fixtures.mjs';
import { validateCompanyOnboarding } from '@realtor/domain';
export const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export function onboarding(n = 1) {
  const tenantId = id(511000 + n),
    slug = 'synthetic-company-' + n;
  return validateCompanyOnboarding({
    policy: 'company-onboarding-v1',
    operationId: id(512000 + n),
    tenantId,
    hostname: slug + '.example.invalid',
    ownerEmail: 'owner' + n + '@example.invalid',
    quotas: { maxListings: 1, maxStaff: 2, maxMediaRegistrations: 1 },
    brand: {
      tenantId,
      slug,
      companyName: 'Synthetic company ' + n,
      colors: {
        primary: '#102030',
        secondary: '#304050',
        accent: '#506070',
        background: '#ffffff',
      },
      logo: { url: '/synthetic.svg', alt: 'Synthetic brand' },
      contact: { email: 'contact@example.invalid', phone: '0700000000' },
      locale: 'en-KE',
      currency: 'KES',
      features: { viewings: false, customerAccounts: false },
    },
  });
}
export async function onboardingFixture() {
  const db = await fixture();
  await db.exec(
    await readFile(
      new URL('../../../database/proposals/company-onboarding.sql', import.meta.url),
      'utf8',
    ),
  );
  const asProvision = async (fn) => {
    await db.exec('BEGIN; SET LOCAL ROLE provisioner_runtime');
    try {
      const value = await fn(db);
      await db.exec('COMMIT');
      return value;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  };
  return {
    db,
    asProvision,
    asActor: (tenant, actor, fn) => asActor(db, tenant, actor, () => fn(db)),
  };
}
