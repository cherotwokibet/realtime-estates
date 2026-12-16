# Creation recovery through encrypted files and fresh browser processes

Checkpoint 541, 16 December 2026 EAT. Independently written synthetic rehearsal only; billing stays disabled.

The distinct `owned-reference-creation-rehearsal-v1` launcher uses the owned creation ledger from checkpoint 540. It starts with no listing or predecessor, seeds catalogue versions 1 and 2 and enables the required creation/reference modes on the signed loopback API and compiled Next application. Successor mode remains separate. The existing production, temporary-directory ownership, port, custody and non-reseeding resume guards still apply.

`scripts/verify-reference-creation-recovery-browser.mjs` runs explicit `admin` or `agent` and `new` or `legacy` profiles. It uses an actual browser and Next BFF with no request interception. A target-only record is seeded through the existing creation entry helper; it does not create any SQL listing. New facts stay in memory through review. An explicit send commits the sole creation, then the fixture deliberately loses its successful reply and advances the current catalogue to 3.

Legacy profiles explicitly simulate the previous plaintext client while catalogue 2 is current. Migration verifies the complete historical original under current catalogue 3 before removing the known plaintext original. It sends no extra business request. These are deliberate compatibility fixtures, not evidence that the current client writes plaintext.

Each profile saves the exact encrypted file, closes the actual tab and replaces the launcher, Next, signed API/JWKS and file-backed embedded SQL processes. It checks fresh PIDs and signing fingerprints, stable protected custody, exact ciphertext import and immutable creation history. Current SQL membership loss denies private rendering; agent profiles also exercise guarded reassignment and restoration across fresh processes. The exact historical composite receipt releases only matching ciphertext, with no second creation POST, before a fresh current draft handoff.

Windows runs use current-user DPAPI. Linux CI uses the explicitly labelled disposable wrapping fixture. Existing controlled browser, successor, ordinary allocation, settings and PostgreSQL checks remain required. The CI job deadline stays at 20 minutes; actual runtime must be collected after the run succeeds. Raw results and any failed attempts are retained under `docs/evidence/recovery541-*` and `ci541-*`.

For an explicit local synthetic session after building the admin application:

```powershell
node scripts/settings-recovery-preview.mjs --mode owned-reference-creation-rehearsal-v1 --reference-author admin --initialize new-disposable-v1 --port 49001
```

The CLI's interactive `restart` keeps the launcher alive while replacing its services. The automated four-profile test separately verifies replacement of the entire launcher process and actual tab closure. Keep the owned root and protected custody file together for resume; a missing or partial ledger must be refused rather than initialized again.

This rehearsal does not establish crash recovery, managed PostgreSQL restart, provider identity, native mobile storage, instantaneous revocation of all mounted views or complete task 05-7 acceptance. Remaining draft/moderation consumers and unsent-fact navigation remain separate work. All launch gates require their own evidence.
