# Owned Windows web bootstrap profile — checkpoint 565

The explicitly selected `createWindowsOwnedWebSupervisor` facade launches trusted
Node entry points through the maintained Windows native host. It provides a
private anonymous stdin frame containing only API loopback origin, bearer and web
port. These values are captured as bounded own-data before asynchronous path IO.
Caller accessors, proxies, extra fields, malformed tokens/origins and invalid
ports refuse. No token endpoint, disk credential file or inherited credential
environment is introduced.

The native host independently validates the exact seven-field web protocol and
the three-field bootstrap frame. The existing five-field media protocol is
unchanged. Both retain the 120000ms deadline, one-or-four-process bounds, fresh
direct-child attempt directory and filtered environment. The web profile does
not register media parent/run ownership and cannot supply a media run/retirement
permit.

Before the child's first instruction, an unnamed non-inheritable Job Object is
atomically associated through PROC_THREAD_ATTRIBUTE_JOB_LIST. Membership is
checked before ResumeThread. The explicit web path also uses
PROC_THREAD_ATTRIBUTE_HANDLE_LIST: only the anonymous stdin read handle and a NUL
output handle are inherited. The job handle and stdin writer are not inherited.
At most 4097 UTF-8 bytes, including the final newline, are written into an
8192-byte pipe before resume. The writer is closed to supply EOF. stdout and
stderr go to NUL, so a child cannot expose its bootstrap through the supervisor
terminal protocol. The native frame byte array is cleared after delivery;
managed JavaScript/C# strings remain subject to garbage collection. No claim of
general memory erasure is made.

The facade exports a profile name and run operation. Its private underlying
supervisor is not exposed. Retirement fences the original instance, waits for
its admitted job and succeeds only after a native zero-active-process receipt.
A copied facade cannot retire the original. Direct parent exit alone does not
count: remaining descendants cause job termination and an explicit accounting
barrier. Missing, malformed or unconfirmed receipts retain the unknown outcome;
callers must retain SQL ownership and attempts instead of treating close as
cleanup permission. This is lifetime containment of trusted synthetic code, not
an ACL, filesystem, network or hostile same-user security sandbox.

Initial Windows fixtures verified original bootstrap delivery from stdin,
caller-mutation resistance, credential absence from argv/environment, discarded
stdout/stderr, genuine parent/child/grandchild drainage, cancellation and unknown
receipt refusal. Final regression and exact-source CI evidence are recorded
separately; the Windows-only portable-fallback test is intentionally skipped on
Windows.

No Next or Chrome process is launched in this checkpoint. The profile is not yet
wired into the private floor-plan owner or its held web reservation. Original
SQL/transport identity and current authority must be checked again at integration.
Next work is a fixed trusted Next bootstrap entry, private owner integration and
a verified sealed-original web bind handoff that retains SQL on uncertain
retirement. Browser process containment, full floor-plan Next/browser replacement,
lost-reply UI, unsent departure/refusal persistence, abrupt crashes, physical
devices, hosted/operator UAT and cutover remain open. Actual compiled browser
rehearsal still requires fresh physical headroom of at least 2 GiB. Billing stays
disabled; KES 10,000 remains the total client monthly price.
