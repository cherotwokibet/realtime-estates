# Separate platform operations — active implementation

Task10-3 remains open. The current candidate is separately installed only in explicitly disposable synthetic tests; it is not part of normal migrations or production startup. No platform operator or login is provisioned outside the owned CI database.

The platform runtime has its own role and operator registry, separate from company memberships. Its bounded tenant directory contains only company IDs, labels, slugs and enabled status. It cannot directly read application tables, change company memberships, impersonate staff or grant itself support consent.

A current company administrator explicitly approves one named active operator for60–3600 seconds with a canonical reason. Reusing the exact approval ID recovers the same original expiry; changing the request conflicts and cannot renew it. A company administrator may revoke consent idempotently. A disabled company, removed operator, demoted/revoked approver, wrong operator, foreign grant, expired lease or revoked grant denies support reads.

The only consented support read currently returns tenant/grant/audit IDs and listing/pending-review counts. No titles, addresses, contacts, customer records, object paths, credentials or impersonation session are returned. Every successful summary appends an immutable access audit in the same transaction; audit insertion failure refuses the result. Approval and revocation are also audited. The minimal read does not permit business writes.

Local PGlite tests exercise seven scenarios (eight reported tests including the parent). Its session user is a superuser, so SET ROLE denial is deliberately not claimed locally: the shared cases enable those assertions only in the actual PostgreSQL runner with separately restricted API/platform logins. The initial schema bootstrap permission failure and incorrect local SET ROLE fixture assumption are preserved separately; no product authorization rule was relaxed. Initial sourcebaebffa passed every test group and the real restricted PostgreSQL cases; the final verify job failed on formatting in the prior492 security acceptance Markdown, so all-seven green is not claimed. Formatting is corrected and current-source CI, including the new late-expiry guard, remains pending.

The server-bound `realtor.platform_actor_id` is trusted backend context, not a posted actor ID or tenant-admin role. A signed, separate operator service and protected company approval/operator surface still need to bind a verified identity, validate contracts, preserve uncertain approval originals and check current consent/expiry before releasing a response. No client may connect directly using the platform runtime role. Complete live-login/concurrent revocation, managed IAM, UI/browser and release acceptance are not inferred from local SQL tests.

Next: verify the shared cases with real restricted PostgreSQL logins, then add the signed service/contract and maintained company-consent/operator interface as one complete task10-3 slice. Keep the current59% count until its whole criteria pass. Billing stays disabled and the old live system remains available.

## Review gates before any activation

The initial candidate had an entry-time SQL lease check. A lease can expire while a slow audit/query/commit or transport is finishing. A final SQL expiry check after preparing the summary is now added, with a delayed-audit negative in the real PostgreSQL runner; its current-source CI is pending. Before exposing an operator endpoint, add the verified service check before response release. Current locks serialize company consent revocation and approver/operator changes, but do not stop time from advancing. No continuous or final-wire authorization guarantee is claimed here.

The separate operator registry has no application enrollment endpoint. Provisioning and removal need a controlled owner process with explicit operator identity binding; a tenant administrator cannot self-enroll. Add installed-candidate catalogue audits, real concurrent revocation/approval tests and bounded signed-service contract tests before considering the complete task10-3 acceptance. Do not activate this proposal merely because its isolated SQL cases pass.

## Next connected slice

1. Bind a verified issuer/subject to a provisioned platform operator UUID in a separate trusted identity path. A verified company account is not a platform operator. Use a distinct service audience and database login that can SET only `platform_runtime`; preserve the ordinary API role for company-admin consent commands.
2. Add strict bounded contracts for directory pages, original consent receipts and support summaries. Ignore/refuse posted actor, company, role, database and expiry overrides. Do not put operator credentials or consent originals in page/RSC payloads.
3. Add current-company approval receipt/status and paged access-audit reads. Approval is an explicit named-operator, reason and duration choice; lost replies retain the same grant ID and original command, never silently renew consent. Revocation remains deliberate and idempotent.
4. Build the separate operator status/support view and company-admin consent/audit view against those signed routes. Display expiry and revoked/expired states; every support refresh uses current authorization and yields its committed audit ID. Do not add impersonation or customer-record access as an implementation shortcut.
5. Verify late-expiry during a delayed audit, real concurrent revocation and role/approver changes, signed wrong-audience/company/actor headers, audit rollback, current original recovery and actual browser sessions. Only then review full10-3 acceptance; retain independent provider/IAM/device/UAT/cutover gates.
