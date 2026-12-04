# Verified recipient entry with encrypted original recovery

5 December 2026. Default-off synthetic owner-controlled candidate. No HTTP/BFF mount, user interface, external message or live Firebase enrollment is activated.

The owner pins one validated company request and either its initial invitation or an explicit reissue decision when constructing `createCompanyOwnerRecipientEntry`. Recipient input is only a fresh bearer; it cannot select a company, actor UUID, invitation decision or encryption key. The existing Firebase Admin policy boundary verifies the invited email, fixed project/auth tenant, current revocation and recent sign-in before the server reads any encrypted original.

The journal now has read-only `recoverRegistration` and `recoverInvitationChange` operations. They require an existing matching ciphertext original; absence is unavailable and never reserves a new secret/challenge. The entry recovers the pinned original with its externally held key, consumes its secret handle within the server closure and passes only the hash into the isolated enrollment/claim functions. Only a non-secret onboarding receipt leaves the entry. An explicit replacement uses its own retained decision; revoked/old invitations fail the current SQL checks.

The Firebase claim core preserves its raw-secret call form. A trusted server-owned deferred source can also supply that secret after identity verification; this is not a request DTO or a raw-principal constructor. Closing an entry clears its journal key buffer, stops new claims and is checked across awaited reads and both database profiles. If closure occurs while the company SQL write is held inside its transaction, the callback throws and rolls the write back. Closure cannot cancel already committed SQL or guarantee forensic erasure of JavaScript strings. External key custody, identity journal retention and deliberate delivery remain owner responsibilities.

## Observed local verification

API compilation and14 focused local reports passed: four new recipient-entry cases plus ten journal/bootstrap/controller regressions. Cases verify no SQL before refused identity, wrong-key refusal, read-only secret recovery, fresh entry replay, missing-original refusal without any reservation/enrollment, pinned reissue, no secret/key/token in output/SQL trace, closure during a held membership write, rollback and a fresh entry reusing the same partially enrolled actor. Evidence: onboarding519-recipient-local.txt and onboarding519-final-local.txt.

Exact source ea28f62b0f6674135c221253feb83f2290f6c89e passed all seven CI47434034446 jobs and70 actual PostgreSQL reports. The two new cases verified identity-before-journal recovery after a lost committed claim reply, and closure/rollback while another connection observes no committed membership. Owned signatures, injected Firebase SDK responses and injected TXT remain fixtures, not Google or real-domain verification.

## Next continuation

Bootstrap518 is privately published as version422; all1130 prior notes/manual fields survived,1132 notes exported. Publish verified519 with fresh browser exports. Continue the separately authored synthetic HTTP520 handler, deliberate recipient handoff and namespace/media/runtime wiring before full10-2 acceptance. Accepted58/97 (60%); all14 launch gates open. Billing disabled, synthetic-only, KES10,000 baseline and vendor/live preservation unchanged. No real provider enrollment, DNS, cloud namespace, elapsed24-hour aging, native device, UAT or cutover pass is claimed.
