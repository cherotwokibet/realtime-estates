# Next owned native integration

Audited 18 December 2026 after checkpoint 559. This is implementation planning,
not an executed native restart or accepted release gate.

## Share the maintained assembly

The original-session admission lives in `apps/api/dev/owned-floor-plan-sql.mjs`.
It deliberately returns identity facts rather than worker/store handles. A native
constructor must consume a separately branded, single-use internal admission from
that original session, rather than accepting a caller-supplied resource object.
Retain the existing exported admission view for inspection and safe close.

Extract the processing assembly inside `createNativeFloorPlanPreview` in
`apps/api/dev/media-preview.mjs` so fresh and explicitly owned callers use the same
requests, source admission, worker processor, preparation, output delivery and SQL
operations. Keep fresh-root guards and defaults on the existing constructor. The
owned path must not write legacy fresh-owner records or call fresh resource creation.

Share `runtimePools` from `apps/api/dev/staff-preview.mjs` with the owned SQL path.
Its API and media logins already share a serialization queue because PGlite has one
session. Owner verification must join that same queue and restore its fixed trusted
SQL identity; querying the private sentinel concurrently or under the last request's
restricted login is incorrect. Request SQL must never receive owner access. Preserve
normal pool close behavior and give the owned runtime a drain-only pool close so its
SQL session remains responsible for database close and lock release.

## Establish and retain native ownership

Before creating any supervisor or authority/Next child, retain original SQL ownership
and reserve required loopback ports. `scripts/loopback-port.mjs` already reserves a
random port; an explicit original-port option needs an occupied-port refusal test.
Do not retry another port to hide refusal, stop other processes or rotate identities.

Initial native enrollment must reject pre-existing or uncertain native history.
An idle worker alone does not prove that a prior external supervisor was retired.
Persist a new owner/run claim before exposing any launch-capable runtime. A pending
claim after a crash must block automatic adoption, even if no process appears alive.

Use immutable SQL run/stop facts and separately authenticated owner-bound handoff
records to pin the exact latest run, predecessor, database ID and resource digest.
Authenticate the expected latest handoff, not any older valid stop file. Missing,
copied, stale, forked or altered records must fail closed. No history record may
reconstruct the opaque permit used by `retireWindowsSyntheticSupervisor`.

Native close must synchronously fence admission, drain preparation/delivery, retire
the exact internally owned supervisor, validate `ownsWindowsSyntheticRetirement`
and independently confirm the original worker is idle. Only that live observation
may produce a protected stop record. Flush and authenticate its readback before
recording successful SQL handoff. Drain processor, requests, resource handles and
role pools before SQL close releases its lock. Unconfirmed retirement or failed
handoff/cleanup must retain ownership. Do not auto-delete stale locks.

## Required evidence

First exercise genuine supervised PNG processing through this shared API assembly
without Next/Chrome, including current authority denial and actual retirement.
Test wrong/copy/closed admission, missing original state, occupied port, second
owner, stale handoff, blocked worker and unknown containment refusal. Avoid adding a
production path that accepts fake supervisors or caller-authored retirement facts.

With at least 2 GiB fresh physical headroom, replace actual authority, Next and browser
processes under protected owner custody. Prove exact original SQL/store/worker IDs,
signed registration/attachment receipts, image SHA and length, lost-reply recovery,
zero duplicate upload/attachment, live denial and explicit removal for agent/admin.
Keep abrupt-crash recovery, unsent departure/refusal persistence, physical devices,
managed provider deployment, operator verification and cutover separately open.
