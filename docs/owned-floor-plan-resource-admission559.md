# Owned SQL and original resource admission

Checkpoint 559, 18 December 2026. Synthetic local fixtures only.

`admitOwnedFloorPlanResources` accepts only the original live handle returned by
`openOwnedFloorPlanSql`. A copied object, proxy, closed handle or second admission
cannot acquire the session. The admission fence is set synchronously, before any
asynchronous SQL, custody or filesystem operation.

Admission checks current SQL owner, membership, assignment and adopted draft facts,
authenticates the original resource capsule again, compares its digest to the
protected SQL binding and reopens only the original stores, journal and worker.
An uncertain worker slot is refused and retained. Current SQL facts are checked
again after the asynchronous custody and resource reads.

The returned object contains the immutable original identity, database ID, resource
digest and an idempotent close function. It does not expose store, worker, journal,
launch-ticket or supervisor handles. Resource admission is not a native launch or
restart capability. It cannot prove prior native containment.

SQL close immediately fences new admission, joins any admitted asynchronous read
and drains the resources actually opened by that session before closing SQL and
releasing its exclusive lock. A failed admission stays fenced until session close.
Closing a returned resource view alone does not grant a second admission or release
SQL ownership. Blocked worker state remains blocked after close and SQL reopening.

The next runtime must consume this original-session admission internally, share the
maintained role-isolated API/transaction and processing assembly, reserve loopback
ports and independently establish prior native containment. A protected handoff
must come from retirement of the exact live supervisor. Historical files cannot
recreate opaque permits. Only then can actual authority, Next and browser replacement
be rehearsed with genuine supervised image processing and original signed receipts.

Full native/application restart, abrupt-crash recovery, physical devices, managed
providers, operator verification and cutover remain unverified. Acceptance remains
59/97 and all 14 release gates remain open. Billing remains disabled; the recurring
client price baseline remains KES 10,000 per realtor per month. Original vendor and
live resources are preserved.
