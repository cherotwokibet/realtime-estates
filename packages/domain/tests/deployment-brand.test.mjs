import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDeploymentBrandCore } from '../dist/index.js';
import { deploymentManifest } from './deployment-brand-fixture.mjs';
test('shared deployment presentation validates the company and explicit features without interpreting public-only content as staff authority', () => {
  const input = deploymentManifest(),
    core = validateDeploymentBrandCore(input, input.slug);
  assert.equal(core.brand.tenantId, input.brand.tenantId);
  assert.equal(core.brand.companyName, 'Third Synthetic Company');
  assert.ok(Object.isFrozen(core));
  assert.ok(Object.isFrozen(core.features));
  assert.deepEqual(
    validateDeploymentBrandCore({ ...input, companyContent: { ignoredByStaff: true } }, input.slug),
    core,
  );
  assert.deepEqual(Object.keys(core).sort(), ['brand', 'features']);
});
test('shared deployment presentation rejects crossed brands, implicit features, authority extras and accessor fields', () => {
  const input = deploymentManifest();
  for (const value of [
    { ...input, tenantId: input.brand.tenantId },
    { ...input, role: 'admin' },
    { ...input, slug: 'other-company' },
    { ...input, brand: { ...input.brand, slug: 'other-company' } },
    { ...input, features: { advisorProfiles: true } },
    { ...input, features: { advisorProfiles: 'true', contactActions: true } },
    Object.defineProperty({ ...input }, 'brand', {
      get() {
        throw Error('Getter must not execute');
      },
      enumerable: true,
    }),
  ])
    assert.throws(() => validateDeploymentBrandCore(value, input.slug));
  assert.throws(() => validateDeploymentBrandCore(input, 'Third-company'));
});
