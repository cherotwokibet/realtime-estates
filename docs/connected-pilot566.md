# Connected listing and mobile enquiry pilot

19 December 2026. Boniface with Codex. Synthetic development only.

The mobile guest catalogue now reads the same V2 publication as the existing web/admin pilot. A listing created, photographed, moderated and published in that pilot can be found on mobile and followed through assignment and a confirmed viewing. The screen supports explicit rent periods or sale, location, exact price bounds, zero bedrooms, pagination, processed gallery photos and mandatory/optional charges. An uncertain enquiry keeps its original operation while the screen is mounted, including background/foreground transitions; navigation waits for resolution.

## Run the shared development pilot

After the existing package/API builds, run `node scripts/enquiry-preview.mjs --pilot`. It prints the public mobile configuration for the same temporary API. Set `TENANT_SLUG` to its company, `MOBILE_CATALOGUE_MODE=synthetic-public-pilot-v1`, `MOBILE_API_ORIGIN` to the printed loopback origin, and `MOBILE_ALLOW_LOOPBACK_API=true` before starting Expo. Android needs the existing documented loopback reverse forwarding to that API port. These settings contain no staff credential. Do not combine this mode with reference, customer-session or native Firebase provider flags. Production builds and non-loopback origins refuse this mode.

## Verification completed

Product source `6d497a950d068352fe2cfff47e7a984168ca1ad5` is saved on origin/main. All eight jobs in [CI run 50443069970](https://github.com/cherotwokibet/realtime-estates/actions/runs/50443069970) passed, including full formatting, workspace typechecks, Android export and existing runtime/browser regressions. Seven terminal logs and the exact verification scope are retained in `docs/evidence/2026-12-19-recovery566.json`. Those existing browser tests do not establish interaction coverage for the new mobile screen.

- `recovery566-connected-pilot.txt`: actual Windows native media + signed HTTP + SQL pilot passed all three reported tests, including both companies. Each published listing had four processed photos. Web and mobile enquiries became separately assigned and confirmed viewings. The mobile path deliberately lost its first successful write acknowledgement, then recovered the original enquiry; the exact fractional viewing slot survived confirmation/receipt lookup. Pausing publication removed mobile discovery and rejected a fresh mobile enquiry while preserving the existing viewing.
- `recovery566-mobile-full.txt`: all 107 mobile tests passed. `recovery566-mobile-config.txt`: both new configuration/SDK tests passed. Final mobile TypeScript check and launcher syntax check passed.
- Two initial failed integration logs are retained. The first needed an explicit price basis in the new test call; the second used the generic receipt lookup instead of the maintained confirmation receipt lookup. The SDK guards were retained.

## Remaining verification and next deliverable

The new React Native screen has not been interacted with on a physical device or emulator. This is a shared API/adapter integration pass, not a device or hosted-provider acceptance. No new APK was built; checkpoint474 remains the downloadable preview. App-kill recovery, native hosted discovery/auth/provider behaviour and the previously unrun fractional viewing-time browser interaction remain open. Current low physical memory prevents the existing 2 GiB local compiled-browser/emulator gate from passing; no limit was changed and no unrelated application was stopped.

Next: exercise this same new-listing/photo/enquiry/viewing journey through the actual mobile screen and existing browser forms on suitable devices/runners. Start with the outstanding fractional viewing-time browser interaction; retain the mobile original-enquiry check under a lost reply and background/foreground transition. Keep the complete journey as the deliverable; avoid returning automatically to Windows bootstrap work. No whole checklist task or launch gate is accepted by this adapter pass. Accepted tasks remain 59/97 (61%), all 14 launch gates remain open, billing remains disabled and the recurring client total stays KES10,000 per realtor/month. Preserve vendor resources and the old live system until verification and cutover approval.
