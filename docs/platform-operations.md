# Separate platform operations — active implementation

Task10-3 remains open. The current candidate is separately installed only in explicitly disposable synthetic tests; it is not part of normal migrations or production startup. No platform operator or login is provisioned outside the owned CI database.

The platform runtime has its own role and operator registry, separate from company memberships. Its bounded tenant directory contains only company IDs, labels, slugs and enabled status. It cannot directly read application tables, change company memberships, impersonate staff or grant itself support consent.

A current company administrator explicitly approves one named active operator for60–3600 seconds with a canonical reason. Reusing the exact approval ID recovers the same original expiry; changing the request conflicts and cannot renew it. A company administrator may revoke consent idempotently. A disabled company, removed operator, demoted/revoked approver, wrong operator, foreign grant, expired lease or revoked grant denies support reads.

The only consented support read currently returns tenant/grant/audit IDs and listing/pending-review counts. No titles, addresses, contacts, customer records, object paths, credentials or impersonation session are returned. Every successful summary appends an immutable access audit in the same transaction; audit insertion failure refuses the result. Approval and revocation are also audited. The minimal read does not permit business writes.

Local PGlite tests exercise seven scenarios (eight reported tests including the parent). Its session user is a superuser, so SET ROLE denial is deliberately not claimed locally: the shared cases enable those assertions only in the actual PostgreSQL runner with separately restricted API/platform logins. The initial schema bootstrap permission failure and incorrect local SET ROLE fixture assumption are preserved separately; no product authorization rule was relaxed. Current-source network CI is pending.

The server-bound `realtor.platform_actor_id` is trusted backend context, not a posted actor ID or tenant-admin role. A signed, separate operator service and protected company approval/operator surface still need to bind a verified identity, validate contracts, preserve uncertain approval originals and check current consent/expiry before releasing a response. No client may connect directly using the platform runtime role. Complete live-login/concurrent revocation, managed IAM, UI/browser and release acceptance are not inferred from local SQL tests.

Next: verify the shared cases with real restricted PostgreSQL logins, then add the signed service/contract and maintained company-consent/operator interface as one complete task10-3 slice. Keep the current59% count until its whole criteria pass. Billing stays disabled and the old live system remains available.
