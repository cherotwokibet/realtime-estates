## Final maintained workflow verification - 5 December2026 EAT

Source d1a168087d14ae249aebc81e1e98a5020d4937ac passed all seven CI47496854823 jobs/75 actual PostgreSQL reports and current Linux owner-browser/container checks. Task10-2 implementation accepted after the complete review in company-onboarding-workflow-review.md; final proof evidence/2026-12-05-onboarding527.json. All14 launch gates remain open, no real provider/domain/managed/device/UAT/cutover pass, billing disabled. The pending statements below are the dated pre-CI record; the operator contract remains unchanged.

# Owned company onboarding and recovery runbook

5 December2026. Synthetic local rehearsal only. The maintained DNS rehearsal action527 is under verification and the backend launcher526 full CI is pending. Do not treat these instructions as a production launch authorization. Billing stays disabled; preserve vendor/live resources and the KES10,000 service baseline.

The same source serves configurable web, admin and native clients. Company branding/configuration never grants membership. Real Google/DNS, Cloud Run/SQL/storage/IAM, physical native devices, UAT and cutover require their separate evidence. No mail is sent by this runbook.

## One-time owned setup

Use an existing disposable local PostgreSQL database named realtor_synthetic_owner (or the dedicated CI database). A migration owner installs the foundation migrations and separately reviewed proposals: company-onboarding; browser-identity-state then firebase-actor-bindings; company-owner-invitations; company-owner-firebase-bootstrap; company-owner-originals; firebase-api-binding-lookup; company-owner-runtime-binding. The proposals are not silently installed at startup. Review their comments for exact grant/owner prerequisites; normal runtime logins never own schemas/tables. The isolated CI installer is a tested reference, not a command for an existing live database.

Keep three separate logins for provisioning, API and auth state. Provisioning only receives provisioner_runtime; API only receives api_runtime; auth state receives only the reviewed identity state/binding access. The maintained launchers inspect actual privileges and refuse administrative, inherited, cross-profile or raw-table authority.

Create a platform-owned namespace root once through the maintained createCompanyNamespaceRoot helper, under a new owned directory, and retain its returned rootDirectory/rootId. This is setup of the platform's storage boundary, not creation or adoption of a tenant's existing data. Each company namespace is created later by the command. Never erase or adopt a partially initialized/foreign folder.

Retain three independent secrets outside source/history/browser/export/logs: owner journal encryption key, browser state encryption key and private frontend/backend transport capability. Keep the database passwords separate. Secrets enter the two maintained commands via private stdin only. Reusing the same exact originals and keys is required for recovery; there is no automatic key replacement or invitation renewal.

## Register through the maintained command

Build the shared packages/API. Run node scripts/company-owner-command.mjs with one synthetic-company-owner-entry-v1 private stdin envelope. The exact envelope is documented in company-owner-command.md and company-owner-runtime-commands.md. Pin the namespace directory/root UUID, local restricted provisioning URL, retained journal key and canonical https://securetoken.google.com/<projectId> issuer. Use one original company-onboarding-v1 request with new operation/company UUIDs, .invalid hostname/recipient, shared validated brand and explicit listing/staff/media capacities. Each invocation is one explicit action; decision is null except for invitation changes.

1. register atomically creates the disabled empty company, unique hostname reservation, original24-hour invitation and SQL capacities. Retrying the exact original/key recovers it; it does not renew expiry. Keep the nonsecret challenge/operation receipt for the next step. Raw invitation secrets are not printed.
2. prepare-namespace creates and pins the owned empty company namespace. Retrying preserves the original and refuses foreign content/root changes.
3. For this owned rehearsal only, use verify-hostname-owned-rehearsal and dnsEvidence with policy owned-synthetic-txt-rehearsal-v1, queryName _realtor-platform.<original hostname>, and exactly one TXT record: realtor-platform-verification=<tenantId>:<operationId>:<original challenge>. This is an owner-supplied fixture, not a public DNS observation. The result explicitly returns realDnsOwnershipVerified=false. Ordinary verify-hostname continues to use the bounded public resolver; .invalid domains cannot provide real ownership proof. No DNS change or provider request is made by the labelled rehearsal.
4. read and read-invitation recover current nonsecret state. If an invitation expires or is revoked, only an explicit change-invitation decision with expected current head may reissue it. Pin that same reissue decision in the recipient backend. Never silently choose another head, extend expiry or create a fresh owner identity on retry.

