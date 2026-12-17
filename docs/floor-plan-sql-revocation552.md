# Floor-plan image refusal across SQL revocation - checkpoint 552

17 December 2026. Source 2f0c1261125e7cb70e3043fb06f7bfe9a2472e2f passed all eight [CI jobs](https://github.com/cherotwokibet/realtime-estates/actions/runs/50048195244).

Verified that delayed private floor-plan images are refused after current SQL membership changes. An owned local HTTP relay held genuine authorized image bytes while an owner-admin signed revocation committed. The BFF then returned HTTP 403 and the same author/reviewer document cleared before any lease denial, without a logout notification or late image insertion. Exact membership receipts and signed restoration were checked; fresh authorized views decoded the original image, with attachment/version unchanged and no browser business POST. The new Windows Chrome profile passed 10 checks; the previous six-check native image profile also passed. Linux core 809 plus 4 Windows-only skips, UI 59 and reference integration 36 and all eight exact-source CI jobs passed. Existing profiles and both 20-minute limits remain intact. Pending floor-plan originals still need sealed recovery migration; no physical-device/provider/whole05-7 acceptance. Completion stays 59/97 (61%); all 14 launch gates remain open and billing stays disabled.

The explicitly owned relay forwards genuine signed API GET replies, reading at most10MiB with a15-second fetch deadline and holding an authorized image for at most10seconds. It does not intercept browser requests or fabricate API status/body. The report checks original status200, saved hash/length, successful current lease, committed owner-admin membership change and exact immutable receipt readback. After release, current BFF image403 precedes any lease denial; the document marker stays unchanged, private controls disappear and no late image is inserted.

Both assigned author and separately promoted reviewer are deactivated/restored through the maintained membership API. The owner admin remains active, preserving last-admin safeguards. An unchanged credential is refused after revocation; an explicit signed restoration followed by a fresh render decodes the same196688-byte synthetic256x256 WebP. Attachment/revision remain unchanged and browser mutation requests stay zero. Actual report data is retained in evidence/recovery552-floor-revocation-final.txt. The default551 notification-clear profile is also preserved in recovery552-floor-baseline.txt.

Local Windows reports: native baseline6groups and SQL revocation10groups; focusedfloor12/planner14 passed. Application code did not change in552. Windows813core/59UI is the prior551 baseline and was not rerun locally in552. Current Linux CI passed809core+4Windows-only skips/UI59/reference36. SDK359, PostgreSQL75 and all prior moderation/photo/runtime profiles remain verified. Runtime995.506871seconds and separate browser job261.005989seconds, both within unchanged1200-second limits. Acceptance235executions/35cases/0complete releasecases;59/97(61%),all14launchgates open.

Repeat on the existing owned Windows runtime:

```powershell
$env:REALTOR_TEST_POWERSHELL = 'C:\Users\BONIFACE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'
node scripts/verify-floor-plan-image-browser.mjs
node scripts/verify-floor-plan-image-browser.mjs --membership-revocation
```

Next553: evidence/recovery552-next-floor-plan-originals-audit.json identifies legacy plaintext pending floor-plan records in floor-plan-session.ts and the missing shared sealed recovery kinds. Define exact preparation/attachment originals and authority validation, then a guarded migration that proves sealed readback before replacing only the exact legacy entry. Do not persist image bytes or invent absent input fingerprints; preserve unknown/refused/uncertain originals for authorized GET recovery and retain cross-operation barriers. Encrypted floor-plan migration, mounted sealed UI, physical/native-mobile/provider/operator/cutover and whole05-7 remain unverified. Billing stays disabled; KES10,000 monthly baseline/vendoroldlive/474APK retained.
