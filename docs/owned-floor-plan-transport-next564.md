# Protected transport configuration next

Planning audit, 19 December 2026 EAT. No transport codec or child profile is
implemented or verified by this document.

Keep the existing explicit private-owner fixture mode and fresh preview defaults.
Use a separately selected protected-transport owner mode, sharing all maintained
SQL/HTTP/native assembly and close paths. It must never silently fall back to the
unprotected fixture profile when an original transport record is missing.

`scripts/floor-plan-resource-custody.mjs` already has private `sealOwned`/`loadOwned`
codec primitives: capture before await, scoped HKDF/AES-GCM, canonical bounded reads,
single-link/parent checks, exclusive `wx`, flush and authenticated readback. Add a
distinct transport policy/purpose and fixed filename rather than another encryption
implementation. A candidate exact payload is version, original database ID, original
resource digest and three distinct positive authority/API/web ports. Reauthenticate
the original SQL binding and resource capsule in codec checks. This is configuration
identity, never a serialized process launch or retirement permit.

Fresh enrollment must refuse an already-present transport record before SQL creation.
Resume must authenticate the original record before SQL/native admission and refuse
missing, altered, foreign-scope or different-database records without creating one.
An explicit nonzero requested port must match the sealed original. Define zero in
resume as adoption of that exact sealed original port, with collision refusal; it
must never choose another OS-assigned port. Initial zero may request a fresh free
port that is then enrolled. No history rotation or automatic repair is authorized.

Reserve all three selected ports before SQL/native work. Hand authority/API ports to
the maintained HTTP constructor without bypassing its own pre-core reservation guards;
failure during handoff must refuse and clean up only confirmed owned state. Seal and
authenticate the initial configuration before returning any owner facade. A failed or
uncertain seal/close must not trigger generic SQL release or reservation replacement.

Verify codec substitution, wrong scope/database, tampering, missing originals,
duplicate enrollment, accessor/mutation races and all three occupied original ports.
Then use real CurrentUser DPAPI and a genuine image in a new Windows owner process,
proving original transport adoption, exact image/receipt and no duplicate writes.
Keep legacy private-owner proofs separate from this new transport-profile proof.

Next/browser launch still needs an original internally owned process-tree containment
and exit barrier, plus private bootstrap credential IPC. The existing media host has
atomic Job Object association and zero-active-process observations, but its unchanged
120-second, one/four-process, fresh-attempt and filtered-environment bounds are not a
generic Next/Chrome launcher profile. Do not relax those media defaults or claim parent
exit proves unknown descendants are gone. Actual compiled browser rehearsal still
requires a fresh physical-memory reading of at least 2 GiB.