## Run the maintained owner page/backend

Run node scripts/owner-browser-backend.mjs with APP_ENV=synthetic and its private stdin envelope described in owner-browser-backend.md. Use the same original request/journal key, fixed Firebase project and null or exact reissue decision. Supply the retained browser key/private hop capability, distinct canonical loopback application/backend origins and all three restricted database URLs for the same local database/port. The launcher checks the original and privileges before listening; it does not activate an owner merely by starting.

Run the already compiled admin separately with its matching company manifest/public Firebase SDK settings and explicit owner preview settings from owner-application-surface.md. The private hop token stays in server-only configuration. The public invitation page is /owner-setup/<invitationId>; activation POST is a separate /owner-invitation/<invitationId>. Owned previews use loopback origins and explicit synthetic configuration; the HTTPS runtime plan produced later is a separate deployment review artifact and is not automatically applied to this preview.

The recipient deliberately signs in with the verified invited identity. Activation verifies the fixed Google project, signed unexpired/recent/email-verified recipient, current original/head, namespace/domain readiness and SQL binding. It creates at most one admin membership. Only after the exact public activation receipt does the normal login state/token exchange issue an HttpOnly encrypted SQL session. The maintained client keeps Firebase persistence in memory and disposes it. Existing cookies cannot silently accept an invitation. Owned browser tests inject SDK policy in code; the launcher exposes no signature/verifier override, and no real provider success is claimed by these rehearsals.

## Prepare the activated runtime and retained media

After owner activation, runtime-plan on the same private command additionally takes exact runtime settings: projectId, privacyNoticeVersion, distinct HTTPS .invalid apiOrigin/adminOrigin and public feature flags. It reads the actual SQL original and active Firebase/admin binding before and after assembly. A configured or browser-supplied project alone is insufficient. The generated public brand, web/admin cookies, private API and native gateway bindings agree on the company/project. Review the result; it does not deploy resources or set environment variables.

prepare-media uses the same activated receipt and pinned root. It creates or recovers one retained durable store and returns only company/operation/root/store IDs. It refuses incomplete initialization or redirected/foreign data, leaving it intact for investigation. This is a local owned adapter; no Cloud Storage bucket is created. Worker SQL authorization, image validation and quotas remain necessary for actual media work.

## Recover and stop

| Situation                          | Required behavior                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Lost registration/reissue reply    | Retry exact original request, operation/decision and retained key; recover original, no renewal           |
| Wrong/lost key or changed original | Stop and investigate; no automatic replacement/adoption                                                   |
| Lost activation reply              | Deliberate recipient reauthentication; recover one original membership                                    |
| Lost cookie acknowledgement        | Recover session GET through the existing client; no silent invitation acceptance                          |
| Backend restart                    | Reuse exact keys, project/origins and pinned invitation; encrypted SQL originals/state remain             |
| Expired/revoked invitation         | Read current head and create explicit reviewed reissue; do not bypass it                                  |
| Removed identity/admin binding     | Refuse runtime/media planning and current API authorization; do not reactivate on restart                 |
| Incomplete media setup             | Preserve existing bytes/markers for operator investigation                                                |
| Shutdown                           | SIGINT/SIGTERM closes backend admission, active connections and pools; old live service remains available |

The new positive PostgreSQL launcher test checks real isolated profiles and opaque login persistence across fresh processes without calling a provider or activating an owner. Separate owned signed SDK/PGlite/browser checks cover activation, cookie recovery and logout. Neither is proof of real Google enrollment, DNS ownership or managed hosting. Full task10-2 implementation acceptance awaits exact-source CI and the final workflow review. All14 launch gates remain open.
