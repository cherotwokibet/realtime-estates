# Downstream support release review — 1 December 2026

Static source review only; no new release or concurrency test pass.

Checkpoint 503 protects the original operator API Response at apps/api/src/http.ts using the process-local capability in private-response-release.ts. Its SQL lock is retained through that process's synchronous Node enqueue. It ends before another process necessarily receives or forwards those bytes.

The maintained Next operator boundary in apps/admin/lib/support-preview-server.ts receives and buffers the upstream JSON, validates the original grant and deadline, then constructs a separate Response. That Response has no process-local capability from the API, and the ordinary compiled Next server owns its eventual Node write. An upstream expiry/revocation rejection therefore must not be described as a tested downstream release guard.

Exact next experiment: hold an already successful upstream support body before the Next boundary consumes it; commit company revocation with a separate restricted connection while original deadlines are still current; then release the body and inspect actual browser/HTTP disclosure and audit rows. This differs from existing held-across-JWT-expiry cases. Include operator disablement/approver-role changes only after the first ordering is understood. Preserve the original expiry, original approval and captured-read audit; do not issue another summary read merely to create a second access audit for validation.

Implementation must state a finite authorization point. SQL/Node enqueue cannot guarantee that remote bytes disappear after later revocation, network loss or browser receipt. Do not invent remote-receipt atomicity as a testable promise. Keep the existing strict expiry validation, private/no-store headers, browser clearing and managed identity separation. Current synthetic services remain default-off; production/operator identity enrollment and provider/IAM acceptance remain separate open work. Billing stays disabled.
