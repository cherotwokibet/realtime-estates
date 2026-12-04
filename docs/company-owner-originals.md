# Durable encrypted company owner originals

4 December 2026. Synthetic, default-off candidate for task 10-2. Billing remains disabled; no provider resources, real invitations or live cutover are activated.

`company-owner-originals.sql` is explicitly owner-installed after `company-onboarding.sql`; invitation operations additionally require `company-owner-invitations.sql`. It is not a normal migration or startup side effect. A dedicated restricted provisioning login can reserve/read one ciphertext original through fixed functions. Raw table access is revoked from API and provisioning roles. Updates/deletes are refused, including owner DML; administrative owners can still change schema and are trusted.

`createCompanyOwnerOriginals` uses an externally supplied 32-byte key, AES-256-GCM, fresh 12-byte nonces and authenticated tenant, entry UUID, operation kind, canonical request hash and key ID. Registration secrets/challenges and reissue secrets are encrypted before dispatch. Concurrent reservations return the committed winner. Changed scope, changed request, wrong key and modified ciphertext fail closed. Keys and plaintext originals are not sent to SQL. The key hash is an identifier, not a recovery key.

`createDurableCompanyOnboarding` composes the journal with registration, empty filesystem namespace preparation, DNS verification and explicit invitation reissue/revocation. Only non-secret business receipts leave this wrapper. A lost journal/business acknowledgement can be retried with the same command and key; it recovers the same original and original database expiry. Closing the wrapper blocks new work and withholds a held response, but does not cancel already committed SQL or retract previously returned secret handles.

The owner must retain the external encryption key separately from the database. No managed key store, key rotation, invitation delivery, owner CLI, scheduled deletion or retention policy is implemented by this candidate. Append-only ciphertext persists until an explicit owner maintenance design is approved. JavaScript strings cannot provide forensic memory erasure guarantees; buffers are cleared where possible. Key loss does not silently create a replacement secret. An explicit separately authorized recovery/reissue is necessary. This is not a complete production onboarding service.

## Observed local verification

API compilation passed. Ten focused reports passed in `evidence/onboarding514-final-local.txt`: four new journal/orchestration reports plus six existing invitation/controller/domain regressions. They exercise lost committed reservation/registration/reissue replies, recreated controllers, original expiry, owned filesystem and injected TXT, concurrent selection, wrong key, crossed scope, changed facts, ciphertext tampering, raw mutation refusal, no plaintext in SQL and closure behavior. A fresh Node process recovers from ciphertext supplied by the actual local PGlite fixture through a read-only test adapter; this is not yet evidence of a network PostgreSQL child connection.

All seven CI47390085343 jobs passed for source01b00b39aa4c451086868303e8c14ec8d058d0a3. The actual PostgreSQL suite passed 64 reports, including three new cases: durable orchestration, a fresh Node process recovering through its own restricted connection, and concurrent immutable reservations. Existing Linux browser cohorts also passed. Proof: evidence/2026-12-04-onboarding514.json. This does not turn injected DNS/provider responses into real enrollment evidence.

## Next work

Run the exact-source seven-job CI and preserve its terminal evidence. Add the maintained owner automation entry and explicit output/delivery boundary, then generic admin/native configuration, verified Firebase UID bootstrap and namespace/media/runtime wiring. Full task 10-2 and all 14 launch gates remain open; accepted checklist stays 58/97 (60%). No real provider enrollment, real DNS, cloud namespace, native device, UAT, elapsed 24-hour aging or cutover check is claimed.
