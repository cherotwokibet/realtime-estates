## 5 December2026 continuation: current implementation map

Generic public web/admin/mobile configuration is verified at512/516/517. Durable encrypted originals, explicit invitation changes and the maintained owner command are verified at513/514/515. Non-UUID Firebase owner enrollment is verified at518, and identity-before-read-only recipient recovery at519. Their exact-source all-seven CI evidence is retained; managed provider/device/DNS evidence remains independent.

The owner-pinned recipient HTTP boundary520 is locally verified with seven reports and CI47437010323/source19cbbd1574ccbc8eb98bbc4565a095f8a520dcc6 is running. Pinned local media runtime521 has six local reports including real filesystem/fresh-process/cross-company checks; one actual PostgreSQL+media case is authored, NOT run (expected72). Local candidates do not automatically mount public routes, deploy Google resources or replace the old system.

Remaining full10-2 implementation review must connect controlled application sign-in/mount and deliberate recipient handoff, assemble the validated company/hostname/public configuration with server database/media bindings, and verify the maintained workflow as one recoverable path. The initial media binding deliberately refuses partial initialization pending operator investigation; cloud namespace/storage and lifecycle integration remain unresolved. A ready folder or separate component tests alone cannot accept10-2. Keep58/97 (60%), all14 launch gates open and billing disabled until evidence justifies each separate acceptance.

# Company onboarding implementation candidate

Checkpoint 511, 2 December 2026 EAT. Task 10-2 remains open. This is independently written synthetic-only, default-off, non-production code; no account enrollment, domain change, cloud resource or live cutover occurred. Billing stays disabled and the total recurring baseline stays KES 10,000 per realtor/month.

## Implemented boundary

`packages/domain/src/company-onboarding.ts` validates an exact original command: operation/company UUIDs, validated brand, canonical ASCII hostname, canonical invited email and explicit integer capacities. The controller retains the original challenge and invitation-secret handle through uncertain registration. PostgreSQL atomically registers a disabled empty company, reserves its hostname and saves the exact original, secret digest, immutable creation time and 24-hour invitation expiry. A changed original conflicts; retry never renews expiry. Raw invitation secrets are not stored in PostgreSQL or receipts.

`database/proposals/company-onboarding.sql` is a standalone candidate, absent normal migrations/startup. The dedicated NOINHERIT provisioning login can call only the owner-controlled provisioning schema. Company, operator and identity profiles refuse provisioning capabilities, including direct login grants and grants on the effective runtime role. Provisioning refuses raw company data and other runtime/schema capabilities. Transactions clear all company/operator identity contexts and reject a retained query after release.

The Node filesystem adapter creates a new owned namespace root and an empty UUID-scoped child with exact root/company/operation markers. Replacement adapters reopen that same original; another root, operation, unexpected data or a symlink/junction is refused. The database pins the root UUID before owner claim. Once ready, resuming the controller preserves existing data and refuses a changed configured root. This is an owned local filesystem implementation, not a provisioned cloud bucket or a guarantee against hostile root administrators, all filesystem races or power loss.

The controller reads current public DNS TXT for `_realtor-platform.<hostname>` and requires exactly one matching original challenge within five seconds. Tests inject TXT records; no real domain ownership has been verified. The SQL marker is a historical verification fact, not a perpetual DNS ownership lease.

The owner claim requires the existing verifier's branded, signed, unexpired invited-recipient principal, the fixed company/issuer and the original secret. SQL creates one admin membership, enables only the empty target and records one audit event after namespace and hostname confirmation. Same-actor recovery returns the original receipt without restoring a later removed role or disabled company. A copied principal, wrong recipient/issuer/company/secret or another claimant is refused. The owned tests sign RS256 tokens against a local JWKS server; this is not live Firebase verification.

Database triggers serialize admission against configured capacities: all retained listings, active agent/admin memberships and cumulative admitted media registrations. Customer memberships do not consume staff capacity. Media registration uses the existing normal API operation; rejected admission rolls back its operation and job together. Media capacity is neither a storage-byte quota nor a spending cap. Existing companies without an onboarding quota remain compatible. Company admins cannot alter the quota table.

