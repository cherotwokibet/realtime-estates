## Final maintained workflow verification - 5 December2026 EAT

Source d1a168087d14ae249aebc81e1e98a5020d4937ac passed all seven CI47496854823 jobs/75 actual PostgreSQL reports and current Linux owner-browser/container checks. Task10-2 implementation accepted after the complete review in company-onboarding-workflow-review.md; final proof evidence/2026-12-05-onboarding527.json. All14 launch gates remain open, no real provider/domain/managed/device/UAT/cutover pass, billing disabled. The pending statements below are the dated pre-CI record; the operator contract remains unchanged.

# Maintained owned owner-sign-in backend

5 December2026, checkpoint526. Local synthetic implementation; full CI is pending. No managed deployment, real Google verification, mail delivery or billing action occurs. Keep the old live system available.

The maintained backend composes the fixed owner recipient activation and normal Firebase-to-SQL browser cookie bridge. It requires an exact private hop capability, pinned application/backend origins, fixed original request/project and a separate identity store. Client authority, forwarding headers, wrong Host, unknown routes/methods, compressed/oversized/duplicate JSON and direct bearer authentication on cookie routes are refused before dispatch. Activation never consumes browser cookies. Every response after close/abort/production or managed-service switching fails closed. The browser harness now calls this implementation rather than maintaining its own private backend composition.

Build the shared packages/API, then run node scripts/owner-browser-backend.mjs with one JSON object over private stdin and APP_ENV=synthetic. No arguments, production mode, K_SERVICE, Firebase emulator or verifier override is accepted. The input is bounded128KiB/10seconds and accepts exactly:

- policy: synthetic-owner-browser-backend-entry-v1
- applicationOrigin and backendOrigin: distinct canonical HTTP127.0.0.1 origins with explicit ports
- transportToken, encryptionKeyHex and browserEncryptionKeyHex: three distinct retained64-hex secrets
- projectId: canonical fixed Firebase project
- request: the exact validated .invalid company/owner original
- invitationDecision: null for original registration, or the exact pinned reissue decision for this operation
- provisioningDatabaseUrl, apiDatabaseUrl and identityDatabaseUrl: explicit local127.0.0.1 PostgreSQL URLs for the same owned synthetic database/port, three distinct logins, no URL options

The process checks the current original request and all three dedicated privilege profiles before listening. The provisioning login may only use the existing provisioning schema, the API login may only assume api_runtime, and the identity login may access the approved auth state/binding tables without membership enrollment or provisioning rights. Every identity query rechecks privileges. The launcher installs no proposals, creates no database/roles or namespace, and grants no authority. Preinstall the separately reviewed onboarding, invitation journal, Firebase bootstrap, browser state and API binding lookup proposals with the migration owner. Keep credentials and keys outside shell arguments/history, source files, browser exports and logs.

After startup it prints only a ready receipt with backend origin, company, invitation and project IDs. Configure the existing admin preview using the same applicationOrigin/backendOrigin, public project/company/invitation binding and separately supplied OWNER_INVITATION_PREVIEW_TOKEN; do not print or embed the transport token in a public manifest. TENANT_MANIFEST_JSON must match the company, and FIREBASE_WEB_CONFIG contains only public SDK settings. The maintained page is /owner-setup/<invitationId>; its activation endpoint is separately /owner-invitation/<invitationId>. Compiled Next runs separately; this launcher deliberately retains its own nonproduction boundary.

Restart with the same exact request, keys, project/origins and invitation decision. Do not regenerate originals or automatically renew invitation expiry. The encrypted journal and cookie/login state remain in SQL. Production Firebase Admin verification uses existing attached/local application-default credentials; the launcher accepts no test-signature bypass. Owned tests inject SDK policy in code only. A failed startup prints one generic message and closes its pools. SIGINT/SIGTERM close admission, active connections and pools. Changing authority or signing configuration is an explicit reviewed operation, never a recovery fallback.

Local API compilation/two focused tests passed: owned signed identity activation, SQL cookie exchange/replacement recovery with one membership, logout, private-hop/Host/forwarding refusal and actual negative launcher subprocesses. Five compiled Next/Windows Chromium/HTTP/PGlite checks passed using this maintained backend. A new actual PostgreSQL subprocess startup/restart case is authored but not yet run: it exercises all three logins and preserves an opaque SQL login original without calling a real provider or activating an owner. Real provider signature/enrollment, managed IAM/SQL/storage, real DNS, native device, UAT and cutover remain independently unverified.

Next: inspect exact-source all-seven CI and75 expected PostgreSQL reports including positive launcher startup/restart; then complete the full task10-2 implementation review. No checklist or release-gate acceptance is implied by this document. Billing disabled,58/97 (60%), all14 launch gates open; KES10,000 monthly baseline unchanged.
