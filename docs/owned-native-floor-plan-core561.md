# Protected owned native floor-plan core

Checkpoint 561, 18 December 2026. Synthetic local Windows fixtures only.

`admitOwnedNativeFloorPlan` consumes the original live SQL session, authenticated
original resources and maintained SQL/processing services internally. Its explicit
configuration selects `owned-native-floor-plan-core-v1` and a trusted canonical
PowerShell executable. Admission is fenced synchronously; a second owner, copied
session or concurrent admission cannot obtain another runtime. Contexts are captured
without invoking accessors and pinned to the original tenant and owner actor.

Fresh SQL initialization creates private append-only native run and stop tables.
Resume never creates or repairs them. Initial native enrollment requires empty
native attempts and no untracked floor-plan registration/lease/output history.
Before creating a supervisor, admission verifies a complete, contiguous SQL/capsule
chain and persists a new exclusive protected claim plus its SQL digest. Unknown,
missing, pending, orphaned, forked or stale history refuses. The synthetic ledger
admits at most 32 generations; it does not rotate or delete history to evade a limit.

Claim and stop capsules use separate HKDF purposes and AES-GCM owner scopes. They
pin the database/resource/worker identity, run/sequence, predecessor and previous
stop digest. Bounded canonical reads, parent checks, exclusive writes, flush and
authenticated readback reuse the maintained custody implementation. Stop sealing
additionally requires the actual original Windows supervisor retirement permit,
its privately registered attempt-parent and run relationship, and independently
idle original worker state. A real retirement from an older run in the same directory
cannot attest a newer run. JSON cannot reconstruct these live capabilities.

SQL/session close joins native initialization and service close before releasing
ownership. Service close fences new commands, drains admitted processing, retires
the original supervisor and closes its resources. Only then may the controller
seal and commit the protected stop. The owner SQL queue remains open for that
bookkeeping and closes afterward, followed by database close and original lock
release. A failed or uncertain native close/handoff retains SQL ownership. Crashed
locks are never automatically removed. Protected records attest a prior observed
graceful stop; they never become opaque Windows permits in a new process.

The returned core exposes guarded preparation, recovery, image reads and a restricted
API transaction facade. It exports no raw resource handles, privileged owner pool,
supervisor, retirement permit or private key. It creates no HTTP/JWKS listener, Next
server or browser. Caller context still needs authentication by the eventual HTTP
assembly; the core does not claim network identity verification.

Focused Windows checks have exercised genuine PNG processing and exact original
image/attachment recovery after a protected stop, including a real new Node process
using CurrentUser DPAPI custody. Final regression and exact-source CI results are
recorded separately; a focused pass is not a complete release pass.

Next integrate the maintained HTTP authority and loopback reservations, then actual
authority/Next/browser replacement with fresh 2 GiB physical headroom. Signed HTTP
lost-reply recovery, cross-tab/logout/expiry, devices, hosted providers, operator UAT
and cutover keep their own evidence requirements. Whole 05-7 and all 14 release gates
remain open. Billing, the KES 10,000 monthly client baseline and vendor/live resources
are unchanged.