## Verification and remaining work

Local evidence covers SQL original recovery/claim/quotas (three reports), actual owned filesystem replacement and redirection refusal (two), controller composition with signed recipient, lost reply, injected DNS and root mismatch (one), strict domain contract (one), and separate provisioning profile/transaction boundaries (two). Existing platform database regression adds five reports. Initial NOINHERIT profile and fixture-reset failures remain recorded with their corrections; no authorization was weakened. See `docs/evidence/onboarding511-*-local.txt` for exact observed results.

Three actual restricted PostgreSQL cases are authored in `database/integration-tests/company-onboarding-checks.mjs`: separate profile refusal, the same controlled workflow with real restricted connections, and concurrent listing/staff/media admission. They run only inside the existing owned disposable CI runner. Their execution and final CI status must be recorded separately; authored coverage is not a pass.

Full task 10-2 still requires:

- Finish generic admin/native company bindings and configure the actual company runtimes. Public web binding is verified at checkpoint 512. Browser input must not choose company authority.
- A maintained owner-controlled automation entry and recovery journal, including explicit invitation revocation/reissue if the original secret is lost or expires. The initial invitation currently cannot be silently replaced or renewed.
- The real Firebase UID-to-actor enrollment/bootstrap bridge; the candidate currently composes the existing UUID recipient verifier.
- Wiring the pinned namespace into the maintained media/data runtime and configured deployment/domain mapping. A reserved hostname and empty folder alone do not complete that workflow.
- Meaningful integration/recovery verification of those components and a full written implementation review before checklist acceptance.

Independent managed hosting/IAM, real provider/enrollment/DNS, native-device, UAT and approved cutover gates remain open. Overall accepted implementation remains 58/97 (60%), with all 14 launch gates open. Preserve vendor/live resources and use synthetic data until rights/account control evidence changes.

Initial CI 46786713600 stopped at an existing browser lifecycle EADDRINUSE before the new PostgreSQL cases. The harness now reserves its child port while owned HTTP fixtures start; a real-socket regression passed locally. The corrected source requires a fresh full CI run; no browser or network pass is inferred from the socket regression.

Corrected exact source `12dfe97576879895a505936697affa8f6ade25d0` passed all seven CI `46787257947` jobs. All three new actual restricted PostgreSQL cases passed; the suite reports 59 tests including 56 existing. Existing Linux browser cohorts and the real-socket reservation regression passed. Fifteen distinct local reports passed. See `evidence/2026-12-02-onboarding511.json` and `evidence/ci511-runtime.txt`; initial failed/cancelled-run evidence remains retained. Full task 10-2 and all independent release gates remain open.

## Generic public web configuration candidate 512

The maintained web now resolves a canonical configured slug from trusted deployment settings. A company outside the two demo names requires its matching validated `TENANT_MANIFEST_JSON`. Connected catalogue, public brand/content, approved-company UUID binding, synthetic intake/report configuration and property-app associations use this selection. Demo data remains limited to the two demo companies; malformed manifests fail closed. Request headers/form/query values never supply deployment authority. This is configuration, not a hostname router, protected tenant grant or provider deployment.

All 141 local web reports passed, including three new third-company cases. A compiled Next build and owned HTTP home/company/contact checks passed with six anonymous local fixture requests. The check is added to Linux CI; its exact-source result is pending. Initial wrong loader-method fixture failure is retained. Generic admin/native configuration and the other full 10-2 dependencies listed above remain necessary.

Exact public web source `d555e3c7c733f55410d1ba5e557593de0d33f048` passed all seven CI `46797904280` jobs. All 141 local web reports, compiled Next build, the same three-route owned HTTP check on Windows and Linux (six anonymous fixture requests), existing Linux browser cohorts and all 59 PostgreSQL reports passed. See `evidence/2026-12-02-onboarding512.json`. Generic admin/native bindings, maintained owner automation/durable originals, explicit invitation changes, Firebase UID bootstrap and namespace/media wiring remain necessary; full 10-2/all launch gates stay open.
