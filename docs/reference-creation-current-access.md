# Current access to a retained creation

Checkpoint 539, 12 December 2026 EAT. Synthetic candidate only; billing remains disabled.

Creation recovery must work before a target exists. Requiring a successful existing-listing read would prevent that legitimate case; treating an ordinary 404 as proof of absence would also admit inaccessible existing resources. The creation BFF now asks a dedicated authoritative read before returning a sealed or decrypted original.

`GET /v3/staff/listings/{listingId}/reference-creation-operations/{operationId}/recovery-access` is available only under the existing compatible synthetic creation modes. It accepts canonical route IDs, no query, no body and no caller identity headers. SQL checks the current company membership and staff role, any existing operation's author and target, and the caller's current access to an existing listing. A genuinely absent target remains usable. Peer operation reservations, mismatched targets and inaccessible existing listings receive the same generic resource refusal. An inactive membership or non-staff role is refused.

Success returns only policy `synthetic-reference-creation-recovery-access-v1` and the correlated tenant, actor, listing and operation IDs. It returns no existence flag or private facts. It neither reserves a target nor grants permission to create or replay anything. Existing creation and receipt routines still enforce their full business rules. The read function is part of the isolated candidate SQL; the reviewed default migration list is unchanged.

The SDK captures exact plain data fields without evaluating accessors, rejects malformed IDs before transport and validates every returned scope field. The BFF retains its current staff/company checks, stable role throughout the request, exact historical catalogue comparison and final authority check. It does not fall back to a missing-listing response when this new read fails. A refusal leaves encrypted bytes available for a later authorized recovery; it never enables a replacement allocation or returns private original facts.

Scoped verification and raw failures are recorded under `docs/evidence/reference539-*`. The SQL matrix exercises absent targets, tenant isolation, current assignment, peer operation ownership, membership loss and read-only record preservation. Signed HTTP checks exercise the default-off and GET-only boundary and unchanged stock before allocation. Both existing admin and agent signed creation recovery journeys exercise the new BFF read. Controlled browser denial/retry is separate from a real SQL reassignment journey.

Actual creation file recovery through fresh launcher/API/SQL/Next processes and a SQL-backed browser reassignment scenario remain separate work. This read decision does not establish instantaneous revocation of every already-mounted view, provider identity, native storage or complete task 05-7 acceptance.
