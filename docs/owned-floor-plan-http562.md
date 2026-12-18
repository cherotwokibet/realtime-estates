# Owned native floor-plan HTTP adapter

Checkpoint 562, 18 December 2026. Explicit synthetic local Windows fixtures only.

`startOwnedFloorPlanHttp` accepts an original live SQL fixture session and exact
plain own-data configuration selecting `owned-native-floor-plan-http-v1`, trusted
PowerShell, `authorityPort` and `apiPort`. Zero requests an OS-assigned initial port;
an explicit original port must be available. Both loopback reservations are held
before native core admission. Occupied ports refuse without choosing another port,
claiming a native run, launching a supervisor or stopping another process.

The original-session native core still consumes its own authenticated resources
internally. No database initialization, resource ID rotation, caller-supplied worker
or fabricated retirement is accepted. Original protected run/stop history and its
32-generation bound remain intact. API and JWKS listeners bind only to loopback.
Reservations are released immediately before their exact corresponding listener
binds; a bind race fails startup and does not choose a replacement port.

The fresh staff preview and owned adapter now share `staff-loopback-authority.mjs`:
ephemeral RS256 signing, public-only JWKS, real identity verification, bounded JWKS
request settings, loopback bind/close, Host/origin and cookie rejection. Fresh token
lifetime, audience, invitation email claims, fixture defaults and routing are
preserved. Roles and membership still come from current SQL, rather than JWT claims.

The adapter delegates to the maintained `createApiService`, development streaming
HTTP bridge and restricted core database/preparation/recovery/image services. It
only exposes staff floor-plan routes. Its returned bearer token is nonenumerable;
there is no HTTP token/key issuance endpoint, raw resource, privileged SQL pool or
retirement capability. Tokens and private keys are not persisted or logged.

The returned HTTP `close()` synchronously fences new dispatch, drains the API
listener, closes JWKS and then closes the owned core. Core close still requires
genuine retirement, independent idle observation and protected stop commit before
releasing SQL ownership. Cleanup failures propagate; generic unconditional database
cleanup is not used. The privileged SQL fixture handle remains a trusted operator
fixture interface: callers using this HTTP assembly must close its HTTP facade,
rather than bypassing it through the underlying SQL handle. The eventual launcher
must own that facade and stop its Next/browser children before core retirement.

Focused local Windows checks exercised genuine supervised PNG preparation,
authenticated image and original attachment reads, explicit removal and current
membership denial for agent and admin. A separate actual Windows Node process using
CurrentUser DPAPI reopened the original database/resources through new JWKS/API
listeners on the same original ports. Exact image SHA/length and attachment receipt
survived two protected graceful generations, with one registration and attachment.
The old process's bearer was rejected by the new ephemeral authority. Final regression
and exact-source CI evidence are recorded separately; focused passes are not release
acceptance.

No Next server or browser is created by this adapter. Full authority/Next/browser
replacement, lost-reply UI recovery, unsent departure/refusal persistence, abrupt
crash recovery, physical devices, managed provider deployment, operator UAT and
cutover remain separately open. Local compiled browser rehearsal requires a fresh
physical-memory reading of at least 2 GiB. Billing stays disabled, the recurring
client baseline stays KES 10,000 monthly and the vendor/live system stays available.
