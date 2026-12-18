# Shared owned floor-plan runtime database

Checkpoint 560, 18 December 2026. Local synthetic PGlite fixtures only.

The maintained staff preview now uses `staff-runtime-pools.mjs` for its existing
single-session SQL role queue. Fresh fixtures keep their fixed API/media/audit
logins and database-closing behavior. The separately selected owned mode drains
the queue without closing the database, leaving original SQL ownership responsible
for closing its database and releasing its lock.

`admitOwnedFloorPlanRuntimeDatabase` accepts only the original live SQL-session
handle after original-resource admission. It synchronously fences a second database
admission and returns the existing `PostgresTransactionDatabase`, a fixed restricted
media pool, current owner revalidation and close. Its view contains no owner pool,
raw database, supervisor, worker or native launch permission.

Owner verification joins the same queue as API/media connections and switches to
the fixed trusted fixture owner login. The owner connection stays private to the
SQL fixture module. Current owner sentinel, membership, assignment and adopted draft
checks no longer risk running under the last request's restricted identity or racing
an API transaction. A failed current-authority revalidation poisons subsequent role
admission; reopening never restores seeded authority.

Released connection handles refuse every later query. Otherwise a retained API
handle could execute under a subsequently admitted owner login. Releasing while SQL
is still in flight fences future role admission, waits for admitted SQL to settle
and treats unknown transaction state as poisoned. Closing fences queued/new leases
while allowing an already owned transaction to finish before drain. The same stale
handle and early-release protection applies to the existing fresh preview.

`floor-plan-services.mjs` now contains the maintained preparation, request, processing,
delivery and SQL composition shared by the fresh native factory and future owned
runtime. Fresh-root validation, owner/resource records and existing constructor
defaults remain in the fresh factory. Service close fences admission, drains work,
retires the exact original supervisor, observes worker state and closes resources.
Its internal close result contains the real same-instance retirement permit; a JSON
copy cannot recreate that permit. An unknown retirement retains resources.

A fresh disposable Windows composition test uses the owned SQL bridge and actual
shared services to supervise a 224,553-byte synthetic PNG. The resulting 196,688-byte
WebP retains its exact SHA, original database/resource IDs and registration/attachment
receipts across SQL and resource close/reopen in the same Node process. Counts remain
one registration, one sealed output and one attachment. No second supervisor is
created. The test verifies the original supervisor's real retirement permit and idle
worker. Its extra low-level resource handle and disposable test-key protection are
test-only. It uses role-isolated SQL directly; it does not claim signed HTTP, a real
DPAPI/native custody combination, a protected native handoff or process/browser restart.
The separate existing DPAPI SQL test and fresh signed native HTTP tests keep their
own scope.

The owned database admission still creates no HTTP listener or native supervisor.
Native integration must consume its original resource handles internally and
independently establish exclusive native ownership and a protected graceful handoff
before adopting history or creating a replacement supervisor. Actual full
authority/Next/browser replacement, abrupt
crash recovery, devices, managed deployment and cutover remain unverified. Acceptance
and all release gates remain unchanged. Billing and vendor/live resources are not
modified.
