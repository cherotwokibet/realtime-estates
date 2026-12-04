export const deploymentManifest = () => ({
  policy: 'realtor-tenant-manifest-v1',
  slug: 'third-synthetic-company',
  brand: {
    tenantId: '00000000-0000-4000-8000-000000051601',
    slug: 'third-synthetic-company',
    companyName: 'Third Synthetic Company',
    colors: { primary: '#16425b', secondary: '#246246', accent: '#9e6b12', background: '#ffffff' },
    logo: { url: '/synthetic-brand.svg', alt: 'Third synthetic company' },
    contact: { email: 'third@example.invalid', phone: '0700000000' },
    locale: 'en-KE',
    currency: 'KES',
    features: { viewings: false, customerAccounts: false },
  },
  features: { advisorProfiles: true, contactActions: true },
});
