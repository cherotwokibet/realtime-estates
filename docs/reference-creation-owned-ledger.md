# Owned creation ledger rehearsal

Checkpoint 540, 12 December 2026 EAT. Synthetic test infrastructure only; billing remains disabled.

The isolated `reference: 'creation'` profile in `apps/api/dev/recovery-ledger-preview.mjs` initializes a genuinely absent listing target. It applies the explicit compatibility candidate and seeds immutable reference catalogues 1 and 2. It creates no predecessor, media, listing or creation receipt. A fixture-only profile marker prevents another recovery profile from adopting this ledger.

The signed loopback API enables the existing draft, moderation and creation modes. Successor mode remains off. A deliberately malformed first successful creation reply simulates a lost acknowledgement after the atomic creation commits. The fixture advances catalogue 2 to 3 before that reply. Subsequent recovery reads use the historical catalogue and exact composite creation receipt. The current-access GET supports the absent target before commitment and enforces current membership and assignment afterward.

Creation inspection hashes creation requests/results, composite creation receipts, draft receipts, revision attributes, catalogue history and public pointers. It reports current assignment and listing version separately, because guarded reassignment legitimately changes those fields. It never substitutes successor receipts for creation evidence.

Resume verifies the profile marker, required creation/read/access functions, exact catalogue payloads/history, bounded matching record counts and the intended listing target. It refuses missing, ordinary, cross-profile and partial ledgers. Resume performs no migrations, reseeding, catalogue repair or function reinstall. All initialization and cleanup remain confined to a checked, explicitly marked temporary directory, with production refusal inherited from the owned-ledger guard.

`apps/api/dev/reference-creation-ledger-restart.test.mjs` exercises replacement child processes and fresh signing keys for admin and agent authors. It checks lost replies, current SQL membership denial, agent reassignment denial, restoration and historical receipt reads without an extra creation POST. It also checks fail-closed resume after removal of the required access function. Test results and any failed attempts are recorded in `docs/evidence/recovery540-*`.

This checkpoint does not establish encrypted-file transfer, stable custody, fresh Next/browser creation recovery, crash recovery, managed PostgreSQL, provider identity, native storage or complete task 05-7 acceptance. Those remain separate verification milestones. The next browser milestone must add a distinct launcher/IPC mode and run admin/agent, new/legacy profiles with actual tab closure and full process replacement, retaining all prior browser and SQL profiles within the unchanged CI deadline.
