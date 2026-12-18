# Owned floor-plan HTTP integration next

Implementation audit after checkpoint 561, 18 December 2026. This is the next
implementation boundary, not executed HTTP or browser restart evidence.

`admitOwnedNativeFloorPlan` now owns the original SQL/resource/service lifecycle.
Its actor context guard is an internal capability check; HTTP callers still need
the maintained signature verifier and current SQL authorization on every request.

`startStaffPreview` currently creates a fresh PGlite database, initializes fixtures,
creates shared role pools, starts JWKS, signs a short-lived synthetic token and wires
`createDevelopmentStaffApi`. Its floor-plan handlers delegate preparation/recovery
and image reads to the maintained native services. Its host/origin/cookie guards and
request adapters are reusable logic. Its initialization and unconditional final
database close are unsuitable for owned resume and must stay outside that boundary.

Extract the maintained HTTP/JWKS assembly with trusted internal dependencies rather
than adding another copy of the routing/authorization logic. The fresh constructor
must retain existing modes, fixture initialization, defaults and cleanup behavior.
The owned constructor must receive only the original admitted core and restricted
database facade through internal code, with explicit owned configuration. Do not
expose private owner pools, raw resource handles, keys or retirement permits.

Reserve authority/API/Next loopback ports before native claim or child startup.
Extend `scripts/loopback-port.mjs` to accept a strictly validated explicit port while
preserving random-port defaults. Test occupied-port refusal without substitution,
concurrent reservation exclusion and idempotent release. Never kill another process
to obtain a requested port. Release each reservation immediately before its owned
listener binds, and treat bind failure as startup failure, not a reason to select a
different port or rotate original resource identities.

Close must synchronously fence network admission, drain actual requests and stop
owned network/Next children before retiring the core. Core close must still retain
SQL ownership until genuine native drain/retirement, independent idle verification
and protected stop commit. A generic `finally` that unconditionally closes the SQL
database after uncertain core retirement would violate that guarantee. Keep unknown
containment blocked and retained. Do not reconstruct live capabilities from files.

First exercise the signed HTTP adapter without Next/Chrome: actual JWKS signature
verification, wrong Host/origin/cookies, expired or revoked identity, current SQL
membership denial, genuine PNG processing, exact registration/attachment receipts,
image SHA/length, graceful owned reopen and duplicate-write refusal. Use the original
database rather than fresh fixtures or seeded receipt substitutes.

Then, with a fresh physical-memory reading of at least 2 GiB, replace the actual
authority, Next and browser processes using CurrentUser DPAPI. Verify original
database/store/worker identities, signed receipts, exact images, lost-reply recovery
without duplicate upload/attachment, and current denial/removal for agent/admin.
Keep abrupt-crash recovery, unsent departure/refusal persistence, physical devices,
managed deployment, operator UAT and cutover separately open.
