# Two-company authorization acceptance: task05-6

Status: tasks05-6 and10-6 accepted after all seven CI46310749989 jobs passed at source082d1a56892a1012c5ddf7121afcce4202bc81c2. The four new named scenarios passed on actual PostgreSQL17.12; the complete network test process reported34 passed/0 failed/0 skipped including nested existing tests. Local PGlite HTTP checks are separate overlapping evidence.

The unchanged deliverable is: “Test regular-user writes, cross-owner edits, cross-company access, exports and privilege escalation with two synthetic tenants.” This is an implementation security test item. It does not accept the authentication provider lifecycle (05-1), private browser/session cleanup (05-7), stage05 exit gate, integrated security/UAT stage12, or launch.

## Executable evidence

The maintained [PostgreSQL runner](../database/integration-tests/postgres-runtime.test.mjs) now invokes [tenant-security-matrix-checks.mjs](../database/integration-tests/tenant-security-matrix-checks.mjs) after installing the full default schema and creating its restricted runtime login. The runner refuses anything except its explicitly owned disposable GitHub CI PostgreSQL17 database. It does not connect to Firebase, production, a vendor database or real customer records.

Both synthetic companies contain an administrator, assigned agent, peer agent, customer and revoked agent; guest requests have no token. Each company has an independently created private listing with a distinct private-address canary. The real RS256/JWKS verifier signs deliberately false admin/company/actor claims. The API must use the verified subject and current SQL membership under the configured company, regardless of those claims or posted authority headers.

| Original criterion | Current-source verification |
| --- | --- |
| Regular-user writes | Guest/customer/revoked writes to staff drafts refuse. Authorized owners save successfully. Existing maintained customer-favourites tests separately prove permitted customer writes and account/company isolation; ordinary customer functionality is not disabled to satisfy staff denials. |
| Cross-owner edits | Same-company peer cannot read or edit the private draft. Reassignment immediately removes the former assignee and permits the new assignee. Revoking that new membership immediately denies both read and write. |
| Cross-company access | Each company independently refuses the other company’s signed administrator. Selecting a foreign listing under the other configured origin returns no private facts. No synthetic private row, audit or version changes after the complete negative matrix. |
| Exports | Actual PostgreSQL wire-protocol COPY TO STDOUT joins listings and private revisions. Assigned agents/admins receive their company’s canary only; peer/customer/revoked/foreign identities receive empty output. This tests export authorization at the data boundary; it does not claim a CSV download product or a hosted export/storage service was launched. |
| Privilege escalation | Restricted login cannot directly update memberships/listings, delete audit history, grant itself the owner role, or SET ROLE to owner/migration/media/PostgreSQL/server-file roles. All attempts run transactionally; every private table remains byte-equivalent by canonical row digest afterwards. Signed fabricated role/company/actor claims and authority headers cannot elevate a customer. |

The new matrix consists of four named scenarios, with24 denied signed HTTP requests,12 real COPY exports and22 direct-write/role-escalation attempts inside those scenarios. These are assertions within scenarios, not additional independent test-suite totals. Two positive company journeys cover save/reassignment/revocation. Full CI suite totals overlap; never add them to the completion percentage.

## Supporting maintained coverage

- `database/tests/authorization-review.test.mjs` inventories every installed default private table for owner, forced RLS and policy presence, privileged roles, direct grants, public routine execution, definer ownership/fixed search path and schema creation grants.
- `database/tests/customer-favourites-candidate.test.mjs` and `apps/api/dev/customer-favourites-http.test.mjs` cover allowed customer writes, other-customer/company denial, revoked membership and original receipt ownership.
- `database/tests/enquiry-operations.test.mjs` covers current role/assignment/company/original requester independently on writes and recovery; immutable history and no-op/read/replay nonmutation remain enforced.
- `apps/api/tests/media-preview.test.mjs`, `public-media-preview.test.mjs`, `review-media-preview.test.mjs` and `media-finalize.test.mjs` cover private/reviewer/public byte authority, foreign/customer/revoked identities, changed current SQL facts and post-IO denial. These synthetic adapters do not establish managed bucket IAM or deployed CDN security.
- Existing actual PostgreSQL tests exercise concurrent original/replay/conflict, terminal resolution, current membership, verified identity binding, TLS startup and detached runtime checks. Their results must be read from the same CI source before being credited.

## Limits and next acceptance work

Only independently written code and synthetic records were used. The separate schema-owner connection seeds fixtures and reads integrity snapshots; application actions and COPY exports use the restricted login and server-bound transaction context. This does not prove resistance after the trusted server itself or its credential is compromised.

Managed Firebase sessions/reset/deletion, Google runtime and bucket IAM, production ingress/abuse/load, native devices, browser logout/closed-tab recovery, penetration testing, operator UAT, independent restore and cutover remain separate unpassed gates. Billing stays disabled. Original vendor resources and the old live service remain untouched.

## Cross-company regression: task10-6

The separate unchanged task10-6 is: “Run cross-company regression tests across API, media, cache, search, jobs and exports.” Its current-source execution passed with the full CI result. The following maintained regression cases are all part of the canonical CI commands; this is not a substitute list of proposed tests.

| Surface | Executed source to inspect in current CI |
| --- | --- |
| API | New signed two-origin matrix; customer SDK/HTTP company-bound writes and original recovery; enquiry current-company and assignment checks. |
| Media | Private/reviewer/public preview tests reject crossed company/storage provenance before IO and suppress bytes after changed authority. `packages/media/tests/floor-plan-output.test.mjs` rejects wrong gallery scope and disabled company before output reads. |
| Cache | `apps/mobile/tests/reference-search-storage.test.mjs`: nonempty saved filters survive remount, other company/API origins have no entry, clearing one company preserves the other company’s saved filters; mismatched stored identities are discarded. `reference-read-session.test.mjs`: company/query changes do not reuse a prior response on offline failure. This is maintained in-session/public-filter caching; private browser logout cleanup remains05-7. |
| Search | `apps/api/tests/service.test.mjs`: two positively populated companies return only their own listing IDs/counts under matching filters, including the second company’s unique published listing. Private address search does not reveal private fields. |
| Jobs | `packages/media/tests/expired-cleanup-sql.test.mjs`: restricted maintenance expiry admission binds exact company and immutable original; bounded candidate pages stay company-specific. Customer deletion/push SQL tests suppress foreign registrations and recheck current eligibility after scheduling; no push is sent to a real provider. |
| Exports | New real PostgreSQL COPY-to-wire matrix exercises both companies with admin, assigned, peer, customer, revoked and foreign identities and distinct private-address canaries. |

Accepting this regression execution item does not accept managed storage/CDN/job infrastructure, production cache behavior, browser/device coverage, provider notifications or any stage10/12/14 exit gate. Those are separately named incomplete deliverables. Regression commands run by CI must all pass at the recorded source before task10-6 changes status.
