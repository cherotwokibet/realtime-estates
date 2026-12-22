/** Reproducible evidence index. --write updates generated records; default checks them. */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const read = (name) => readFile(new URL(name, root), 'utf8');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const textHash = (value) => hash(value.toString('utf8').replaceAll('\r\n', '\n'));
const originalSource =
  'C:/Users/BONIFACE/Documents/ChatGPT/RealEstate/UAT-2026-10-09/UAT-REPORT.md';
const originalSnapshot = 'docs/source-evidence/UAT-REPORT-2026-10-09.md';
const originalBytes = await readFile(new URL(originalSnapshot, root));
assert.equal(
  hash(originalBytes),
  '15e11faaebb8ed8acf3eb86a8b196bf07528ed00884dda0b4dafd72fff4f0dd8',
  'Preserved authoritative report changed; inspect the source and correction history.',
);
const report = originalBytes.toString('utf8');
const section = report.split('## Confirmed findings requiring triage')[1]?.split('\n## ')[0];
assert.ok(section, 'Original findings section must exist.');
const findings = section
  .split('\n')
  .filter((line) => /^\| P[123] \|/.test(line))
  .map((line) =>
    line
      .split('|')
      .slice(1, 6)
      .map((cell) => cell.trim()),
  );
assert.equal(findings.length, 24, 'Never count the table header as a defect.');
assert.match(report, /260 registered checks/);
const catalogue = await read('docs/acceptance-catalogue.md');
const requirements = await read('docs/requirements-traceability.md');
const cases = [];
for (const line of catalogue.split('\n')) {
  if (!/^\| (?:R-|AC-)/.test(line)) continue;
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
  const legacy = /^R-\d{3}/.exec(cells[0])?.[0] ?? null;
  const label = legacy ? cells[1] : cells[0];
  const id = /^AC-\d{3}/.exec(label)?.[0];
  assert.ok(id);
  cases.push({
    id,
    requirement: legacy,
    title: label.slice(7).trim(),
    arrange: legacy ? cells[2] : null,
    expected: legacy ? cells[3] : cells[1],
  });
}
assert.deepEqual(
  cases.map((item) => item.id),
  Array.from({ length: 35 }, (_, index) => `AC-${String(index + 1).padStart(3, '0')}`),
);
for (let index = 1; index <= 25; index++)
  assert.match(requirements, new RegExp(`\\| R-${String(index).padStart(3, '0')} \\|`));

const commits = {
  private483: '395d7bee1849188cd43a32db91615d52e721fa8d',
  search210: '45c9621b6669c7ed8cd6a062ca6f16f389db3806',
  mobile211: '9aedc88558b9168173697716adb804ceef877be6',
  foundation212: '86cf7ed329d804197de8c891f5647cde48f03406',
  calendar214: '842f4931e91061c5279819fa215ddf66267e32a3',
  media215: '0595a6f129950fb29ee4eba2a07389346c61a075',
  media216: '1a2e18e714f2593284fe9511e39feed375263ff7',
  gallery217: '0951abc2ce40f0390b16c7c856e46addc628ed45',
  design218: '8d3fa7fa9de2d3073ea20016bf474dab0b6225c7',
  ci219: '84067fe074cad6b8df39108a57454753361b6c70',
  settings220: 'd532848e2a49fb604d81c1a3edb0494af7be5da2',
  settingsInitial: 'c17256f765d29ef063e267c2095ce9b5f368f7a3',
  preservation221: '895a95587932789f7249df2f741442b83695fd20',
  invitations225: '3d67007ef2a43f78bda17642f93b4b9d4c94b2b5',
  invitations224: 'dfe694b78919e98d168133892ff11daee2ebeebf',
  reports223: '6b8569b1c49f101062c0cfa9a0c7c054d5f2d637',
  performance222: 'aa414973efd01198e865a0cb29ec6c7edc96f7f3',
};
for (const commit of Object.values(commits))
  execFileSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], {
    cwd: root,
    stdio: 'pipe',
  });
const definitions = {
  syntheticRegression579: {
    path: 'docs/evidence/2026-12-22-hosted579-synthetic.json',
    counts: null,
    commit: '9d6560269cdfc66a88a27e2a2b7418c36a70d8cc',
    observedDate: '2026-12-22',
    environment:
      'After the hosted client composition changes, both current explicit synthetic Android catalogues again pass48 native groups/49 original frames/eight public WebPs/eight full process transitions on owned Android36/x86_64 Expo Go. Current complete filters, saved ID/details, favourites, actual account expiry/background hiding and viewing-request original/pause/refusal recovery remain verified. Original6804738-byte artifact/run50943787011 and strict independent verifier retained; all eight Foundation50943781315 jobs passed on the same exact9d source. Hosted Firebase UI was not selected, separate backend580 is not covered by this full CI, and owned APKs remain578. No physical/iOS/production/provider/operator/release-gate acceptance.',
  },
  hostedComposition579: {
    path: 'docs/evidence/hosted579-local.json',
    counts: null,
    commit: '9d6560269cdfc66a88a27e2a2b7418c36a70d8cc',
    observedDate: '2026-12-22',
    environment:
      'Explicit optional hosted native client composition:29 focused checks including7new,22 account/saved lifecycle checks and11 controlled HTTP/SQL test records(parent plus10scenarios),33 private gateway requests/one actual anonymous public HTTP read/61 injected provider checks passed. Maintained current catalogue/account/saved navigation shares the verified session; public transport contains no private identity, stale old-account replies are refused and hosted public preferences separate company UUID/slug/origin. Both brands and third validated manifest pass configuration checks. Restricted PGlite and plain loopback HTTP with declared-HTTPS mapping; Firebase/workload authority injected. No actual TLS/provider/managed SQL/React/native-hosted UI or new APK pass. Production public routing remains implementation work;09-1 and release gates stay open. Exact-source full regression and current synthetic Android evidence are recorded separately; no hosted UI pass is inferred.',
  },
  completeMobile577: {
    path: 'docs/evidence/2026-12-22-search577.json',
    counts: null,
    commit: 'a76859b86799e9f24b8759ac8b2ff580cf5ebcd3',
    observedDate: '2026-12-22',
    environment:
      'Both configured companies pass the current complete native catalogue journey in the same installed Expo Go on owned Android36/x86_64:48 groups,49 PNGs,eight independently correlated public WebPs and eight actual process transitions. Complete strict price/studio/bathroom/sort fields restore and clear; signed A/B saved-row isolation, fresh anonymous saved ID/detail and photo HTTP bytes, account HOME/resume hiding, actual signed expiry, explicit viewing-request original recovery and signed publication pause/refusals pass. All eight integrated-main application regression jobs50934325019 passed with byte-identical app/config/lock files. Saved-detail capture is at title/price; no saved-detail onscreen photo decoding claim. Four separate gallery frames require actual Image onLoad. No uncertain-write app-kill, physical/iOS/offline/production/hosted provider/operator or full release-case acceptance.',
  },
  ownedAccountRealtime578: {
    path: 'docs/evidence/2026-12-22-account578-realtime-estates.json',
    counts: null,
    commit: '6bf4f2151c5b07ecd9e45e8d3aba86a95e87d763',
    observedDate: '2026-12-22',
    environment:
      'Exact Realtime owned account-enabled debug APK built, package/signature/ABI/hash inspected and installed on owned Android36/x86_64. Original artifact and24 PNGs verify23 native groups and four full process transitions: complete public search persistence/clear, real four-photo gallery, signed A/B favourites/detail/lifecycle/actual expiry and viewing-request lost-reply/pause recovery. Strict independent ZIP/run/source/config checks and all eight byte-identical integrated-main regression jobs passed. Requires Metro and synthetic loopback API; separate packages do not establish same-installed-app company isolation. Saved-detail onscreen photo decode, physical/iOS/offline/production/provider/operator acceptance remain unverified.',
  },
  ownedAccountSample578: {
    path: 'docs/evidence/2026-12-22-account578-sample-homes.json',
    counts: null,
    commit: '6bf4f2151c5b07ecd9e45e8d3aba86a95e87d763',
    observedDate: '2026-12-22',
    environment:
      'Exact Sample Homes owned account-enabled debug APK built, package/signature/ABI/hash inspected and installed on owned Android36/x86_64. Original artifact and24 PNGs verify23 native groups and four full process transitions: complete public search persistence/clear, real four-photo gallery, signed A/B favourites/detail/lifecycle/actual expiry and viewing-request lost-reply/pause recovery. Strict independent ZIP/run/source/config checks and all eight byte-identical integrated-main regression jobs passed. Requires Metro and synthetic loopback API; separate packages do not establish same-installed-app company isolation. Saved-detail onscreen photo decode, physical/iOS/offline/production/provider/operator acceptance remain unverified.',
  },
  searchControls577: {
    path: 'docs/evidence/search577-local.json',
    counts: null,
    commit: '7a111100cb1a16603f8ed61a727a3cacc272e0e1',
    observedDate: '2026-12-21',
    environment:
      'Current mobile catalogue reuses the maintained complete public search form. Sixteen actual source/storage/saved-detail checks passed, including canonical type, strict/inclusive price, exact/at-least studio zero, private/shared bathroom zero, ordering, old-v1 record preservation, foreign/private/accessor/invalid refusal and save-clear ordering. All eight application-source Foundation jobs50887862390 passed. New complete-form Android verification50888607885 remains pending; no native/physical/provider/operator or whole-task pass is inferred. Separate current-source candidate build support is prepared but no new APK built.',
  },
  customerPilot575: {
    path: 'docs/evidence/2026-12-21-customer575.json',
    counts: null,
    commit: '07f74240284e79ba64b77bbedde1ae4ca80bb841',
    observedDate: '2026-12-21',
    environment:
      'Both current Android36/x86_64 Expo Go companies used explicitly enabled signed customer accounts against the same current catalogue SQL: A saved/listed the selected new publication, B read an empty private list, returning A retained and removed its saved row, and sign-out hid private data/controls. Existing real-gallery/enquiry/background/pause/refusal/public-filter restarts also passed.38 native groups/37 PNG-XML/eight public WebPs; original ZIP and captures independently verified, all8 corrected-source Foundation jobs passed. A-saved/B-empty frames are scrolled below identity headers; the actual native driver separately waits for signed persona, while A-removal/sign-out frames include identity state. First undefined-method/typecheck failure retained and corrected to maintained first(). No saved-detail navigation, active-account background/expiry, updated account APK, physical/iOS/offline/production/provider/operator acceptance.59/97/all14 gates remain open.',
  },
  ownedGallery574: {
    path: 'docs/evidence/2026-12-20-recovery574.json',
    counts: null,
    commit: '5da504e43550bb4f56469855de883d3d858c2c46',
    observedDate: '2026-12-20',
    environment:
      'Both current independently owned Android debug APKs were built, signature/package/ABI inspected and actually installed on owned Android36/x86_64 emulators. Each passed four current publication images, original enquiry lost-reply/background recovery, signed pause/photo404/fresh-enquiry refusal/search omission and two full public-filter process restarts including durable clear.26 groups/28 PNG-XML/eight WebP files and original APK archives independently verified; application bytes match integrated573 source with all8 Foundation jobs passed. Builds require Metro and synthetic loopback API. Separate company packages do not establish same-package isolation;573 separately verifies it. No uncertain private-write app-kill recovery, physical/iOS/offline/production/provider/operator acceptance;59/97 and all14 gates remain open.',
  },
  nativeFilters573: {
    path: 'docs/evidence/2026-12-20-recovery573.json',
    counts: null,
    commit: '3ce2ed1b21aa5b614c0c1ac231d7730af93c22b7',
    observedDate: '2026-12-20',
    environment:
      'Both maintained Android36/x86_64 Expo Go companies passed public filter restore and clear through four actual owned-app process restarts. Exact KES20,000.01/studio0 restored before real startup reads; cleared criteria remained absent after another process replacement. Same installed app retained Realtime marker while Sample refused inheritance without clearing app data. The actual gallery, original enquiry/background recovery and publication-pause journeys also passed:28 native groups/29 PNG-XML/eight public WebP files. Original ZIP/hash/process/query traces independently verified; all8 exact-source Foundation jobs passed. No unconfirmed private-write app-kill recovery, updated owned APK, physical/iOS/offline/production/provider/operator acceptance;59/97 and all14 launch gates remain open.',
  },
  nativeGallery572: {
    path: 'docs/evidence/2026-12-20-recovery572.json',
    counts: null,
    commit: '333b7b8b9614d93735397423112b5d5e9d9f97ae',
    observedDate: '2026-12-20',
    environment:
      'Both actual Android36/x86_64 Expo Go consumers opened a newly created, ordinarily uploaded/converted/attached/reviewed publication at exact KES20,000.01/studio0. Four current anonymous WebP responses per company decoded through native Image onLoad; next/previous navigation retained matching original bytes, then enquiry lost-reply/background/original recovery, signed pause/photo404, new-enquiry refusal and search omission passed.20 native groups/22 screenshots/eight public WebPs are independently hash-verified against signed HTTP proof and decoded originals. Separate owned Linux codec/resource/deadline and both-company signed public-photo pipelines passed. All8 Foundation jobs passed on earlier436 source; explicit accessibility-role and fixture corrections are identified separately. No updated owned APK, staff creation-screen, physical/iOS/offline/production/provider/operator acceptance;59/97/all14 gates remain open and billing disabled.',
  },
  nativeGallery571: {
    path: 'docs/evidence/2026-12-20-recovery571.json',
    counts: null,
    commit: '67179b679113fa3289aa22b83e3068d768e5f2ba',
    observedDate: '2026-12-20',
    environment:
      'Connected pilot now uses one bounded anonymous photo reader with loading/empty/unavailable feedback and previous/next controls. Both actual Android36/x86_64 Expo Go screens displayed unavailable feedback after one refused metadata-only photo request, then preserved the original enquiry/pause journey.18 native groups/14 genuine screenshots and10 local source tests passed, including existing reference-mode framing/limit/cancellation checks. No successful native gallery bytes, newly created listing, updated owned APK, physical/iOS/offline/production/provider/operator acceptance is claimed.59/97 and all14 gates remain open; billing disabled.',
  },
  nativePause570: {
    path: 'docs/evidence/2026-12-20-recovery570.json',
    counts: null,
    commit: '4c76907bc5d0c177868cb8c810eb95d950b7d2cd',
    observedDate: '2026-12-20',
    environment:
      'Both configured companies passed the actual Android36/x86_64 Expo Go publication-pause journey. A real signed staff API pause committed while an enquiry was unconfirmed; same-task resume/original retry recovered its saved receipt, a fresh request from the stale native form received HTTP404 with no second SQL enquiry or retry/send control, and a real new search omitted the listing.16 native groups/12 screenshots and2 focused signed-SQL tests passed. Maintained application code is unchanged from569; new tests and private fixture controls exercise existing behaviour. No owned-APK pause, gallery-byte, new-listing creation, staff pause-button UI, physical device or production/provider/operator acceptance is claimed.59/97/all14gates remain open; billing disabled.',
  },
  ownedAndroid569: {
    path: 'docs/evidence/2026-12-20-recovery569.json',
    counts: null,
    commit: '7929f02991f81bf4e0310f347890789e134c99c7',
    observedDate: '2026-12-20',
    environment:
      'Both configured companies built independently owned connected debug APKs with separate package identities, ARM64/x86_64 metadata and verified debug signatures. Each exact APK passed installation and the actual Android36/x86_64 enquiry/unknown-reply/same-task-resume/original-retry journey. Ten groups/eight screenshots; artifact and APK hashes independently verified. All8 application regressions passed on byte-identical application source14766139. Requires Metro; no offline/production signing, physical device, app-kill, gallery/new-publication/pause, managed provider or operator acceptance.59/97/all14 gates remain open; billing disabled.',
  },
  nativePilot568: {
    path: 'docs/evidence/2026-12-20-recovery568.json',
    counts: null,
    commit: 'b3cd3a8f16353d3d44a8909ff033d19e946157e0',
    observedDate: '2026-12-20',
    environment:
      'Both configured companies passed the actual Android36/x86_64 Expo Go viewing-request screen: exact price/studio0 filters, consent, one committed enquiry under a dropped reply, HOME background and same task/PID resume, and original retry with one key/receipt/version1 and zero automatic viewings. Ten native groups/eight screenshots; SDK import cycle and detail scroll defects retested. All8 Foundation jobs passed for application sourcee2ee06e1; native driverb3cd3a8f changes only docs/test-driver, with identical application files verified. No gallery-byte/new-listing/pause, physical device, new standalone APK, provider or operator acceptance.59/97 and all14 launch gates remain open; billing disabled.',
  },
  pilotViewing567: {
    path: 'docs/evidence/2026-12-19-recovery567.json',
    counts: null,
    commit: 'b9a70d305305b6742ba85a33022286b59cbbafe0',
    observedDate: '2026-12-19',
    environment:
      'Viewing times now show every saved millisecond in Nairobi. Both synthetic company browser journeys verify the exact proposal, an initially blank agreement time, required explicit phone acknowledgement, original confirmation recovery after a lost reply, reload and a single confirmed history state. Full device, provider and operator acceptance remains open. Accepted tasks remain 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  connectedPilot566: {
    path: 'docs/evidence/2026-12-19-recovery566.json',
    counts: null,
    commit: '6d497a950d068352fe2cfff47e7a984168ca1ad5',
    observedDate: '2026-12-19',
    environment:
      'A newly published synthetic listing now feeds the same web and mobile catalogue. Both company pilots passed publication with four processed photos, separate web/mobile enquiries, agent assignment and confirmed viewings. Lost mobile acknowledgement recovered the original enquiry; exact fractional viewing time and receipt were retained. Publication pause removes discovery and refuses new enquiries while retaining existing viewings. The new mobile screen still needs an actual device interaction check; no new APK or hosted provider acceptance. Accepted tasks remain 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  privateOwnedWebBootstrap565: {
    path: 'docs/evidence/2026-12-19-recovery565.json',
    counts: null,
    commit: '3c430c6d76ddb528eb10e3b07dafecdd5173fe30',
    observedDate: '2026-12-19',
    environment:
      'Owned Windows web bootstrap now uses a private anonymous stdin frame, captures credential/configuration data before awaits and discards child stdout/stderr through explicit inherited NUL handles. Atomic Job Object association and actual zero-process accounting fence lifetime; parent exit with live descendants is terminated and drained. Cancellation and missing-receipt refusal were verified with native fixtures. The separate facade grants no media run ownership; legacy media limits and filtered environment remain unchanged. This profile is not yet integrated into the private floor-plan owner, and no Next/Chrome child or full browser restart is claimed. Acceptance remains 59/97 (61%); all 14 launch gates are open and billing stays disabled.\n',
  },
  privateOwnedFloorPlanTransport564: {
    path: 'docs/evidence/2026-12-19-recovery564.json',
    counts: null,
    commit: 'a0976d7c07ef8de5fe197fd8ab6de4cf7b7fb7a9',
    observedDate: '2026-12-19',
    environment:
      'Protected transport now seals the original database/resource identity and exact API, signing-authority and web ports. Zero-valued resume adopts only those sealed originals; missing/tampered/substituted records, explicit mismatches and each occupied original port refuse without SQL/native mutation, reseeding or replacement ports. All three reserve before SQL/native work; current SQL authority is rechecked after custody IO. A new Windows process using CurrentUser DPAPI preserved the genuine image and attachment receipt without duplicate writes or transport reenrollment, and rejected the old token. Legacy/fresh defaults remain. No Next/browser child is launched; child containment and bootstrap IPC remain open.59/97(61%),all14gates open,billingunchanged.',
  },
  privateOwnedFloorPlanOwner563: {
    path: 'docs/evidence/2026-12-18-recovery563.json',
    counts: null,
    commit: '14bd852cef787bd18198eaf41136684776587331',
    observedDate: '2026-12-18',
    environment:
      'Private floor-plan ownership now keeps SQL and HTTP control handles internal and reserves the requested web port before database/native startup. Configuration and custody environment are captured before awaits; occupied or aliased ports and caller accessors/proxies refuse. The web reservation stays held until confirmed HTTP/native shutdown and SQL release, and stray TCP clients cannot hold it open. A real new Windows process under CurrentUser DPAPI preserved the original image and attachment receipt across two protected generations without duplicate registration or attachment. Next/browser children are not launched; protected transport persistence and child-tree containment remain open.59/97(61%),all14gates open,billingunchanged.',
  },
  privateOwnedFloorPlanHttp562: {
    path: 'docs/evidence/2026-12-18-recovery562.json',
    counts: null,
    commit: 'f9a9365b539cfe0757dd747c2197d9fd4fe0364f',
    observedDate: '2026-12-18',
    environment:
      'Owned native floor-plan recovery now runs through authenticated loopback HTTP using the maintained API and shared RS256/JWKS authority. Authority/API ports are reserved before native admission, and an occupied original port refuses without a native claim or replacement port. Agent/admin genuine PNG preparation, image reads, removal and revoked-membership denial passed. An actual new Windows process using CurrentUser DPAPI preserved the original image and attachment receipt across two protected generations on the same API/JWKS ports, with no duplicate registration or attachment; the old bearer was refused. Full Next/browser restart and hosted/device launch remain open;59/97(61%),all14gates open,billingunchanged.',
  },
  privateOwnedNativeFloorPlanCore561: {
    path: 'docs/evidence/2026-12-18-recovery561.json',
    counts: null,
    commit: '19afdd2e54a70246d3a6267124a49f22b65011d7',
    observedDate: '2026-12-18',
    environment:
      'Protected owned native floor-plan core now resumes in an actual new Windows process using CurrentUser DPAPI. Exclusive encrypted run claims/stops bind original SQL/resource/worker identities; only actual retirement of the exact original supervisor/run and an independently idle worker permits a protected stop before SQL ownership release. Genuine supervised PNG output and original attachment receipts survived two graceful generations with no duplicate registration or attachment. Missing/stale/orphan history, wrong-run real retirement and uncertain worker state refuse. Local ownedSQL31, custody10, nativeAPI8, supervisor12, planner14 and formatting passed. Full HTTP/JWKS/Next/browser restart, devices and hosted launch remain open;59/97(61%),all14gates open,billingunchanged.',
  },
  privateOwnedFloorPlanRuntimeDatabase560: {
    path: 'docs/evidence/2026-12-18-recovery560.json',
    counts: null,
    commit: '52d81f83233106003f5a1076f7bc3098a7fa7af3',
    observedDate: '2026-12-18',
    environment:
      'Shared SQL and native processing services now support the owned floor-plan fixture without duplicating business logic. Owner verification shares the restricted API/media queue; stale handles refuse under a later owner login, and shutdown drains active transactions before releasing SQL ownership. A genuine supervised224,553-byte synthetic PNG produced a196,688-byte WebP; exact image bytes, IDs and registration/attachment receipts survived same-process SQL/resource reopen with no duplicate registration or attachment and no second supervisor. Original live retirement and idle worker were verified. The native test uses a disposable test key and direct role-isolated SQL, separately from real DPAPI SQL and signed fresh-native HTTP tests. Local ownedSQL22, pool7, nativeAPI8, planner14 and formatting passed; all8exact-sourceCIjobs passed. Protected native handoff and complete authority/Next/browser restart remain unverified.59/97(61%),all14gates open; billing unchanged.',
  },
  privateOwnedFloorPlanResourceAdmission559: {
    path: 'docs/evidence/2026-12-18-recovery559.json',
    counts: null,
    commit: '570f6df7fd00a49919f1f4e24597a514464190c5',
    observedDate: '2026-12-18',
    environment:
      'Original SQL-session admission now reauthenticates the exact floor-plan resources and checks current membership, assignment and draft facts before and after reading them. Only the original live handle can admit once; copied, proxy, closed and concurrent handles refuse. Blocked workers and journals stay unchanged. Revocation during an in-flight custody read refuses after the original resources reopen. SQL close waits for admitted reads and resource cleanup before releasing its ownership lock. This admission exports no worker, store, supervisor or launch permit. Local SQL/resource checks18, planner14 and formatting passed; all8exact-sourceCIjobs passed. Native containment, protected graceful handoff and full authority/Next/browser restart remain unverified. Completion stays59/97(61%); all14release gates remain open and billing stays disabled.',
  },
  privateOwnedFloorPlanSql558: {
    path: 'docs/evidence/2026-12-18-recovery558.json',
    counts: null,
    commit: '2fb1c05634938497377538339399bc8037a974c2',
    observedDate: '2026-12-18',
    environment:
      'The owned synthetic floor-plan database can now reopen under protected owner custody without reseeding it. A separate encrypted SQL identity pins the original database to the same owner, actor, instance, listing and resource digest. Resume requires the original PG_VERSION and immutable owner sentinel, checks current membership, assignment and adopted draft, and refuses missing, foreign, altered or concurrent state. A real new Windows process recovered the exact original SQL registration receipt without another registration. All 11 owned SQL checks, 10 existing resource custody checks, eight native floor API checks, 14 planner checks and formatting passed. All eight CI jobs passed, including all 10 portable SQL cases on Linux; the real DPAPI case is Windows-only. Existing browser profiles and both 20-minute deadlines remain. The new receipt test uses synthetic registration metadata and does not decode an image. The local compiled browser rehearsal was not rerun because available memory was below 2 GiB. Native containment admission and full authority/Next/browser replacement remain next. Completion stays at 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  privateFloorPlanResourceCustody557: {
    path: 'docs/evidence/2026-12-18-recovery557.json',
    counts: null,
    commit: '129767d0d3e59d7d0be979e2a52a8ac3be01f832',
    observedDate: '2026-12-18',
    environment:
      'Original floor-plan resource identities are now bound to the existing Windows-protected owner key in an exclusive encrypted capsule. Authentication pins the owner, tenant, actor, instance, listing, revision and original root. A genuinely new Windows process unlocked DPAPI custody and read the original committed receipt without changing retained files. All 10 focused custody checks, 19 existing custody/resource checks, 14 planner checks and formatting passed. Wrong scope or instance, copied or altered ciphertext, hardlinks, missing originals and duplicate enrollment are refused; uncertain workers remain blocked. All eight CI jobs passed for this source, including all nine portable custody cases on Linux. Linux media passed 249 tests with 26 Windows-only skips; admin passed 831 with four Windows-only skips, plus 60 UI and 36 reference checks. SDK 359 and PostgreSQL 75 also passed. Existing browser profiles and both 20-minute limits are preserved. The new custody check uses synthetic committed resource bytes and does not run a native decoder. Persisted SQL, current database authority, prior native containment and full application restart remain open. Completion stays at 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  privateFloorPlanNativeResources556: {
    path: 'docs/evidence/2026-12-18-recovery556.json',
    counts: null,
    commit: '394846e2e3ee1c684d51dc2d3a600d0fad081d08',
    observedDate: '2026-12-18',
    environment:
      'Original floor-plan byte receipts, journal intent and uncertain worker slots can now be reopened in a new Node process without changing files or minting launch authority. Fresh native preview creation uses the same five-store bundle and records its exact identities. Missing state, foreign bindings, altered identities, hardlinked markers and production configuration are refused; current empty-root, SQL-role, trusted executable and native retirement checks remain. Windows media275, focused resource9, native preview8 and planner14 passed. Real compiled agent/admin retry profiles each passed6groups; sealed recovery6, native image6 and signed SQL revocation10 also passed. All eight exact-source CI jobs passed, including Linux media249 plus26Windows-only skips (all9new resource groups executed),831core plus4Windows-only skips,60UI,36reference, SDK359 and PostgreSQL75. All prior browser profiles and both20-minute deadlines remain. Protected owner custody, persistent floor-plan SQL and full launcher replacement are still open; this resource-level process check is not full application recovery. Completion stays59/97(61%); all14launch gates remain open and billing stays disabled.',
  },
  privateFloorPlanExplicitRetry555: {
    path: 'docs/evidence/2026-12-18-recovery555.json',
    counts: null,
    commit: 'eae8a71c6807c336f4eecd19d49cd667aa6e4397',
    observedDate: '2026-12-18',
    environment:
      'Unsent floor-plan attachments can now be resumed with an explicit retry of the same saved request. The retry checks for an existing receipt first; a missing receipt never erases the original. Fresh authority, exact ciphertext, other pending requests and the existing server version/idempotency checks remain required. Real Windows Chrome profiles passed for agent and admin authors: encrypted export, actual tab closure, fresh-tab import, read-only missing-receipt check, one exact-operation retry, lost reply recovery and explicit removal. Each used one real supervised upload and two attachment writes including removal. Existing sealed recovery, native image and signed revocation profiles also passed. Windows 835 core and 60 UI tests, Linux 831 core plus four Windows-only skips, 60 UI and 36 reference integration tests, 22 focused floor-plan tests, planner14, build, formatting and all eight exact-source CI jobs passed. API request limits and both CI deadlines are unchanged. Full-process key custody, devices and launch acceptance remain open. Completion stays 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  privateFloorPlanSealedController554: {
    path: 'docs/evidence/2026-12-18-recovery554.json',
    counts: null,
    commit: '022791a4335f8aee5851919817bc8c5824115f90',
    observedDate: '2026-12-18',
    environment:
      'The floor-plan screen now uses encrypted recovery and a guarded preparation-to-attachment handoff. A real Windows Chrome rehearsal passed six checks using a supervised PNG upload and signed SQL attachment. Both first replies were lost; fresh documents recovered the exact results with only one upload and one attachment write. Encrypted download/import, saved image SHA and length, signed membership loss clearing the screen, and fresh authorized restoration were verified. The prior native image six-check and signed SQL revocation ten-check rehearsals also passed. Windows 830 core and 60 UI tests, Linux 826 core plus four Windows-only skips, 60 UI and 36 reference integration tests, 17 focused floor-plan tests, 14 planner tests, production build, formatting and all eight exact-source CI jobs passed. Existing profiles and both 20-minute limits remain intact. Explicit resume of an unapplied attachment, full launcher/key-custody restart, admin/removal rehearsal, physical devices and launch acceptance remain open. Completion stays 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  privateFloorPlanSealedOriginals553: {
    path: 'docs/evidence/2026-12-17-recovery553.json',
    counts: null,
    commit: 'a1d4dd2edfb1ba81308763b740e31f87854d5ac4',
    observedDate: '2026-12-17',
    environment:
      'Added encrypted recovery originals for floor-plan preparation and attachment, with strict phase/request matching and default-off current-access checks. Explicit legacy migration reads the encrypted copy back exactly before removing unchanged plaintext; denied access, cancellation, changed records and storage failure preserve the original. Every imported outcome needs a fresh authorized receipt GET, and retained ciphertext blocks competing edits. Eight new focused groups passed; Windows 821 core and 59 UI tests, Linux 817 core plus 4 Windows-only skips, 59 UI and 36 reference integration tests, 14 planner tests, production build, full formatting and all eight exact-source CI jobs passed. The initial Windows run had three failures during concurrent workloads; its log and the passing quieter rerun are retained. The mounted floor-plan screen and atomic phase handoff still need migration. Existing CI profiles and both 20-minute limits remain unchanged. Completion stays 59/97 (61%), all 14 launch gates open; billing disabled.',
  },
  privateFloorPlanSqlRevocation552: {
    path: 'docs/evidence/2026-12-17-recovery552.json',
    counts: null,
    commit: '2f0c1261125e7cb70e3043fb06f7bfe9a2472e2f',
    observedDate: '2026-12-17',
    environment:
      'Verified that delayed private floor-plan images are refused after current SQL membership changes. An owned local HTTP relay held genuine authorized image bytes while an owner-admin signed revocation committed. The BFF then returned HTTP 403 and the same author/reviewer document cleared before any lease denial, without a logout notification or late image insertion. Exact membership receipts and signed restoration were checked; fresh authorized views decoded the original image, with attachment/version unchanged and no browser business POST. The new Windows Chrome profile passed 10 checks; the previous six-check native image profile also passed. Linux core 809 plus 4 Windows-only skips, UI 59 and reference integration 36 and all eight exact-source CI jobs passed. Existing profiles and both 20-minute limits remain intact. Pending floor-plan originals still need sealed recovery migration; no physical-device/provider/whole05-7 acceptance. Completion stays 59/97 (61%); all 14 launch gates remain open and billing stays disabled.',
  },
  privateFloorPlanImages551: {
    path: 'docs/evidence/2026-12-17-recovery551.json',
    counts: null,
    commit: '2d7a835766de77f709672458bfbf4c9cf1c3bbf8',
    observedDate: '2026-12-17',
    environment:
      'Private floor plans now render for both author and reviewer through compiled Next, while preserving saved byte-count and SHA checks. The BFF supplies an exact count after checking stored bytes and current metadata; missing, conflicting, partial, encoded and corrupt images are refused. A denied image clears the private workspace. A Windows Chrome rehearsal passed six checks using a real synthetic PNG processed by the existing supervised worker, followed by signed SQL attachment and decoded author/reviewer images. Both views cleared and revoked image URLs on account notification; this is not SQL membership-revocation or physical-device evidence. Windows admin 813, Linux 809 plus four Windows-only skips, UI 59, reference 36 and all eight exact-source CI jobs passed. All prior browser/runtime profiles and both 20-minute limits are preserved. Completion stays 59 of 97 tasks (61%); all 14 launch gates remain open. Billing stays disabled.',
  },
  referenceStoredReviewImages550: {
    path: 'docs/evidence/2026-12-17-recovery550.json',
    counts: null,
    commit: 'e0d3e4561667e333b5e61f29828ed842d62438be',
    observedDate: '2026-12-17',
    environment:
      'Private review photos now render correctly through compiled Next, with exact bounded byte counts even when the framework removes Content-Length. Four real independently encoded synthetic images match SQL hashes in Chrome. Fresh approval and rejection survive lost replies, encrypted file import and full process replacement; exact historical GET recovery sends no second business request. Rejection text has verified native leave/stay protection. Current admin loss clears unsent fields and revokes all image URLs in the same document. Three new profiles passed 17 checks and four native dialogs on Windows and Linux. This is stored-byte delivery proof with seeded SQL provenance; native upload and supervised worker admission remain unverified. Windows admin 811, Linux 807 plus four Windows-only skips, UI 59, reference 36 and all eight exact-source CI jobs passed. All earlier moderation/runtime profiles and both 20-minute bounds remain intact. Completion stays 59 of 97 tasks (61%); all 14 launch gates remain open. Billing stays disabled.',
  },
  referenceUnsentDeparture549: {
    path: 'docs/evidence/2026-12-17-recovery549.json',
    counts: null,
    commit: 'de5a9edfa4e4b2519a02d96024fe3789296800d1',
    observedDate: '2026-12-17',
    environment:
      'All eight exact-source CI49988917309 jobs passed. Native unsent departure warnings now cover all reference property fields/location/amenity selections and moderation acknowledgement/rejection text. Reversion restores the clean baseline; verified saved results settle edits; current denial unmount clears private state and warning without unsent plaintext storage. Four actual native Chrome profiles28checks/30beforeunload dialogs passed on Windows DPAPI and Linux disposable wrapping for admin/assigned-agent reference editing and author acknowledgement. Cancel/confirm cross-document link/reload/departure, exact field/reference reversion, no POST/unchanged SQL and membership denial/clean restoration verified. Fresh reviewer rejection reason with real image bytes and arbitrary SPA/history interception remain unverified. Windows807core/59UI,Linux803plus4Windows-only skips/59UI,reference36,SDK359,allprior moderationUI5/28 and process4/27/runtime profiles/PostgreSQL75 preserved; both20-minute bounds unchanged. No provider/native-device/crash/operator/cutover or whole05-7 acceptance.',
  },
  referenceTransitionProcess548: {
    path: 'docs/evidence/2026-12-17-recovery548.json',
    counts: null,
    commit: '030b1b94e07ace56a319bd6eeef501594da337b0',
    observedDate: '2026-12-17',
    environment:
      'All eight exact-source CI49947335272 jobs passed. Four actual encrypted moderation recovery profiles27checks passed on Windows DPAPI and Linux disposable wrapping, after actual tab closure/file import and full launcher/Next/API/JWKS/file-backed SQL replacement. Current SQL membership and agent assignment denial/restoration preserve ciphertext, immutable receipts, revision attributes and committed public pointer; exact historical recovery sends no second executor POST. Explicit owned transition marker refuses missing/foreign profiles and never reseeds on resume. Mounted default-off saved-snapshot GET checks no-store, forged actor and POST refusal. Windows805core/59UI, Linux801plus4Windows-only skips/59UI, reference36, SDK359 and all prior moderation5/28/runtime profiles/PostgreSQL75 preserved. Both20-minute job bounds unchanged. Fresh reviewer real image bytes, refusal-proof persistence, unsent-edit navigation, provider/native/crash/operator/cutover and whole05-7 remain open.',
  },
  referenceTransitionUi547: {
    path: 'docs/evidence/2026-12-17-recovery547.json',
    counts: null,
    commit: 'edd12eee8cda78a8b4881cddcfa0993d6fd3d700',
    observedDate: '2026-12-17',
    environment:
      'All eight exact-source CI49935620522 jobs passed. Author/reviewer consumers use encrypted originals, complete readback, exact receipt recovery, explicit identical replay, authenticated refusal settlement and file controls. Raw moderation/catalogue denials clear before parse; reviewer loader checks stable currentadmin lease. Explicit legacy refused migration preserves intent for recheck without promoting old flags to proof. Five actual compiled Next/signed API/JWKS/PGlite browser profiles28checks passed on Windows and Linux: fresh admin/agent withdrawal; reviewer encrypted-file import and explicit approval/rejection replay with lost reply/reload/exact receipt; imported stale refusal explicit settlement preserving a competing saved result. Reviewer profiles do not establish fresh approval with real image bytes. Windows801core/59UI, Linux797plus4Windows-only skips/59UI, reference36 and SDK359 passed. All previous profiles and PostgreSQL75 preserved; runtime1042.032118seconds within unchanged20minutes. Separate bounded20-minute browser job gates verify. Full moderation tab/process transfer, proof-file persistence, fresh reviewer images and unsent navigation remain open. No provider/native/crash/operator/cutover or whole05-7 acceptance.',
  },
  referenceTransitionRefusal546: {
    path: 'docs/evidence/2026-12-16-recovery546.json',
    counts: null,
    commit: 'bf8601a3b9ece4a5d221d1886638d6157ae9597c',
    observedDate: '2026-12-16',
    environment:
      'All seven exact-source CI49890244906 jobs passed. Server-authenticated exact-original refusal proof and explicit fresh-authorized settlement verified by six focused groups and five signed API/SQL journeys. Full decrypted original checked before dispatch; malformed/server/lost/denied replies retain ciphertext. Later applied receipt prevents negative release; settlement sends no business transition POST. Windows797core/59UI, Linux793plus4Windows-only skips/59UI, reference36 and SDK359 passed. All prior browser profiles and PostgreSQL75 preserved; runtime1045.236252seconds within unchanged20-minute deadline. Mechanism only: moderation UI, legacy-refused recheck, refusal-proof file persistence, new moderation browser/process and unsent navigation remain open. No durable SQL negative tombstone or global concurrent-device exclusion claimed. No provider/native/crash/operator/cutover acceptance.',
  },
  referenceTransitionFoundation545: {
    path: 'docs/evidence/2026-12-16-recovery545.json',
    counts: null,
    commit: '874b79829003a200ec73b7113e826ac5a760fdda',
    observedDate: '2026-12-16',
    environment:
      'All seven exact-source CI49875869179 jobs passed. Encrypted reference-transition foundation binds exact author/reviewer purpose, action, revision, complete historical review/private reason/photo metadata and selected catalogue. Default-off BFF checks current stable role, historical catalogue, listing access, existing revision protocol and final lease before private disclosure. Eight focused groups and four signed HTTP/SQL journeys verify approval, rejection, withdrawal and resubmission, lost applied replies and exact historical receipt release without duplicate decisions. Outstanding legacy migration requires full encrypted readback; known legacy refusals remain preserved for separate settlement. Windows791core/59UI, Linux787+4Windows-only skips/59UI, reference31 and SDK359 passed. Existing draft4/30+ephemeral4/20, creation4/30, successor4/30, ordinary4/32, settings10 and PostgreSQL75 preserved within unchanged20-minute deadline. Moderation UI/browser/process port, known-refusal settlement, unsent navigation and whole05-7 remain open. No provider/native/crash/operator/cutover acceptance.',
  },
  referenceDraftProcess544: {
    path: 'docs/evidence/2026-12-16-recovery544.json',
    counts: null,
    commit: '34f0c7b924798f9037298150108da6bc888df0bf',
    observedDate: '2026-12-16',
    environment:
      'All seven exact-source CI49836001292 jobs passed. Four actual admin/agent new/legacy draft browser profiles30groups on Windows DPAPI and30on Linux disposable wrapping verify encrypted file transfer after actual tab closure and replacement launcher/Next/signed API/JWKS/file-backed SQL processes under stable custody. Catalogue2 historical originals survive current3; current SQL membership and agent-assignment denial/restoration preserve immutable receipts and recovery sends no additional draft POST. Known legacy plaintext is removed only after encrypted readback. Distinct bounded marker refuses missing/ordinary/cross-profile/reseed/partial adoption; new signed process suite4 and local creation/launcher regression9 passed. Windows783core/59UI, Linux779+4Windows-only skips/59UI, signed reference27 and SDK359 passed. Previous ephemeral draft4/20, creation4/30, successor4/30, ordinary4/32, settings10 and PostgreSQL75 preserved. Runtime1096.180156seconds within unchanged20-minute deadline. Moderation consumers, unsent navigation, provider/native/crash/operator and whole05-7 remain open.',
  },
  referenceDraftBrowser543: {
    path: 'docs/evidence/2026-12-16-recovery543.json',
    counts: null,
    commit: 'cc37a0bb06466dd5fa74e0275e9fbbfd44b2f641',
    observedDate: '2026-12-16',
    environment:
      'All seven exact-source CI49823811652 jobs passed. Draft editor uses encrypted retention/readback, explicit legacy migration, raw401/403 clearing and file controls; new review stays in memory. Four actual admin/agent new/legacy browser profiles20groups on Windows and four20groups in Linux verify lost applied reply, exact reload/download/import after actual tab closure and exact receipt release without another draft POST, using the same running Next/API/JWKS/ephemeral PGlite. Browser legacy catalogue2/current2; evolved-catalogue and missing-current cases are separate reader/foundation proofs. Windows782core/59UI, Linux778+4Windows-only skips, signed reference27 and SDK359 passed. All262controlled cases and prior creation4/30, successor4/30, ordinary4/32, settings10 and PostgreSQL75 preserved within unchanged20-minute deadline. Draft durable full-process/revocation, moderation consumers, unsent navigation, provider/native/crash and whole05-7 remain open.',
  },
  referenceDraftFoundation542: {
    path: 'docs/evidence/2026-12-16-recovery542.json',
    counts: null,
    commit: '2b8cc46746e235da7f123557000d28eebef8e2bb',
    observedDate: '2026-12-16',
    environment:
      'All seven exact-source CI49765842116 jobs passed. Reference-draft encrypted-original foundation preserves exact historical private facts, revision and expected version; explicit legacy migration verifies complete decrypted readback before plaintext removal, exact receipt release and actor-scoped competing-write barriers. Focused12, signed admin/agent2 and canonical reference27 passed. Windows admin777 and Linux773+4Windows-only skips, UI58 and SDK359 passed. All262controlled cases and existing creation4/30, successor4/30, ordinary4/32, settings10 and PostgreSQL75 preserved within unchanged20-minute runtime deadline. Draft editor and moderation consumer ports, new draft browser/file/full-process proof, unsent navigation and provider/native/crash acceptance remain open.',
  },
  referenceCreationBrowser541: {
    path: 'docs/evidence/2026-12-16-recovery541.json',
    counts: null,
    commit: 'aa95bfb561db55a66f48c8ebab7c44412fb9de01',
    observedDate: '2026-12-16',
    environment:
      'All seven CI49755229530 jobs passed. Four actual admin/agent new/legacy creation browser profiles30groups on Windows DPAPI and four30groups in Linux disposable wrapping verify encrypted file transfer after actual tab closure and replacement launcher/Next/signed API/JWKS/file-backed SQL processes under stable custody. Current membership and agent assignment loss deny private rendering; restored authority reads exact catalogue2 composite receipts under current3 without another creation POST. Legacy migration removes only verified known plaintext; new review stays in memory. Two local successor regressions15groups, all262controlled cases, successor4/30, ordinary4/32, settings10 and PostgreSQL75 preserved. Canonical SDK coverage guard,359 SDK reports, Linux761core+4Windows-only skips/58UI passed. Unsent navigation and remaining draft/moderation consumers, provider/native/crash and whole05-7 stay open.',
  },
  referenceCreationOwnedLedger540: {
    path: 'docs/evidence/2026-12-12-recovery540.json',
    counts: null,
    commit: 'ccd324755d78c3e5a193275af8ca5569a4b2e8aa',
    observedDate: '2026-12-12',
    environment:
      'All seven CI48890609332 jobs passed. Four new owned creation reports run on Windows and Linux: actual absent target, one committed creation and lost reply, catalogue2 historical receipt while3 current, replacement signed API/JWKS/file-backed SQL processes, current membership and agent assignment denial/restoration, immutable creation history/public pointers and zero recovery POSTs. Fail-closed resume refuses missing/ordinary/cross-profile/partial ledgers and never repairs the missing access function. Seven local focused reports and359 canonical SDK reports including9 restored floor-plan reports passed. Existing262controlled browser cases and successor/ordinary/settings/PostgreSQL profiles preserved. New encrypted-file/fresh-Next/browser creation, provider/native and whole05-7 remain unverified.',
  },
  referenceCreationAccess539: {
    path: 'docs/evidence/2026-12-12-reference539.json',
    counts: null,
    commit: '7a5e4da1909c23e3c18e22da14cc359fa8c4dc30',
    observedDate: '2026-12-12',
    environment:
      'All seven CI48885180007 jobs passed. Windows764 core reports/zero skips/58 UI; Linux760 core reports plus4 Windows-only skips/58 UI. Candidate-only authoritative GET access decision checks current SQL membership/role, operation requester/target and existing assignment while supporting absent targets. No generic404 fallback, existence flag, reservation or write permission. SQL matrix, signed GET-only/default-off/no-write route, strict SDK/domain scope/accessor/canonical-ID checks and two signed admin/agent creation BFF/HTTP/SQL journeys passed. Persistent creation and SQL-backed reassignment browser proof remain open.',
  },
  referenceCreationAccessBrowser539: {
    path: 'docs/evidence/2026-12-12-reference539-browser.json',
    counts: null,
    commit: '7a5e4da1909c23e3c18e22da14cc359fa8c4dc30',
    observedDate: '2026-12-12',
    environment:
      '262 controlled compiled-Next browser cases preserve all261 prior plus1 actual-BFF resource-refusal/explicit-retry case. A controlled current-access refusal prevents original rendering and preserves exact ciphertext; a fresh allowed decision restores the same original without a creation/replay request. Existing successor four SQL profiles30 groups, ordinary four profiles32 groups, settings10 and PostgreSQL75 reran in exact-source CI. This controlled refusal is separate from an actual SQL reassignment/process creation profile; no provider/native or whole-cache acceptance.',
  },
  referenceCreationCleanup538: {
    path: 'docs/evidence/2026-12-11-reference538.json',
    counts: null,
    commit: 'f3aa40d003b2ec3e696083f4b5c304d0b5c338e1',
    observedDate: '2026-12-11',
    environment:
      'All seven CI48839053908 jobs passed; Windows764 core reports/zero skips/58 UI; Linux760 core reports plus4 Windows-only skips/58 UI. A red browser assertion reproduced the prior compiled target-only cleanup window. The verified callback now retires only matching target metadata after an exact composite receipt and before ciphertext release. Competing metadata leaves both records recoverable. No persistent creation process, current resource reassignment or provider/native acceptance.',
  },
  referenceCreationCleanupBrowser538: {
    path: 'docs/evidence/2026-12-11-reference538-browser.json',
    counts: null,
    commit: 'f3aa40d003b2ec3e696083f4b5c304d0b5c338e1',
    observedDate: '2026-12-11',
    environment:
      '261 controlled compiled-Next browser cases preserve all259 prior plus2 cleanup cases. Reload and review after exact confirmation send no duplicate; an explicit next send uses fresh listing and operation IDs. Competing target metadata inserted during a held success preserves ciphertext plus the competing record. Final reload waits for a new complete document; initial fixture timing failure remains preserved. Existing signed admin/agent SQL journeys and successor/ordinary/settings/PostgreSQL regressions passed in exact-source CI. Not complete private-cache or launch acceptance.',
  },
  referenceCreationScreen537: {
    path: 'docs/evidence/2026-12-11-reference537.json',
    counts: null,
    commit: '62f10bff48566f9b66c54792bff393732833830d',
    observedDate: '2026-12-11',
    environment:
      'All seven CI48833406270 jobs passed. Windows764 core reports/zero skips/58 UI; Linux760 core reports plus4 Windows-only skips/58 UI. Distinct complete creation command and historical catalogue sealed kind, non-allocating canonical legacy migration, memory-only review and verified encrypted readback before dispatch. Two actual signed HTTP/disposable SQL creation journeys for admin and agent recover a committed lost reply by exact composite GET without a duplicate POST. Not persistent creation process or current post-creation resource-reassignment acceptance.',
  },
  referenceCreationBrowser537: {
    path: 'docs/evidence/2026-12-11-reference537-browser.json',
    counts: null,
    commit: '62f10bff48566f9b66c54792bff393732833830d',
    observedDate: '2026-12-11',
    environment:
      '259 controlled compiled-Next browser cases preserve all249 prior plus10 creation migration, actual encrypted download/closed-tab import, cancellation, competing-original preservation, current actor/company refusal, review-before-send and exact GET release cases. Synthetic intercepted authority with separately identified actual-wire checks. Existing successor four SQL profiles30 groups, ordinary four profiles32 groups, settings10 and PostgreSQL75 rerun in exact-source CI; none implies creation persistent-process or provider/native proof.',
  },
  referenceRestart536: {
    path: 'docs/evidence/2026-12-11-reference536.json',
    counts: null,
    commit: '8e39d627150e20ae8c6123523ab15cfd307cabed',
    observedDate: '2026-12-11',
    environment:
      'All seven CI48779075230 jobs passed; Windows755 core reports/zero skips/57 UI; Linux751 core reports plus4 Windows-only skips/57 UI. Explicit owned reference candidate install/resume guards, four real local DPAPI profiles and four Linux disposable-wrapping profiles each pass30 assertion groups. Complete graceful launcher (signed API/JWKS/embedded PGlite) and separate Next replacement; no provider/native/crash acceptance.',
  },
  referenceRestartBrowser536: {
    path: 'docs/evidence/2026-12-11-reference536-browser.json',
    counts: null,
    commit: '8e39d627150e20ae8c6123523ab15cfd307cabed',
    observedDate: '2026-12-11',
    environment:
      'Four unproxied compiled-Next/signed API/file-backed PGlite browser profiles: admin/agent and new/legacy originals,30 assertion groups. Actual encrypted download, tab closure/import, historical2 while current3, fresh processes, current membership and agent assignment denials, exact composite GET release without another business POST. Legacy setup explicitly simulates the previous plaintext client before replacement migration. Windows proof separately identifies CurrentUser DPAPI; Linux wrapping is disposable only. Existing249 controlled cases and ordinary SQL profiles are regression evidence, not complete cache acceptance.',
  },
  referenceScreen535: {
    path: 'docs/evidence/2026-12-11-reference535.json',
    counts: null,
    commit: '8fa4ecce8e37737c42833cb99312225fb7378e90',
    observedDate: '2026-12-11',
    environment:
      'All seven CI48770349285 jobs passed; Windows752 core reports/57 UI, Linux748 core reports plus4 Windows-only skips/57 UI. Two signed loopback HTTP/disposable SQL reference author journeys cover admin and agent. Full encrypted readback precedes screen dispatch; historical originals, explicit migration and exact composite GET release verified. Reference persistent process restart, provider/native and remaining consumers stay open.',
  },
  referenceBrowser535: {
    path: 'docs/evidence/2026-12-11-reference535-browser.json',
    counts: null,
    commit: '8fa4ecce8e37737c42833cb99312225fb7378e90',
    observedDate: '2026-12-11',
    environment:
      '249 controlled compiled-Next browser cases preserve236 prior cases and add13 reference cases: encrypted migration, actual ciphertext download/import, cancellation, authority change, reviewed send/readback, exact GET release and verified cross-listing return. Controlled synthetic HTTP authority and real BFF cryptography; no reference SQL browser/process-restart, provider or native claim.',
  },
  referenceRecovery534: {
    path: 'docs/evidence/2026-12-06-reference534.json',
    counts: null,
    commit: '6501c5f9050262702c619c96425a7a7250f67930',
    observedDate: '2026-12-06',
    environment:
      'All seven CI47589204942 jobs passed; Windows748admin0skip/56UI, Linux744admin+4Windows-only skips/56UI. Seven new groups verify distinct sealed reference command/catalogue and explicit canonical migration. Existing236 controlled browser cases and four ordinary allocation SQL browser profiles32 assertions rerun. Reference screen/persistent restart/provider/native remain open.',
  },
  referenceSignedHttp534: {
    path: 'docs/evidence/2026-12-06-reference534-signed-http.json',
    counts: null,
    commit: '6501c5f9050262702c619c96425a7a7250f67930',
    observedDate: '2026-12-06',
    environment:
      'One actual signed loopback HTTP/disposable SQL reference journey via compiled BFF handler/client. Historical1 while current2 migration, committed malformed reply, fresh store and exact GET composite release without extra writes. Admin role only. Not a compiled Next reference browser or persistent process restart.',
  },
  privateBrowser533: {
    path: 'docs/evidence/2026-12-05-recovery533-browser.json',
    counts: null,
    commit: '64c7ff521ab9a1582d1fc6afbbb7998675c6223d',
    observedDate: '2026-12-05',
    environment:
      '236 controlled compiled-browser cases preserve227 prior cases and add9 cross-listing and competing-original recovery cases. Current BFF authority, cancellation, logout and ciphertext replacement are covered; no provider/native or full private-cache acceptance.',
  },
  privateAllocation533: {
    path: 'docs/evidence/2026-12-05-recovery533.json',
    counts: null,
    commit: '64c7ff521ab9a1582d1fc6afbbb7998675c6223d',
    observedDate: '2026-12-05',
    environment:
      'All seven CI jobs47563783798 passed. Windows741admin/0skip/56UI; Linux737admin with4 Windows-only skips/56UI. Two modified Windows DPAPI successor profiles19 assertions; four Linux unproxied signed SQL-backed profiles32 assertions. Separate settings browser10/PostgreSQL75. Initial fixture timing failure retained; production lease bound unchanged. Whole05-7 and all14 gates remain open.',
  },
  privateBrowser532: {
    path: 'docs/evidence/2026-12-05-recovery532-browser.json',
    counts: null,
    commit: 'b8c6930e5ae6fd53e1be1e9939c60220e8294927',
    observedDate: '2026-12-05',
    environment:
      '227 compiled browser lifecycle cases preserve all209 prior cases and add18 ordinary allocation migration/file cases. Real BFF encryption with controlled synthetic HTTP authority. No managed-provider/native or full private-cache acceptance.',
  },
  privateMigration532: {
    path: 'docs/evidence/2026-12-05-recovery532.json',
    counts: null,
    commit: 'b8c6930e5ae6fd53e1be1e9939c60220e8294927',
    observedDate: '2026-12-05',
    environment:
      'Exact-source seven-job CI, ordinary owned synthetic migration/readback and current-scope recovery. Four unproxied signed SQL-backed UI profiles on Windows DPAPI and four on Linux disposable wrapping,26 assertions per platform. Windows741admin; Linux737+4Windows-only skips;56 UI. Unknown/foreign/competing records preserved; other legacy consumers and whole AC-004 remain open.',
  },
  privateBrowser530: {
    path: 'docs/evidence/2026-12-05-recovery530-browser.json',
    counts: null,
    commit: 'fe2cfb2167d5e8471934d4453f1a73de9ca75b04',
    observedDate: '2026-12-05',
    environment:
      '209 compiled browser lifecycle cases across shared recovery consumers, including 48 cancellation, competing-original and current HTTP authority cases. Controlled synthetic authority with real BFF encryption; not provider/native/Windows closed-tab or legacy migration acceptance.',
  },
  privateProof530: {
    path: 'docs/evidence/2026-12-05-recovery530.json',
    counts: null,
    commit: 'fe2cfb2167d5e8471934d4453f1a73de9ca75b04',
    observedDate: '2026-12-05',
    environment:
      'Exact-source seven-job CI proof separately identifies unproxied settings SQL browser10 and PostgreSQL75. Windows727 admin passed; Linux723 passed with4 Windows-only skips. Counts overlap; AC-004 remains open.',
  },
  privateBrowser483: {
    path: 'docs/evidence/2026-11-22-deletion483-browser.json',
    counts: null,
    commit: commits.private483,
    observedDate: '2026-11-22',
    environment:
      'Actual Chrome158 production clients and real Node BFF encryption against owned HTTP authority fixtures:94 workflows/3 separate production-route HTTP smoke checks. Private lifetime/logout/expiry and retained-original coverage includes settings/report and deletion triage/returns/privacy. No full browser-to-SQL, provider, device, stable custody or complete cache/history acceptance.',
  },
  privateReviewer483: {
    path: 'docs/evidence/2026-11-22-deletion483-composed.txt',
    counts: [1],
    commit: commits.private483,
    observedDate: '2026-11-22',
    environment:
      'Signed RS256/API/BFF/disposable PGlite journey recovers three committed lost write replies, binds complete reviewer originals and denies privacy designation removal while ordinary admin membership remains. Not physical-device/hosted-provider acceptance.',
  },

  adminModeration325: {
    path: 'docs/evidence/audit325-maintained4.txt',
    counts: [20],
    environment:
      'Fresh domain, API and SDK builds. Signed maintained v2 draft save, submission and both decisions verify exact attribution, denial without mutation, stale decision and public snapshot outcomes.',
    commit: 'c34f18fddd66cdc8f935f9ed7674e18800e4d4bb',
    observedDate: '2026-11-04',
  },
  adminCommands323: {
    path: 'docs/evidence/audit323-maintained5.txt',
    counts: [19],
    environment:
      'Fresh domain, API and SDK builds with seven new signed HTTP command scenarios. Settings approval and both listing control kinds verify attribution, replay, permission denials and rollback after audit insertion failure. Disposable PostgreSQL-compatible fixture.',
    commit: '28cf23b37209eb191f017db2cd561487904f14ca',
    observedDate: '2026-11-03',
  },
  adminAuditScreen321: {
    path: 'docs/evidence/audit321-maintained4.txt',
    counts: [6, 2],
    environment:
      'Fresh domain/API/SDK builds/admin compile. Server3/signed RS256-JWKS-HTTP loader integration3/SSR2, overlapping fulladmin. Original26-event traversal/filter/revocation and positive foreign-history second company; exact host/authority/production/default-off fences. Actual browser separately recorded. No every-action/native/device/hosted production acceptance.',
    commit: 'ec3a4cb298c4623284fc9fc0d725a614300b218d',
    observedDate: '2026-11-03',
  },
  adminAuditDatabase321: {
    path: 'docs/evidence/audit321-database-full.txt',
    counts: [411],
    environment:
      'Full maintained database suite including command receipts/audit/original/replay/denial and least-privilege catalogue checks. Disposable PGlite; no hosted race/snapshot/load or every reachable UI dispatcher coverage claim.',
    commit: 'ec3a4cb298c4623284fc9fc0d725a614300b218d',
    observedDate: '2026-11-03',
  },
  adminAuditAdmin321: {
    path: 'docs/evidence/audit321-admin-final6.txt',
    counts: [530, 48],
    environment:
      'Entire maintained admin server530 and SSR48 after final page-size selector correction. Overlaps focused5; no device/provider/global Back cache acceptance.',
    commit: 'ec3a4cb298c4623284fc9fc0d725a614300b218d',
    observedDate: '2026-11-03',
  },
  adminAuditBuild321: {
    path: 'docs/evidence/audit321-admin-final-build5.txt',
    counts: null,
    environment:
      'Final Next16.4.2 full admin production build and TypeScript includes dynamic/audit. Page and API remain explicitly synthetic development-only; generated next-env restored. No production activation or native device claim.',
    commit: 'ec3a4cb298c4623284fc9fc0d725a614300b218d',
    observedDate: '2026-11-03',
  },
  adminAudit319: {
    path: 'docs/evidence/audit319-maintained4.txt',
    counts: [12],
    environment:
      'Fresh domain/API/SDK builds and focused domain2/API3/SDK3/signed RS256-JWKS-HTTP restricted SQL1/database3. Actual settings command/replay yields one event; current role/company/foreign/signature/audience denials and no-store bounded strict cancellation. Isolated/default-off, no UI/production/all-actions acceptance.',
    commit: 'f8c214b13f716e8e5a58718b3580f5577c62ddb2',
    observedDate: '2026-11-03',
  },
  adminAuditDomain319: {
    path: 'docs/evidence/audit319-domain-full.txt',
    counts: [356],
    environment:
      'Entire maintained domain suite, includes new2 audit contracts; overlaps focused12.',
    commit: 'f8c214b13f716e8e5a58718b3580f5577c62ddb2',
    observedDate: '2026-11-03',
  },
  adminAuditApi319: {
    path: 'docs/evidence/audit319-api-full.txt',
    counts: [363],
    environment:
      'Entire maintained compiled API suite, includes new3 audit boundaries; overlaps focused12.',
    commit: 'f8c214b13f716e8e5a58718b3580f5577c62ddb2',
    observedDate: '2026-11-03',
  },
  adminAuditSdk319: {
    path: 'docs/evidence/audit319-sdk-full5.txt',
    counts: [346],
    environment:
      'Entire maintained shared SDK suite, new3 audit checks registered in normal npm test. Includes bounded no-store duplicate/foreign refusal and stalled/late cancellation; overlaps focused12.',
    commit: 'f8c214b13f716e8e5a58718b3580f5577c62ddb2',
    observedDate: '2026-11-03',
  },
  adminAudit317: {
    path: 'docs/evidence/audit317-database.txt',
    counts: [3],
    environment:
      'Isolated metadata SQL candidate in disposable maintained-migration PGlite; restricted runtime current admin/company authority, cursor and bigint projection, private payload exclusion, append-only denials. Seeded audit events, not every command or signed HTTP/UI/production acceptance.08-7 remains open.',
    commit: 'dfb81fce71c421eb9615b92034bc624b2c8295e2',
    observedDate: '2026-11-03',
  },
  customerMaintain315: {
    path: 'docs/evidence/customer315-maintained10.txt',
    counts: [13],
    environment:
      'Maintained fresh domain/API/SDK builds, web compile, customer session7/browser contract4/owned signed preview2. Counts overlap full web127. Exact Host adapter, session/CSRF/expiry/original-retention and deliberate same-op retry, stale generation/decoder and positive foreign saved fixture. No provider/device/global logout acceptance.',
    commit: '54d292a25aeec670838d64293204e39e3724a526',
    observedDate: '2026-11-03',
  },
  customerWeb315: {
    path: 'docs/evidence/customer315-web-full7.txt',
    counts: [127],
    environment:
      'Entire maintained public web suite including11 customer session/browser checks. Real browser proof separately dated; no native device or real identity provider.',
    commit: '54d292a25aeec670838d64293204e39e3724a526',
    observedDate: '2026-11-03',
  },
  customerBuild315: {
    path: 'docs/evidence/customer315-web-build8.txt',
    counts: null,
    environment:
      'Full Next16.4.2 web production build and TypeScript, includes account and customer route. Synthetic accounts remain default-off and production-unavailable; no deployment activation.',
    commit: '54d292a25aeec670838d64293204e39e3724a526',
    observedDate: '2026-11-03',
  },
  customerBrowser315: {
    path: 'docs/evidence/2026-11-03-customer-account-acceptance.md',
    counts: null,
    environment:
      'Actual local customer browser sign-in, lost committed save/reload/original recovery, exact price, unavailable removal, A/B separation, cross-tab logout/revocation clearing and SampleHomes empty with positive foreign fixture. Desktop1280 only; requested390 override did not apply and was reset. No physical/native/narrow/provider/operator/hosted gate.',
    commit: '54d292a25aeec670838d64293204e39e3724a526',
    observedDate: '2026-11-03',
  },

  customerSigned313: {
    path: 'docs/evidence/customer313-maintained4.txt',
    counts: [9],
    environment:
      'Maintained fresh-build customer composition: signed RS256/JWKS/HTTP/shared SDK/restricted SQL3, API boundaries2, SDK4. Lost/malformed committed reply→uncertain→GET of original, trace POST/GET only; both companies/current membership, signature/authority/default-off/production refusals. No customer browser/session/cache/provider/device/hosted race.',
    commit: '02cf28c5788dbda08c06355869a7c76a7f5160be',
    observedDate: '2026-11-03',
  },
  customerApi313: {
    path: 'docs/evidence/customer313-api-full.txt',
    counts: [360],
    environment:
      'Full maintained compiled API suite after default-off customer handler integration. Includes customer boundary checks, not customer UI/provider deployment.',
    commit: '02cf28c5788dbda08c06355869a7c76a7f5160be',
    observedDate: '2026-11-03',
  },
  customerSdk313: {
    path: 'docs/evidence/customer313-sdk-full.txt',
    counts: [343],
    environment:
      'Full maintained shared SDK suite including new customer file4 checks. Scope binding, no-store/omit/redirect-error, bounded stalled-body/late-response cancellation and no automatic retry. Focused checks overlap; no actual browser cache/logout proof.',
    commit: '02cf28c5788dbda08c06355869a7c76a7f5160be',
    observedDate: '2026-11-03',
  },

  customerDomain311: {
    path: 'docs/evidence/customer311-domain-full.txt',
    counts: [354],
    environment:
      'Full shared domain suite with strict customer favourite command/account/state/receipt/page contracts. Four focused checks overlap.',
    commit: '6fa76114b7b3de36e8896a5b98bd45ec2dc2be25',
    observedDate: '2026-11-03',
  },
  customerSql311: {
    path: 'docs/evidence/customer311-focused5.txt',
    counts: [9],
    environment:
      'Local restricted SQL5 and shared contracts4. Current customer/tenant isolation,100 quota, versioned originals, dynamic availability/removal, snapshot export into fresh engine and forced receipt rollback. No signed HTTP/UI/cache/provider/hosted race or on-disk crash pass.',
    commit: '6fa76114b7b3de36e8896a5b98bd45ec2dc2be25',
    observedDate: '2026-11-03',
  },

  secondBrand309: {
    path: 'docs/evidence/brand309-final3.txt',
    counts: [3],
    environment:
      'Maintained local signed two-company synthetic composition and Expo configuration. Capture-only notification records; no provider/native device/hosted launch.',
    commit: 'c1aa64dbffa2f9766a1befc61aa154aecc62325b',
    observedDate: '2026-11-03',
  },
  secondBrandBrowser309: {
    path: 'docs/evidence/2026-11-03-second-brand-acceptance.md',
    counts: null,
    environment:
      'Actual local browser DOM identity/contact/stock/foreign unavailable proof. Screenshot API unavailable; no visual/device pass.',
    commit: 'c1aa64dbffa2f9766a1befc61aa154aecc62325b',
    observedDate: '2026-11-03',
  },

  floorRequest307: {
    path: 'docs/evidence/floor307-media-full.txt',
    counts: [218],
    commit: '2ca53233aae60518cab1f96b07ad54f07a55fafe',
    observedDate: '2026-11-03',
    environment:
      'Full maintained media after separate immutable floor-plan intent/source facade. Real durable close/reopen, exact binding/bytes/receipts, lost source acknowledgement read recovery/no retry and missing source/no repair, descriptor/snapshot/singleflight/close checks. Focused5 overlaps. Local metadata/storage only; no current authorization, worker permit, SQL attachment or end-to-end photo-count acceptance.',
  },
  floorWorker305: {
    path: 'docs/evidence/floor305-media-full.txt',
    counts: [213],
    commit: 'bd482c2a81eec6963774758c2a72f8d89cb7cd7a',
    observedDate: '2026-11-03',
    environment:
      'Full maintained media suite after fixed floor-plan worker/shared bounded file I/O and separate lossless byte readback. Includes actual owned Windows child success/extra role argument exit1, empty-job barrier, real line pixels, photo-manifest boundary rejection. Focused8 overlaps; no application floor-plan admission/attachment/UI or production sandbox claim.',
  },
  floorMedia302: {
    path: 'docs/evidence/floor302-media-full.txt',
    counts: [210],
    commit: 'fabdf7ea063824a9d96451457e104cbfa3c0e986',
    observedDate: '2026-11-03',
    environment:
      'Full maintained media suite after shared fixed-role codec refactor; new lossless raster floor-plan tests overlap. No connected floor-plan processing/attachment/UI claim.',
  },
  videoSuccessor302: {
    path: 'docs/evidence/video302-successor-sql.txt',
    counts: [2],
    commit: 'fabdf7ea063824a9d96451457e104cbfa3c0e986',
    observedDate: '2026-11-03',
    environment:
      'Restricted sequential PGlite: guarded successor does not copy private video; private null preserves prior public video until successor approval; newly approved null removes current public video while old immutable capture remains. No new browser/hosted race pass.',
  },
  approvedVideoDomain294: {
    path: 'docs/evidence/video294-domain-full.txt',
    counts: [350],
    commit: 'f1ef5db7ea58c455885c046e84cad69a5069b980',
    observedDate: '2026-11-03',
    environment: 'Full shared domain, including strict approved public video projection.',
  },
  approvedVideoSdk294: {
    path: 'docs/evidence/video294-sdk-full2.txt',
    counts: [339],
    commit: 'f1ef5db7ea58c455885c046e84cad69a5069b980',
    observedDate: '2026-11-03',
    environment:
      'Full maintained SDK including anonymous video/no authority/no-store/target/version response checks.',
  },
  approvedVideoApi294: {
    path: 'docs/evidence/video294-api-full.txt',
    counts: [358],
    commit: 'f1ef5db7ea58c455885c046e84cad69a5069b980',
    observedDate: '2026-11-03',
    environment:
      'Full compiled API regression. New publication routes separately exercised by signed composition.',
  },
  approvedVideoAdmin295: {
    path: 'docs/evidence/video295-admin.txt',
    counts: [527, 46],
    commit: '6a8af1516764f245cec2dfb2a48d51aaa56d6e48',
    observedDate: '2026-11-03',
    environment:
      'Full admin and rendered UI; reviewer before/after context authority and metadata rendering. Counts overlap focused checks.',
  },
  approvedVideoWeb296: {
    path: 'docs/evidence/video296-web-full.txt',
    counts: [116],
    commit: '1f9e654929e143789e8371ccb79addc19604327d',
    observedDate: '2026-11-03',
    environment:
      'Full web suite and separately dated typecheck; approved-only detail, no provider embed, explicit no-referrer anchor.',
  },
  approvedVideoNative297: {
    path: 'docs/evidence/video297-mobile-full.txt',
    counts: [27],
    commit: '854cbba74f66e1b4c095e9d607f0d2f06962ca8b',
    observedDate: '2026-11-03',
    environment:
      'Native model/config suite; opt-in, cancellation/version and user-triggered canonical navigation. No rendered/device pass.',
  },
  approvedVideoNativeTypes297: {
    path: 'docs/evidence/video297-mobile-types.txt',
    counts: null,
    commit: '854cbba74f66e1b4c095e9d607f0d2f06962ca8b',
    observedDate: '2026-11-03',
    environment:
      'Full mobile TypeScript check, including actual RN component. No Android/iOS export or device run.',
  },
  approvedVideoReference298: {
    path: 'docs/evidence/video298-reference-full.txt',
    counts: [21],
    commit: '8fd3d2bdca96e0bb6097b6d3bd9de39bf8f6ecc3',
    observedDate: '2026-11-03',
    environment:
      'Full maintained signed reference HTTP/JWKS/SDK/restricted SQL composition, including non-null reviewed video approval and anonymous public read. Not hosted races.',
  },
  approvedVideoSql298: {
    path: 'docs/evidence/video298-sql.txt',
    counts: [5],
    commit: '8fd3d2bdca96e0bb6097b6d3bd9de39bf8f6ecc3',
    observedDate: '2026-11-03',
    environment:
      'Private/publication candidate SQL: atomic capture and forced rollback; raw/immutable denial, eligibility/other-company/pending/stale/reviewer role, legacy no-backfill, private replay/removal. Sequential PGlite only.',
  },
  approvedVideoAdminBuild298: {
    path: 'docs/evidence/video298-admin-build.txt',
    counts: null,
    commit: '8fd3d2bdca96e0bb6097b6d3bd9de39bf8f6ecc3',
    observedDate: '2026-11-03',
    environment: 'Full current admin Next production build; no production activation.',
  },
  approvedVideoWebBuild298: {
    path: 'docs/evidence/video298-web-build.txt',
    counts: null,
    commit: '8fd3d2bdca96e0bb6097b6d3bd9de39bf8f6ecc3',
    observedDate: '2026-11-03',
    environment: 'Full current web Next production build; no production activation.',
  },
  approvedVideoBrowser298: {
    path: 'docs/evidence/2026-11-03-approved-video-flow.md',
    counts: null,
    commit: '8fd3d2bdca96e0bb6097b6d3bd9de39bf8f6ecc3',
    observedDate: '2026-11-03',
    environment:
      'Actual reviewer metadata/pending7 approval200/version8 and anonymous public detail after reload; previously unpublished unavailable. Public390 viewport/client375 no overflow, keyboard link/privacy attributes/no embed/provider resources. Reviewer desktop only; synthetic photo metadata, no native/provider/device/operator pass.',
  },

  videoAuthorAdmin290: {
    path: 'docs/evidence/video290-admin-final1.txt',
    counts: [525, 44],
    commit: '516d72e69f203b63bfb6ed97677ffa66f936f202',
    observedDate: '2026-11-03',
    environment:
      'Full admin libraries/BFF/controllers plus rendered UI. Video checks overlap focused and signed records; no physical device acceptance.',
  },
  videoAuthorReference290: {
    path: 'docs/evidence/video290-reference-final1.txt',
    counts: [18],
    commit: '516d72e69f203b63bfb6ed97677ffa66f936f202',
    observedDate: '2026-11-03',
    environment:
      'Full maintained signed reference composition, including two new video cases; actual HTTP/JWKS/SDK/restricted SQL, not hosted concurrency.',
  },
  videoAuthorFocused290: {
    path: 'docs/evidence/video290-focused1.txt',
    counts: [10],
    commit: '516d72e69f203b63bfb6ed97677ffa66f936f202',
    observedDate: '2026-11-03',
    environment:
      'Video retained original and browser BFF transport checks. Overlaps full admin525.',
  },
  videoAuthorBuild290: {
    path: 'docs/evidence/video290-next-final1.txt',
    counts: null,
    commit: '516d72e69f203b63bfb6ed97677ffa66f936f202',
    observedDate: '2026-11-03',
    environment:
      'Full current admin Next production build, including video page and save/recover routes. No production deployment.',
  },
  videoAuthorFormat290: {
    path: 'docs/evidence/video290-format-final2.txt',
    counts: null,
    commit: '516d72e69f203b63bfb6ed97677ffa66f936f202',
    observedDate: '2026-11-03',
    environment:
      'Changed code formatting passed after test-config formatting correction; no runtime behavior change.',
  },
  videoAuthorBrowser290: {
    path: 'docs/evidence/2026-11-03-private-video-author.md',
    counts: null,
    commit: '516d72e69f203b63bfb6ed97677ffa66f936f202',
    observedDate: '2026-11-03',
    environment:
      'Actual owned Next browser: committed-reply loss502, reload/SAME original, explicit recovery200, fresh removal200 and version5/None.390px geometry/keyboard inspected. Earlier compiler OOM interrupted fixture is not a recovery pass. Adopted revision only; no reviewer/public/native/provider/floorplan acceptance.',
  },

  videoDomain287: {
    path: 'docs/evidence/video287-domain-final.txt',
    counts: [349],
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Full current domain; six new private-video validation/original/state checks overlap the full suite.',
  },
  videoSdk287: {
    path: 'docs/evidence/video287-sdk-final.txt',
    counts: [337],
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Full current SDK unit suite; four new video snapshot/uncertainty/GET/no-store checks overlap. No automatic write retry.',
  },
  videoApi287: {
    path: 'docs/evidence/video287-api-final.txt',
    counts: [358],
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Full current compiled API suite; three new default-off/context/input/response checks overlap.',
  },
  videoSql287: {
    path: 'docs/evidence/video287-sql-final4.txt',
    counts: [3],
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Restricted synthetic private-video candidate SQL: exact replay/clear/stale denial, assignment/company/revocation, logical rollback, raw table denial, decided-revision/public preservation. No hosted races or durable host restart.',
  },
  videoSigned287: {
    path: 'docs/evidence/video287-signed-final4.txt',
    counts: [2],
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Actual loopback signed HTTP/JWKS/SDK/restricted SQL: consumed committed reply/loss, explicit GET same original, deliberate replay/stale conflict/clear; invalid signature/unknown target/omitted mode refused. No application browser or provider request.',
  },
  videoPreview287: {
    path: 'docs/evidence/video287-preview-final.txt',
    counts: [13],
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Existing ordinary signed staff preview/session/protocol compatibility; no provider or new native device acceptance.',
  },
  videoTypes287: {
    path: 'docs/evidence/video287-types-final.txt',
    counts: null,
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'All eight workspace typechecks on current shared exports and SDK/API changes. No new production Next build.',
  },
  videoFormat287: {
    path: 'docs/evidence/video287-format-final.txt',
    counts: null,
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Changed TypeScript/JavaScript formatting check passed; SQL proposal not handled by Prettier.',
  },
  videoEvidence287: {
    path: 'docs/evidence/2026-11-03-private-listing-video.md',
    counts: null,
    commit: '2741c500454d92356bb8b2e356ffeaac6ace39b4',
    observedDate: '2026-11-03',
    environment:
      'Connected default-off private-video preparation only. Author browser retention/BFF/UI, review/approved public/native display and floor-plan assets remain incomplete.06-4 and all gates stay open.',
  },
  catalogueAudit284: {
    path: 'docs/evidence/2026-11-03-catalogue-implementation-acceptance.md',
    counts: null,
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Literal06-1 local synthetic implementation review. Complete listed data capabilities mapped to connected maintained paths and dated browser evidence. Only local build06-1 accepted; deployment controller/schema rollout, complete release cases and all14 gates remain open. No new application code or browser/device test.',
  },
  catalogueBuild284: {
    path: 'docs/evidence/catalogue284-builds.txt',
    counts: null,
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Fresh shared domain, SDK and API compilation. No new Next production build or provider deployment.',
  },
  catalogueDomain284: {
    path: 'docs/evidence/catalogue284-domain.txt',
    counts: [343],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Fresh full shared domain regression, including exact KES, catalogue hierarchy/amenity selection and complete property validation. Overlaps focused checks.',
  },
  catalogueSdk284: {
    path: 'docs/evidence/catalogue284-sdk.txt',
    counts: [333],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Fresh full SDK unit regression; strict saved data and command/recovery contracts. Separate service composition listed independently.',
  },
  catalogueApi284: {
    path: 'docs/evidence/catalogue284-api.txt',
    counts: [355],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Fresh full compiled API suite. Synthetic restricted fixtures; not hosted pool/concurrency evidence.',
  },
  catalogueSql284: {
    path: 'docs/evidence/catalogue284-sql.txt',
    counts: [73],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Seven reference SQL/admission files with current reviewed defaults through0037 and six opt-in proposals. Restricted PGlite, plus labelled query-adapter admission-policy checks. No installed deployment controller or hosted races.',
  },
  catalogueComposition284: {
    path: 'docs/evidence/catalogue284-composition.txt',
    counts: [34],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Four current reference combined-draft/moderation/creation/successor SDK/API service-integration files. Synthetic SQL originals, exact context, rollback and authority/recovery checks; not provider/native-device acceptance.',
  },
  catalogueWeb284: {
    path: 'docs/evidence/catalogue284-web.txt',
    counts: [114],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Fresh full public web test compilation and model/contract suite. No fresh browser or full production build.',
  },
  catalogueMobile284: {
    path: 'docs/evidence/catalogue284-mobile.txt',
    counts: [24],
    commit: '38ae2a22707bbf078a878cbd2c2ece20df45aa60',
    observedDate: '2026-11-03',
    environment:
      'Fresh full native model/preview suite and test compilation including shared web compile. No emulator, physical Android/iOS, export or operator test.',
  },
  submissionAdmin281: {
    path: 'docs/evidence/submission281-admin-final5.txt',
    counts: [515, 42],
    commit: '435c49c48eb1377996b835c42dbd9a5a62db082b',
    observedDate: '2026-11-03',
    environment:
      'Full admin library/BFF/model515 and rendered42 regression on the connected author transition source. Counts overlap focused retention.',
  },
  submissionReference281: {
    path: 'docs/evidence/submission281-reference-final3.txt',
    counts: [16],
    commit: '435c49c48eb1377996b835c42dbd9a5a62db082b',
    observedDate: '2026-11-03',
    environment:
      'Signed reference composition group includes new author loader/client/BFF through real loopback HTTP/RS256/JWKS/PGlite. Lost committed withdrawal/original read/fresh resubmission and no-photo nonwrite refusal verified.',
  },
  submissionRetention281: {
    path: 'docs/evidence/submission281-retention-final2.txt',
    counts: [18],
    commit: '435c49c48eb1377996b835c42dbd9a5a62db082b',
    observedDate: '2026-11-03',
    environment:
      'Focused author/reviewer original storage tests;7 new author checks plus11 existing retention checks overlap full admin515. Includes reciprocal preparation locks and durable nonwrite refusal.',
  },
  submissionBrowser281: {
    path: 'docs/evidence/2026-11-03-reference-submission.md',
    counts: null,
    commit: '435c49c48eb1377996b835c42dbd9a5a62db082b',
    observedDate: '2026-11-03',
    environment:
      'Actual assigned-agent Next/browser: pending withdrawal502, SAME original after reload, explicit recovery200/draft5, fresh submit200/pending6/unpublished; no-photo422 refusal survives reload and explicit acknowledgement, unchanged draft3;390px focus/wrapping. Synthetic metadata photos only.',
  },
  submissionBuild281: {
    path: 'docs/evidence/submission281-next-final4.txt',
    counts: null,
    commit: '435c49c48eb1377996b835c42dbd9a5a62db082b',
    observedDate: '2026-11-03',
    environment:
      'Current full admin production build including dynamic /drafts/[id]/[revision]/submission. No production/provider deployment or stage gate inferred.',
  },

  catalogueBrowser278: {
    path: 'docs/evidence/2026-11-03-catalogue-workflow.md',
    counts: null,
    commit: '32d08cf217fc8d3ab2c67e7dd9d3edd49884dbe9',
    observedDate: '2026-11-03',
    environment:
      'Actual owned catalogue creation, complete property/reference review-revise-send, committed-reply loss/reload/same-original recovery and exact-price/current-ID readback; fixed fee form verified at390px. No submission/withdrawal UI, default-schema or production release acceptance.',
  },
  catalogueRendered278: {
    path: 'docs/evidence/catalogue278-rendered-tests.txt',
    counts: [39],
    commit: '32d08cf217fc8d3ab2c67e7dd9d3edd49884dbe9',
    observedDate: '2026-11-03',
    environment:
      'Current rendered admin UI/page regression after fee label/grid correction; test TypeScript compilation also passed. Not the full admin library suite or production build.',
  },

  recipientDomain275: {
    path: 'docs/evidence/recipient275-domain.txt',
    counts: [343],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      'Full shared domain including strict identity-only recipient session. No membership inferred from identity.',
  },
  recipientSdk275: {
    path: 'docs/evidence/recipient275-sdk.txt',
    counts: [333],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment: 'Full SDK regression including bounded no-store recipient session read.',
  },
  recipientAdmin275: {
    path: 'docs/evidence/recipient275-admin-final2.txt',
    counts: [504, 39],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      'Full admin library/BFF/controller and rendered UI regression. No actual device/operator acceptance.',
  },
  recipientApi275: {
    path: 'docs/evidence/recipient275-api.txt',
    counts: [355],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      'Full compiled API regression including signed nonmember recipient session without SQL grant.',
  },
  recipientFocused275: {
    path: 'docs/evidence/recipient275-focused.txt',
    counts: [22],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      'Combined22 focused checks comprise7 domain,7 SDK and8 HTTP; all overlap their full suites.',
  },
  recipientConnected275: {
    path: 'docs/evidence/recipient275-connected-final2.txt',
    counts: [12],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      '6 BFF plus3 retained-controller units overlap admin504;3 actual signed HTTP/JWKS/PGlite compositions prove grant, wrong recipient refusal, lost committed reply and replay after revocation without reactivation.',
  },
  recipientPreview275: {
    path: 'docs/evidence/recipient275-preview.txt',
    counts: [22],
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment: 'Existing disposable preview and owned child lifecycle checks. Synthetic only.',
  },
  recipientBrowser275: {
    path: 'docs/evidence/2026-11-02-invitation-recipient-acceptance.md',
    counts: null,
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      'Actual owned Next/browser: separate verified recipient, committed reply loss, GET-only recovery/reload, used state, admin revocation, existing inactive member refusal,390px wrapping/focus. No physical device/provider/hosted races or actual browser expiry pass.',
  },
  recipientBuild275: {
    path: 'docs/evidence/recipient275-next-final.txt',
    counts: null,
    commit: 'd4e9b3ccf1ec694ddc1b8b7816585418d6abf342',
    observedDate: '2026-11-02',
    environment:
      'Current complete admin production build including recipient acceptance page and guarded session/operation routes; no production deployment.',
  },

  staffIssueDomain272: {
    path: 'docs/evidence/staff-issue272-domain.txt',
    counts: [342],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Current shared domain, including issued/used current-state acceptance. No provider/device acceptance.',
  },
  staffIssueSdk272: {
    path: 'docs/evidence/staff-issue272-sdk.txt',
    counts: [332],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Current SDK regression with extended current-state validation; no new recipient UI proof.',
  },
  staffIssueAdmin272: {
    path: 'docs/evidence/staff-issue272-admin-final.txt',
    counts: [495, 38],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Full admin library/BFF/controller and SSR UI regressions, including8 focused issuance checks. Not actual device/operator acceptance.',
  },
  staffIssueApi272: {
    path: 'docs/evidence/staff-issue272-api.txt',
    counts: [353],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment: 'Full compiled API regression on the current isolated invitation SQL proposal.',
  },
  staffIssueSql272: {
    path: 'docs/evidence/staff-issue272-sql.txt',
    counts: [33],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Five isolated staff SQL suites; includes current issued/used directory regression and unchanged historical capture. No hosted multi-session race proof.',
  },
  staffIssueConnected272: {
    path: 'docs/evidence/staff-issue272-connected-final.txt',
    counts: [2],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Retained browser client/controller and BFF through SDK, signed loopback HTTP/JWKS and PGlite. Lost committed issuance recovery and known duplicate refusal; no recipient UI.',
  },
  staffIssuePreview272: {
    path: 'docs/evidence/staff-issue272-preview.txt',
    counts: [17],
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Three existing disposable preview regression suites. New issuance opt-in separately exercised by connected integration tests.',
  },
  staffIssueBrowser272: {
    path: 'docs/evidence/2026-11-02-staff-invitation-issuance-ui.md',
    counts: null,
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Actual owned Next/browser: corrupt committed reply/original GET, navigation lock, permitted reload retains SAME issue, keyboard one-time reveal/discard,390px wrapping/focus and explicit revoke/current readback. No actual recipient acceptance, expiry or mid-request access-loss browser proof.',
  },
  staffIssueBuild272: {
    path: 'docs/evidence/staff-issue272-next-final.txt',
    counts: null,
    commit: 'd21eb4d9841332bc2b95e61d476140cfcf38fac3',
    observedDate: '2026-11-02',
    environment:
      'Current full admin production build including separately enabled issuance operation/state routes. No production deployment/provider release acceptance.',
  },
  staffHttpDomain269: {
    path: 'docs/evidence/staff-http269-domain.txt',
    counts: [342],
    commit: '39d8e8e21248012eb417c2aa6e1faf54f3e570c4',
    observedDate: '2026-11-02',
    environment:
      'Full shared domain regression including6 strict single-use invitation contract checks; no UI/device/provider acceptance.',
  },
  staffHttpSdk269: {
    path: 'docs/evidence/staff-http269-sdk.txt',
    counts: [332],
    commit: '39d8e8e21248012eb417c2aa6e1faf54f3e570c4',
    observedDate: '2026-11-02',
    environment:
      'Full SDK regression including6 bounded private invitation transport checks; no automatic write retry or secret recovery.',
  },
  staffHttpApi269: {
    path: 'docs/evidence/staff-http269-api.txt',
    counts: [353],
    commit: '39d8e8e21248012eb417c2aa6e1faf54f3e570c4',
    observedDate: '2026-11-02',
    environment:
      'Full compiled API regression including6 new signed HTTP checks and prior programmatic invitation checks. Actual local loopback HTTP/SDK/JWKS/PGlite, no production identity or hosted race acceptance.',
  },
  staffHttpFocused269: {
    path: 'docs/evidence/staff-http269-focused.txt',
    counts: [6],
    commit: '39d8e8e21248012eb417c2aa6e1faf54f3e570c4',
    observedDate: '2026-11-02',
    environment:
      'Focused signed synthetic invitation HTTP/SDK/actual SQL checks: connected grant, original recovery, lost disclosure, replay without reactivation, malformed input and rollback. Counts overlap the full API suite; no BFF/UI/device/operator acceptance.',
  },
  staffRedemptionApi264: {
    path: 'docs/evidence/staff-redemption264-api-final.txt',
    counts: [347],
    commit: 'ddaa4e4d4310913bb6d2500ab77eca8cea994331',
    observedDate: '2026-11-02',
    environment:
      'Full compiled API regression including6 signed synthetic invitation/actual SQL checks. Isolated programmatic candidate only; no HTTP/SDK/BFF/UI/provider or hosted multi-session acceptance.',
  },
  staffRedemptionSql264: {
    path: 'docs/evidence/staff-redemption264-sql-final.txt',
    counts: [32],
    commit: 'ddaa4e4d4310913bb6d2500ab77eca8cea994331',
    observedDate: '2026-11-02',
    environment:
      'Five isolated staff SQL suites including9 single-use issuance/redemption checks; wall-clock negative control reproduced. No hosted concurrency/lock-wait/deadlock/race proof.',
  },
  staffDecisionSql261: {
    path: 'docs/evidence/staff-lock261-sql.txt',
    counts: [23],
    commit: '8e9355b9ab995131f7c7dfce97d671ffee39b7c4',
    observedDate: '2026-11-02',
    environment:
      'Four isolated staff SQL suites including real delayed-statement expiry/lifetime and single-session authority-loss injection. No hosted multi-session lock/deadlock/race, new API/browser/build or recipient redemption proof.',
  },
  staffMembershipBrowser258: {
    path: 'docs/evidence/2026-11-02-staff-membership-browser.md',
    counts: null,
    commit: '9f1516a87182262d6c7383fa12c3970a6fcb3354',
    observedDate: '2026-11-02',
    environment:
      'Actual owned Next/in-app browser: fresh versioned membership revocation, committed corrupt-reply GET recovery, reload retention, explicit reactivation/promotion, self-change absence and390px keyboard/wrapping. No mid-request admin access-loss, cross-instance recovery, physical device/operator or invitation redemption claim.',
  },
  invitationSecurity254: {
    path: 'docs/evidence/staff-recipient254-final.txt',
    counts: [25],
    commit: 'e5122c8cef29a8be3e01c65e4a3865d97090b8a3',
    observedDate: '2026-11-02',
    environment:
      'Existing auth plus compiled one-reveal secret and signed synthetic verified-recipient primitives; no endpoint, SQL grant or provider activation.',
  },
  staffDirectoryDomain251: {
    path: 'docs/evidence/staff-directory251-domain-full.txt',
    counts: [336],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDirectorySql251: {
    path: 'docs/evidence/staff-directory251-sql.txt',
    counts: [7],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDirectoryApi251: {
    path: 'docs/evidence/staff-directory251-api.txt',
    counts: [9],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDirectorySdk251: {
    path: 'docs/evidence/staff-directory251-sdk-full.txt',
    counts: [326],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDirectoryAdmin251: {
    path: 'docs/evidence/staff-directory251-admin-full.txt',
    counts: [487],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDirectoryUi251: {
    path: 'docs/evidence/staff-directory251-ui-full.txt',
    counts: [38],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDirectorySigned251: {
    path: 'docs/evidence/staff-directory251-integration-verified.txt',
    counts: [8],
    commit: '85a168953218776ec204ac691d66acf61962fd83',
    observedDate: '2026-11-02',
    environment:
      'Local synthetic membership directory/workspace verification; named scope only, counts overlap. No new actual Next browser or production build proof.',
  },
  staffDomain248: {
    path: 'docs/evidence/staff-membership248-domain-full.txt',
    counts: [333],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment: 'Full domain regression including existing-staff administration contracts',
  },
  staffSql248: {
    path: 'docs/evidence/staff-membership248-sql-final.txt',
    counts: [5],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Restricted isolated SQL proposal with exact shared-contract outputs, current authorization, self/last-admin protection and immediate existing-resource denial; not hosted concurrency',
  },
  staffApi248: {
    path: 'docs/evidence/staff-membership248-api-full.txt',
    counts: [328],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Full API regression including default-off membership routes and actual restricted SQL rollback validation',
  },
  staffSdk248: {
    path: 'docs/evidence/staff-membership248-sdk-full.txt',
    counts: [323],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Full standard SDK regression including bounded membership writes/current/original and no automatic retry',
  },
  staffSigned248: {
    path: 'docs/evidence/staff-membership248-signed.txt',
    counts: [14],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Signed JWT/JWKS HTTP and restricted SQL membership/branch/invitation regression, including committed reply corruption and GET-only recovery',
  },
  staffAdmin248: {
    path: 'docs/evidence/staff-workspace248-admin-full.txt',
    counts: [475],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Full admin server/model/controller regression after Next metadata and invitation selection fixes',
  },
  staffUi248: {
    path: 'docs/evidence/staff-workspace248-ui-full.txt',
    counts: [36],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment: 'Full admin SSR/model UI checks; actual browser scope recorded separately',
  },
  staffBoundary248: {
    path: 'docs/evidence/staff-workspace248-focused.txt',
    counts: [9],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Next Node loopback metadata and unavailable branch selection regression; no production proxy authority',
  },
  staffPreview248: {
    path: 'docs/evidence/staff-preview248-lifecycle.txt',
    counts: [5],
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Owned child retirement and unconditional fixture shutdown using fakes; actual harness lifecycle separately observed',
  },
  staffBrowser248: {
    path: 'docs/evidence/2026-11-02-staff-management.md',
    counts: null,
    commit: '44e30ad89392f57fcbdcb6dd28429e64312b7d48',
    observedDate: '2026-11-02',
    environment:
      'Actual owned Next/in-app browser branch/capture/revocation corrupted-reply GET recovery, reload retention, unavailable selection and separate agent denial; no membership UI or recipient redemption',
  },
  invitationDomain225: {
    path: 'docs/evidence/staff-invitation-domain225.txt',
    counts: [317],
    commit: commits.invitations225,
    observedDate: '2026-10-30',
    environment:
      'Full domain regression including exact capture/state/revocation records and bounded parsing',
  },
  invitationApi225: {
    path: 'docs/evidence/staff-invitation-api225-full.txt',
    counts: [318],
    commit: commits.invitations225,
    observedDate: '2026-10-30',
    environment:
      'Full API regression after default-off non-production invitation routes; no provider or UI claim',
  },
  invitationSdk225: {
    path: 'docs/evidence/staff-invitation-sdk225-full.txt',
    counts: [311],
    commit: commits.invitations225,
    observedDate: '2026-10-30',
    environment:
      'Full SDK regression including explicit invitation methods and lost/malformed-write uncertainty',
  },
  invitationApiWire225: {
    path: 'docs/evidence/staff-invitation-api225-final.txt',
    counts: [6],
    commit: commits.invitations225,
    observedDate: '2026-10-30',
    environment:
      'Focused API boundaries plus actual SDK-to-service Request and restricted SQL; synthetic identity mapping, not signed HTTP',
  },
  invitationSqlWire225: {
    path: 'docs/evidence/staff-invitation-sql225-initial.txt',
    counts: [7],
    commit: commits.invitations225,
    observedDate: '2026-10-30',
    environment:
      'Isolated SQL candidate output bound to shared domain validators and C1 control refusal; first extended run passed',
  },
  staffWorkspaceUi246: {
    path: 'docs/evidence/staff-workspace246-ui-full.txt',
    counts: [36],
    commit: 'e87a61284404095def2e1785670e15beef609f2f',
    observedDate: '2026-10-31',
    environment:
      'Full admin SSR/model UI regression including staff workspace; not actual browser interaction',
  },
  staffWorkspaceWire246: {
    path: 'docs/evidence/staff-workspace246-integration.txt',
    counts: [5],
    commit: 'e87a61284404095def2e1785670e15beef609f2f',
    observedDate: '2026-10-31',
    environment:
      'Signed HTTP/restricted SQL BFF/browser adapter integration including fresh server loader session scope and agent/foreign refusal; no actual Next/browser HTTP claim',
  },
  staffController245: {
    path: 'docs/evidence/staff-controller245-full.txt',
    counts: [470],
    commit: '85d084e7834dfccdbc8c787451028c0adf99e7e3',
    observedDate: '2026-10-31',
    environment:
      'Full admin server/transport/model/controller regression; no mounted UI or actual browser proof',
  },
  staffBrowser243: {
    path: 'docs/evidence/staff-browser243-full.txt',
    counts: [460],
    commit: '543a68144f26e64fc166b6af8d4adf3b490ecc7f',
    observedDate: '2026-10-31',
    environment:
      'Full admin server/transport regression including current-instance staff browser client; no actual browser UI proof',
  },
  staffBrowserWire243: {
    path: 'docs/evidence/staff-browser243-integration.txt',
    counts: [5],
    commit: '543a68144f26e64fc166b6af8d4adf3b490ecc7f',
    observedDate: '2026-10-31',
    environment:
      'Browser adapter function to BFF functions and SDK over signed JWT/JWKS HTTP/restricted SQL; no actual browser or Next HTTP claim',
  },
  branchBff240: {
    path: 'docs/evidence/staff-branch-bff240-full.txt',
    counts: [454],
    commit: '2182f01a43232c0e7cb10fdfa67478db35e378ae',
    observedDate: '2026-10-31',
    environment:
      'Full admin server regression after current-instance branch BFF command and shared identity guard',
  },
  invitationBff241: {
    path: 'docs/evidence/staff-invitation-bff241-full.txt',
    counts: [456],
    commit: '2182f01a43232c0e7cb10fdfa67478db35e378ae',
    observedDate: '2026-10-31',
    environment:
      'Full admin server regression after invitation BFF and shared bounded command body parser',
  },
  staffBffHttp241: {
    path: 'docs/evidence/staff-invitation-bff241-integration.txt',
    counts: [4],
    commit: '2182f01a43232c0e7cb10fdfa67478db35e378ae',
    observedDate: '2026-10-31',
    environment:
      'BFF functions to SDK over signed JWT/JWKS HTTP and restricted SQL; branch/invitation committed corrupt replies recovered by GET only; no Next/browser HTTP proof',
  },
  directoryBff238: {
    path: 'docs/evidence/staff-directory-bff238-full.txt',
    counts: [452],
    commit: 'f8593efe1633b157ea7cc3eb77aab8226fafef50',
    observedDate: '2026-10-31',
    environment:
      'Full admin server regression including current-instance directory BFF; no UI/Next production build claim',
  },
  directoryBff239: {
    path: 'docs/evidence/staff-directory-bff239-integration.txt',
    counts: [2],
    commit: 'f8593efe1633b157ea7cc3eb77aab8226fafef50',
    observedDate: '2026-10-31',
    environment:
      'Actual directory BFF function to shared SDK over signed local JWT/JWKS HTTP and restricted SQL; synthetic actor/tenant denials, not browser/Next HTTP proof',
  },
  branchDomain234: {
    path: 'docs/evidence/staff-branch-domain234-full.txt',
    counts: [325],
    commit: '9f66380ba18fb5ce91b270bcf2efd1caf60cde83',
    observedDate: '2026-10-30',
    environment:
      'Full domain regression including exact branch command and original receipt contracts',
  },
  branchSql234: {
    path: 'docs/evidence/staff-branch-sql234-final.txt',
    counts: [3],
    commit: '9f66380ba18fb5ce91b270bcf2efd1caf60cde83',
    observedDate: '2026-10-30',
    environment:
      'Restricted isolated branch SQL outputs bound to original command and actor; no migration promotion',
  },
  branchApi235: {
    path: 'docs/evidence/staff-branch-api235-final.txt',
    counts: [9],
    commit: '9f66380ba18fb5ce91b270bcf2efd1caf60cde83',
    observedDate: '2026-10-30',
    environment:
      'Focused branch/directory/invitation API projection and original authority checks; not full API suite',
  },
  branchSdk236: {
    path: 'docs/evidence/staff-branch-sdk236-full.txt',
    counts: [317],
    commit: '9f66380ba18fb5ce91b270bcf2efd1caf60cde83',
    observedDate: '2026-10-30',
    environment:
      'Full standard SDK regression including exact branch save and GET original/current',
  },
  branchHttp236: {
    path: 'docs/evidence/staff-branch-http236-initial.txt',
    counts: [3],
    commit: '9f66380ba18fb5ce91b270bcf2efd1caf60cde83',
    observedDate: '2026-10-30',
    environment:
      'Actual signed JWT/JWKS HTTP/restricted SQL and SDK committed corrupt branch reply recovery by GET only; synthetic fixture',
  },
  directoryDomain230: {
    path: 'docs/evidence/staff-directory-domain230-full.txt',
    counts: [321],
    commit: '09e489e6eec15cfdabbc48f8cbd2b522cf8acb3b',
    observedDate: '2026-10-30',
    environment:
      'Full domain regression including private branch and invitation page contracts; no UI/provider claim',
  },
  directorySql230: {
    path: 'docs/evidence/staff-directory-sql230-final.txt',
    counts: [3],
    commit: '09e489e6eec15cfdabbc48f8cbd2b522cf8acb3b',
    observedDate: '2026-10-30',
    environment:
      'Isolated restricted SQL directory projections bound to shared validators; no migration promotion',
  },
  directoryApi231: {
    path: 'docs/evidence/staff-directory-api231-final.txt',
    counts: [8],
    commit: '09e489e6eec15cfdabbc48f8cbd2b522cf8acb3b',
    observedDate: '2026-10-30',
    environment:
      'Focused invitation and directory API regression; configured company and verified subject with fail-closed projections',
  },
  directorySdk232: {
    path: 'docs/evidence/staff-directory-sdk232-full.txt',
    counts: [314],
    commit: '09e489e6eec15cfdabbc48f8cbd2b522cf8acb3b',
    observedDate: '2026-10-30',
    environment: 'Full standard SDK regression including strict bounded private directory reads',
  },
  directoryHttp232: {
    path: 'docs/evidence/staff-directory-http232-final.txt',
    counts: [8],
    commit: '09e489e6eec15cfdabbc48f8cbd2b522cf8acb3b',
    observedDate: '2026-10-30',
    environment:
      'Actual SDK and signed JWT/JWKS HTTP/restricted SQL private directory pages and role/tenant denials; disposable synthetic fixture only',
  },
  invitationHttp227: {
    path: 'docs/evidence/staff-invitation-http227-final.txt',
    counts: [6],
    commit: '83a5f73',
    observedDate: '2026-10-30',
    environment:
      'Disposable signed JWT/JWKS HTTP and restricted SQL invitation capture/revocation original GET-only recovery, role/tenant/signature/authority denials; no provider identity, grants or UI',
  },
  invitationRecords225: {
    path: 'docs/evidence/staff-invitation-records225.txt',
    counts: [7],
    commit: commits.invitations225,
    observedDate: '2026-10-30',
    environment: 'Exact immutable receipt/state/outcome and duplicate/rounded JSON contract checks',
  },

  invitationDomain224: {
    path: 'docs/evidence/staff-invitation-domain224.txt',
    counts: [310],
    commit: commits.invitations224,
    observedDate: '2026-10-30',
    environment:
      'Full domain regression including capture-only invitation intent; no invitation delivery or access grant',
  },
  branchCandidate224: {
    path: 'docs/evidence/staff-branch-sql224-final.txt',
    counts: [3],
    commit: commits.invitations224,
    observedDate: '2026-10-30',
    environment:
      'Explicit isolated branch SQL proposal in restricted PGlite; durable originals/conflict/noop and two-company/current-admin fences; not a normal migration or hosted locking proof',
  },
  invitationCandidate224: {
    path: 'docs/evidence/staff-invitation-sql224.txt',
    counts: [5],
    commit: commits.invitations224,
    observedDate: '2026-10-30',
    environment:
      'Explicit isolated capture-only invitation/revocation SQL in restricted PGlite; historical expiry fixture, no mail/token/redemption/membership grant or UI/provider acceptance',
  },

  domain223: {
    path: 'docs/evidence/2026-10-30-listing-reports/domain-full.txt',
    counts: [306],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Full report-era domain regression',
  },
  api223: {
    path: 'docs/evidence/2026-10-30-listing-reports/api-full.txt',
    counts: [312],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Full report-era API/restricted SQL regression; runtime unchanged since proof',
  },
  sdk223: {
    path: 'docs/evidence/2026-10-30-listing-reports/sdk-full-final.txt',
    counts: [307],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Full SDK transport regression with report tests included',
  },
  web223: {
    path: 'docs/evidence/2026-10-30-listing-reports/web-full-final.txt',
    counts: [114],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Full web boundary/config/render regression',
  },
  admin223: {
    path: 'docs/evidence/2026-10-30-listing-reports/admin-full-final.txt',
    counts: [448, 34],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Full admin boundary and existing rendering regression',
  },
  signedReport223: {
    path: 'docs/evidence/2026-10-30-listing-reports/signed-http-lost-results.txt',
    counts: [3],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Actual signed loopback HTTP/restricted SQL capture/review and committed-reply original recovery',
  },
  reportBff223: {
    path: 'docs/evidence/2026-10-30-listing-reports/admin-boundaries-final.txt',
    counts: [3],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Admin BFF current server identity, malformed writes, uncertainty and original GET',
  },
  reportRender223: {
    path: 'docs/evidence/2026-10-30-listing-reports/admin-report-render.txt',
    counts: [1],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Initial report SSR labels/disclosure; browser interaction verified separately',
  },
  webBuild223: {
    path: 'docs/evidence/2026-10-30-listing-reports/web-build-final.txt',
    counts: null,
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Complete one-worker web production build including TypeScript',
  },
  adminBuild223: {
    path: 'docs/evidence/2026-10-30-listing-reports/admin-build-final.txt',
    counts: null,
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Complete one-worker admin production build including TypeScript',
  },
  sqlFailed223: {
    path: 'docs/evidence/2026-10-30-listing-reports/sql-full-final.txt',
    counts: null,
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / RETAINED FAILED full run:363passed/1 stale expected-table inventory failed; no skip, corrected separately; not364/364',
  },
  sqlInventory223: {
    path: 'docs/evidence/2026-10-30-listing-reports/sql-inventory-corrected.txt',
    counts: [1],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment: 'Windows / Corrected exact table/forced-RLS inventory; no runtime SQL change',
  },
  authInventory223: {
    path: 'docs/evidence/2026-10-30-listing-reports/authorization-inventory.txt',
    counts: [1],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / All installed default private tables/definers and three restricted role privilege fences',
  },
  authApi223: {
    path: 'docs/evidence/2026-10-30-listing-reports/authorization-api.txt',
    counts: [20],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Actual ephemeral RS256/JWKS and HTTP boundary negatives; no provider integration',
  },
  authRoles223: {
    path: 'docs/evidence/2026-10-30-listing-reports/authorization-role-tenants.txt',
    counts: [26],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Two synthetic companies actual API/restricted SQL role/ownership/projection and pool rollback checks',
  },
  authStorage223: {
    path: 'docs/evidence/2026-10-30-listing-reports/authorization-storage.txt',
    counts: [47],
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Windows / Owned filesystem local/durable storage, forged upload authority, links and cleanup refusal',
  },
  browserReport223: {
    path: 'docs/evidence/2026-10-30-listing-reports.md',
    counts: null,
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Actual synthetic public/admin browser capture/review,320px/public unchanged and both lost-reply GET recoveries; no external messages',
  },
  authorizationReview223: {
    path: 'docs/evidence/2026-10-30-authorization-review.md',
    counts: null,
    commit: commits.reports223,
    observedDate: '2026-10-30',
    environment:
      'Local API/storage authorization review with source fingerprints and explicit production/provider/device limits',
  },

  apiLab222: {
    path: 'docs/evidence/2026-10-29-performance/api-final.json',
    counts: null,
    commit: commits.performance222,
    observedDate: '2026-10-29',
    environment:
      'Windows /actual1000-listing two-company PGlite/HTTP lab,48 timed reads/4 clients plus12 probes; metadata only, no sustainable/hosted/device capacity claim',
  },
  webLabFailed222: {
    path: 'docs/evidence/2026-10-29-performance/web-initial.json',
    counts: null,
    commit: commits.performance222,
    observedDate: '2026-10-29',
    environment:
      'Windows /retained FAILED first cold web deadline while another DB test ran; no pass inferred; incomplete local probe instrumentation corrected later',
  },
  webLab222: {
    path: 'docs/evidence/2026-10-29-performance/web-complete.json',
    counts: null,
    commit: commits.performance222,
    observedDate: '2026-10-29',
    environment:
      'Windows /current production DEMO web cold/warm headers, HTML and initial local JS gzip; no connected production DB/field vitals/CDN/device claim',
  },
  keyboard222: {
    path: 'docs/evidence/2026-10-29-public-keyboard.md',
    counts: null,
    commit: commits.performance222,
    observedDate: '2026-10-29',
    environment:
      'Actual browser /320/390/1280 reflow, focus targets,13 Tab sequence, keyboard form/gallery/navigation; bounded browser work, not full assistive technology/device audit',
  },
  web222: {
    path: 'docs/evidence/2026-10-29-public-keyboard/web-tests-complete.txt',
    counts: [109],
    commit: commits.performance222,
    observedDate: '2026-10-29',
    environment:
      'Windows /final complete109 web checks and test compilation after native fragment focus correction; earlier109 runs overlap',
  },
  webBuild222: {
    path: 'docs/evidence/2026-10-29-public-keyboard/web-build-complete.txt',
    counts: null,
    commit: commits.performance222,
    observedDate: '2026-10-29',
    environment:
      'Windows /final one-worker complete Next16.4.2 production build including TypeScript; no hosted/actual device pass',
  },
  preservation221: {
    path: 'docs/evidence/2026-10-29-preservation/verification.json',
    counts: null,
    commit: commits.preservation221,
    observedDate: '2026-10-29',
    environment:
      'Windows /2254 original file byte hashes and four read-only archive checksums/inventory reconciled; preservation only, no original/vendor UAT result imported as an application pass',
  },
  domain220: {
    path: 'docs/evidence/2026-10-29-company-settings/domain-full-final.txt',
    counts: [302],
    commit: commits.settings220,
    observedDate: '2026-10-29',
    environment:
      'Windows / full shared domain contracts including exact company settings and duplicate-key JSON; no provider/device proof',
  },
  api220: {
    path: 'docs/evidence/2026-10-29-company-settings/api-full.txt',
    counts: [307],
    commit: commits.settingsInitial,
    environment:
      'Windows / retained full current API run; settings service source unchanged by later admin-only reconciliation/status correction',
  },
  database220: {
    path: 'docs/evidence/2026-10-29-company-settings/database-full.txt',
    counts: [357],
    commit: commits.settingsInitial,
    observedDate: '2026-10-29',
    environment:
      'Windows / full default restricted PGlite schema including immutable approved settings/current roles/tenant/original recovery; no hosted concurrent PostgreSQL proof',
  },
  admin220: {
    path: 'docs/evidence/2026-10-29-company-settings/admin-full-final.txt',
    counts: [445, 34],
    commit: commits.settings220,
    observedDate: '2026-10-29',
    environment:
      'Windows / complete admin logic/BFF and SSR UI suites after final pending-state/status correction; no production identity or device pass',
  },
  web220: {
    path: 'docs/evidence/2026-10-29-company-settings/web-full.txt',
    counts: [109],
    commit: commits.settingsInitial,
    environment:
      'Windows / full web contract/SSR/transport suite including configured-company anonymous settings read; web source unchanged afterward',
  },
  signed220: {
    path: 'docs/evidence/2026-10-29-company-settings/signed-final.txt',
    counts: [3],
    commit: commits.settingsInitial,
    observedDate: '2026-10-29',
    environment:
      'Windows / real ephemeral RS256 HTTP and restricted SQL / approval, original replay after deliberately lost reply, public projection and agent denial',
  },
  browser220: {
    path: 'docs/evidence/2026-10-29-company-settings.md',
    counts: null,
    commit: commits.settings220,
    observedDate: '2026-10-29',
    environment:
      'Windows / actual synthetic settings editor, four approvals, lost-result recovery, cross-tab version conflict/rebase/adoption, keyboard/320px and anonymous public readback; extra stale-instance browser check not run',
  },
  builds220: {
    path: 'docs/evidence/2026-10-29-company-settings/verification-summary.json',
    counts: null,
    commit: commits.settings220,
    observedDate: '2026-10-29',
    environment:
      'Windows / all workspace typechecks, full current admin/web production builds with one worker, exact executed counts and teardown limits; no hosted Actions/device/release proof',
  },
  ci219: {
    path: 'docs/evidence/2026-10-29-ci-efficiency/local-planner-final.txt',
    counts: [8],
    commit: commits.ci219,
    observedDate: '2026-10-29',
    environment:
      'Windows / local dependency-free CI planner with real disposable Git ranges; no hosted Actions run, account/budget change or application acceptance',
  },
  design218: {
    path: 'docs/evidence/2026-10-29-connected-design.md',
    counts: null,
    commit: commits.design218,
    environment:
      'Windows / in-app browser /16 prototype screens at1280/320px,390px public and critical in-memory recovery/decision flows; design-only, no backend/device/operator acceptance',
  },
  api217: {
    path: 'docs/evidence/2026-10-29-public-gallery/api-full.txt',
    counts: [307],
    commit: commits.gallery217,
    environment:
      'Windows / full current API, public anonymous sealed-image boundary and retained draft/reviewer authorization; SQL/adapters plus doubles',
  },
  database217: {
    path: 'docs/evidence/2026-10-29-public-gallery/database-full.txt',
    counts: [353],
    commit: commits.gallery217,
    environment:
      'Windows / full default-schema restricted PGlite including public-current publication/freshness/provenance and role checks; no hosted concurrent sessions',
  },
  web217: {
    path: 'docs/evidence/2026-10-29-public-gallery/web-full-final.txt',
    counts: [107],
    commit: commits.gallery217,
    environment:
      'Windows / compiled web models, SSR markup and bounded anonymous proxy transport tests; physical devices not exercised',
  },
  signed217: {
    path: 'docs/evidence/2026-10-29-public-gallery/signed-http-full.txt',
    counts: [96],
    commit: commits.gallery217,
    environment:
      'Windows / complete signed loopback HTTP and restricted SQL; actual four-image native upload/codec/approval/anonymous decode/pause journey included',
  },
  browser217: {
    path: 'docs/evidence/2026-10-29-public-gallery.md',
    counts: null,
    commit: commits.gallery217,
    environment:
      'Windows / actual public Next/native browser gallery, keyboard pause/error/refresh/resume, four decoded images, exact fees and320/390px layout/area privacy; no real device/operator/full accessibility audit',
  },
  media216: {
    path: 'docs/evidence/2026-10-28-live-media-retirement/media-full-final.txt',
    counts: [207],
    commit: commits.media216,
    environment:
      'Windows / actual supervisor, codec, restricted SQL and filesystem plus contract doubles; live same-instance retirement, synthetic historical expiry fixtures, not production retention',
  },
  signed216: {
    path: 'docs/evidence/2026-10-28-live-media-retirement/signed-http-full-final.txt',
    counts: [95],
    commit: commits.media216,
    environment:
      'Windows / complete current signed loopback HTTP, restricted SQL and actual native image boundaries; synthetic tenants only',
  },
  admin216: {
    path: 'docs/evidence/2026-10-28-live-media-retirement/admin-tests-final.txt',
    counts: [441, 33],
    commit: commits.media216,
    environment:
      'Windows / compiled admin boundaries and SSR plus actual held-loopback transport cancellation; no device acceptance',
  },
  browser216: {
    path: 'docs/evidence/2026-10-28-live-media-retirement.md',
    counts: null,
    commit: commits.media216,
    environment:
      'Windows / actual synthetic native-backed admin browser cancellation, corrupt input, 0/3 refusal, 4/12 decoded gallery, 12 submission and narrow keyboard checks; thirteenth API refusal separate, no physical device',
  },
  media215: {
    path: 'docs/evidence/2026-10-28-expired-media-cleanup/media-full-current.txt',
    counts: [205],
    commit: commits.media215,
    environment:
      'Windows / full media suite, actual native codec/supervisor, restricted SQL and owned-filesystem expiry plus contract doubles; offline foundation, not a running sweeper',
  },
  database215: {
    path: 'docs/evidence/2026-10-28-expired-media-cleanup/database-full-corrected.txt',
    counts: [350],
    commit: commits.media215,
    environment:
      'Windows / complete corrected default-schema restricted PGlite regression including forced-RLS and separate exact processing/maintenance grants; no hosted PostgreSQL race claim',
  },
  calendar214: {
    path: 'docs/evidence/2026-10-28-viewing-calendar.md',
    counts: null,
    commit: commits.calendar214,
    environment:
      'Windows / actual synthetic browser request/calendar/confirmation/cancellation/history/reassignment and capture-only uncertainty recovery; no external delivery or device acceptance',
  },
  signed214: {
    path: 'docs/evidence/2026-10-28-viewing-calendar/signed-http-full-current.txt',
    counts: [90],
    commit: commits.calendar214,
    environment:
      'Windows / actual loopback signed HTTP and restricted PGlite, two synthetic companies; full current dev suite',
  },
  admin214: {
    path: 'docs/evidence/2026-10-28-viewing-calendar/admin-tests.txt',
    counts: [437, 33],
    commit: commits.calendar214,
    environment:
      'Windows / compiled admin boundaries and SSR UI checks including calendar/date/navigation semantics',
  },
  api212: {
    path: 'docs/evidence/2026-10-28-operations-overview/api-full.txt',
    counts: [297],
    commit: commits.foundation212,
    environment: 'Windows / Node24 / restricted PGlite and API boundary tests; synthetic actors',
  },
  sdk212: {
    path: 'docs/evidence/2026-10-28-operations-overview/sdk-full.txt',
    counts: [300],
    commit: commits.foundation212,
    environment: 'Windows / Node24 / client transport and validation tests; synthetic actors',
  },
  domain212: {
    path: 'docs/evidence/2026-10-28-operations-overview/domain-full.txt',
    counts: [296],
    commit: commits.foundation212,
    environment: 'Windows / Node24 / pure domain contract tests',
  },
  admin212: {
    path: 'docs/evidence/2026-10-28-operations-overview/admin-tests-fixed.txt',
    counts: [437, 30],
    commit: commits.foundation212,
    environment: 'Windows / Node24 / compiled Next server boundaries and SSR UI checks',
  },
  signed212: {
    path: 'docs/evidence/2026-10-28-operations-overview/signed-http-full.txt',
    counts: [89],
    commit: commits.foundation212,
    environment:
      'Windows / Node24 / actual loopback HTTP, ephemeral signed identities and restricted PGlite; two synthetic companies',
  },
  media213: {
    path: 'docs/evidence/2026-10-28-upload-acceptance/media-full.txt',
    counts: [194],
    commit: commits.foundation212,
    environment:
      'Windows / Node24 / actual supervised native codec and restricted PGlite plus contract doubles; synthetic bytes only',
  },
  search210: {
    path: 'docs/evidence/2026-10-28-search-and-enquiry-acceptance.md',
    counts: null,
    commit: commits.search210,
    environment:
      'Windows / in-app browser / current local synthetic Next web and admin journeys, keyboard and narrow viewport; no physical devices',
  },
  mobile211: {
    path: 'docs/evidence/2026-10-28-mobile-offline.md',
    counts: null,
    commit: commits.mobile211,
    environment:
      'Windows / mobile controller tests and Android Hermes export; no installed device test',
  },
  operations212: {
    path: 'docs/evidence/2026-10-28-operations-overview.md',
    counts: null,
    commit: commits.foundation212,
    environment:
      'Windows / in-app browser / current admin overview actions, narrow keyboard layout and foreign-record denial',
  },
  backup212: {
    path: 'docs/evidence/2026-10-28-operations-overview/publication.json',
    counts: null,
    commit: commits.foundation212,
    environment:
      'Windows / complete source-history bundle / fresh clean clone and fsck; same device only, no production data restore',
  },
};
const executions = {};
for (const [id, definition] of Object.entries(definitions)) {
  const bytes = await readFile(new URL(definition.path, root));
  const raw = bytes.toString('utf8');
  if (definition.counts) {
    const actual = [...raw.matchAll(/(?:ℹ|#) pass (\d+)/g)].map((match) => Number(match[1]));
    assert.deepEqual(actual, definition.counts, `Unexpected passed counts in ${id}`);
    for (const [kind, value] of [
      ...raw.matchAll(/(?:ℹ|#) (fail|cancelled|skipped|todo) (\d+)/g),
    ].map((match) => [match[1], Number(match[2])]))
      assert.equal(value, 0, `${id} has ${kind}`);
  }
  executions[id] = {
    ...definition,
    sha256: textHash(bytes),
    hashScope: 'UTF-8 text with CRLF normalized to LF; raw log contents otherwise retained',
    observedDate: definition.observedDate ?? '2026-10-28',
    coverage:
      'Limited to the named tests and environment. Not a complete acceptance-case or release-gate pass.',
  };
}
// Each entry is a reviewed scope statement, not a pass inferred from a suite total.
const reviewed = [
  [
    1,
    'reserved',
    [],
    'Header artefact reconciled to 24 substantive original findings; stable R IDs preserved.',
    'No product defect or product test pass is attached to the reserved header ID.',
    'Retain the correction and validate the original report when changing mappings.',
  ],
  [
    2,
    'partial',
    [
      'videoSql287',
      'videoApi287',
      'videoSigned287',
      'api212',
      'signed212',
      'admin212',
      'staffSql248',
      'staffApi248',
      'staffSigned248',
      'staffBrowser248',
      'staffHttpDomain269',
      'staffHttpSdk269',
      'staffHttpApi269',
      'staffHttpFocused269',
      'staffIssueAdmin272',
      'staffIssueSql272',
      'staffIssueConnected272',
      'staffIssueBrowser272',
      'staffIssueBuild272',
      'submissionAdmin281',
      'submissionReference281',
      'submissionBrowser281',
      'recipientDomain275',
      'recipientSdk275',
      'recipientAdmin275',
      'recipientApi275',
      'recipientFocused275',
      'recipientConnected275',
      'recipientPreview275',
      'recipientBrowser275',
      'recipientBuild275',
    ],
    'Current signed customer, revoked and foreign actor denials; server-owned staff access and guarded listing commands. Separate default-off signed invitation HTTP/SDK now connects to isolated SQL, with metadata-only lost disclosure recovery and no membership reactivation on replay. Separately enabled admin issuance now has verified BFF/controller and actual browser reveal/discard, retained recovery/reload, revocation and current issued/used state reads. Separately signed nonmember acceptance now connects through identity-only session, strict BFF/controller/UI and GET recovery. Actual browser used-state, revocation and existing-member refusal plus signed replay-without-reactivation composition are verified locally.',
    'Production identity, native route bypass and deployed storage permissions still require verification.',
    'Complete the real identity/browser/native denial matrix on the release candidate.',
  ],
  [
    3,
    'partial',
    [
      'videoAuthorReference290',
      'videoAuthorBrowser290',
      'videoSql287',
      'videoSigned287',
      'api212',
      'signed212',
      'sdk212',
      'media213',
      'staffSql248',
      'staffApi248',
      'staffSigned248',
    ],
    'Current company/assignment checks, exact operation recovery and raw viewing-table denial.',
    'Exports, subscriptions and full production pooled/storage isolation are not accepted.',
    'Implement and test scoped export/session/job paths, then rerun the complete two-company matrix.',
  ],
  [
    4,
    'partial',
    [
      'hostedComposition579',
      'privateOwnedWebBootstrap565',
      'privateOwnedFloorPlanTransport564',
      'privateOwnedFloorPlanOwner563',
      'privateOwnedFloorPlanHttp562',
      'privateOwnedNativeFloorPlanCore561',
      'privateOwnedFloorPlanRuntimeDatabase560',
      'privateOwnedFloorPlanResourceAdmission559',
      'privateOwnedFloorPlanSql558',
      'privateFloorPlanResourceCustody557',
      'privateFloorPlanNativeResources556',
      'privateFloorPlanExplicitRetry555',
      'privateFloorPlanSealedController554',
      'privateFloorPlanSealedOriginals553',
      'privateFloorPlanSqlRevocation552',
      'privateFloorPlanImages551',
      'referenceStoredReviewImages550',
      'referenceUnsentDeparture549',
      'referenceTransitionProcess548',
      'referenceTransitionUi547',
      'referenceTransitionRefusal546',
      'referenceTransitionFoundation545',
      'referenceDraftProcess544',
      'referenceDraftBrowser543',
      'referenceDraftFoundation542',
      'referenceCreationBrowser541',
      'referenceCreationOwnedLedger540',
      'referenceCreationAccess539',
      'referenceCreationAccessBrowser539',
      'referenceCreationCleanup538',
      'referenceCreationCleanupBrowser538',
      'referenceCreationScreen537',
      'referenceCreationBrowser537',
      'referenceRestart536',
      'referenceRestartBrowser536',
      'referenceScreen535',
      'referenceBrowser535',
      'referenceRecovery534',
      'referenceSignedHttp534',
      'privateBrowser533',
      'privateAllocation533',
      'privateBrowser532',
      'privateMigration532',
      'privateBrowser530',
      'privateProof530',
      'privateBrowser483',
      'privateReviewer483',
      'operations212',
      'api212',
    ],
    'Verified543 connects the encrypted draft editor and verifies actual file transfer after tab closure for both authors/new and legacy originals on Windows/Linux, with same running ephemeral SQL processes and no duplicate save. Draft full-process/revocation, moderation and unsent navigation remain open. Verified542 adds the reference-draft encrypted original, exact historical migration/readback and signed admin/agent lost-save receipt recovery; draft UI, moderation consumers and unsent navigation remain open. Verified541 adds actual encrypted-file creation recovery across tab closure and full launcher/Next/API/JWKS/SQL replacement for admin/agent new/legacy originals, Windows DPAPI and Linux disposable wrapping, current SQL membership/assignment denial and exact historical GET without duplicate creation. Remaining draft/moderation consumers and unsent-fact navigation stay open. Verified540 adds actual owned creation signed API/JWKS/file-backed SQL process recovery for admin and agent, current membership and assignment denial/restoration, preserved creation receipts/history and no extra POST. Missing/ordinary/cross-profile/partial ledgers are refused without repair. Encrypted-file and fresh-Next/browser creation remain open. Verified539 adds authoritative current creation access without assuming target existence: SQL checks current membership/role, operation ownership and assignment; the BFF requires the correlated read before returning original data.262 controlled cases preserve261 prior plus1 refusal/retry case; SQL/signed HTTP/strict SDK/domain and both signed creation journeys passed in all-seven exact-source CI. SQL-backed creation reassignment UI and full process/file recovery remain open. Verified538 closes the confirmed target-only metadata reload window: exact composite receipt cleanup precedes ciphertext release; reload/review send no duplicate, explicit next send uses fresh target/operation IDs, and competing metadata preserves both records.261 controlled cases preserve259 prior plus2 cleanup checks; all seven exact-source CI jobs passed. Verified537 converts the maintained creation screen to a distinct complete encrypted original, non-allocating canonical migration, memory-only review and full readback before sending.259 controlled cases preserve249 prior plus10 creation cases, and two signed admin/agent HTTP/SQL creation journeys verify committed lost-reply exact GET recovery without another POST. All seven exact-source CI jobs passed; persistent creation process and post-creation resource eligibility remain open. Verified536 adds four real reference browser profiles for admin/agent and new/legacy originals, each platform30 assertion groups. Full graceful launcher/Next replacement, exact encrypted file recovery after tab closure, historical2 while current3, current membership and agent assignment refusals, immutable SQL inspection and GET-only composite release passed. Windows CurrentUser DPAPI and Linux disposable wrapping remain distinct; all seven exact-source CI jobs passed. Verified535 wires the reference revision screen to complete encrypted readback before dispatch, explicit migration, encrypted files/cancellation, cross-listing return and exact composite GET release. All seven exact-source CI jobs passed;249 controlled Next browser cases preserve236 prior and add13 reference cases, with two signed HTTP/SQL admin and agent journeys. Reference creation persistent SQL browser/process restart remains open. Verified534 introduced the distinct complete command/historical catalogue sealed foundation. Verified533 adds current-authorized cross-listing return/export and competing-original GET recovery; four Linux SQL-backed profiles32 assertions and two modified Windows DPAPI profiles19 assertions. Published532 covers explicit ordinary legacy migration. Ordinary SQL-backed UI fresh-process recovery and role denial distinguish Windows DPAPI from Linux disposable wrapping. Separate settings SQL browser10/PostgreSQL75 and older reviewer proof remain linked. No complete acceptance claim.',
    'SQL-backed creation resource-reassignment UI and persistent process recovery, reference draft/moderation and other remaining consumers, complete SSR/RSC/router/history behavior, provider/native sessions and storage, abrupt crash/power-loss and complete subscription teardown remain unverified. Ordinary owned synthetic migration and bounded file/target recovery do not establish complete AC-004 acceptance.',
    'Finish remaining consumer read/write lifetimes and private server-payload removal; then verify actual cache/history, provider-backed logout/expiry, native storage and subscriptions.',
  ],
  [
    5,
    'partial',
    [
      'floorRequest307',
      'floorWorker305',
      'floorMedia302',
      'videoSuccessor302',
      'approvedVideoDomain294',
      'approvedVideoSdk294',
      'approvedVideoApi294',
      'approvedVideoAdmin295',
      'approvedVideoWeb296',
      'approvedVideoNative297',
      'approvedVideoNativeTypes297',
      'approvedVideoReference298',
      'approvedVideoSql298',
      'approvedVideoAdminBuild298',
      'approvedVideoWebBuild298',
      'approvedVideoBrowser298',
      'videoAuthorAdmin290',
      'videoAuthorFocused290',
      'videoAuthorReference290',
      'videoAuthorBuild290',
      'videoAuthorFormat290',
      'videoAuthorBrowser290',
      'videoSdk287',
      'videoSql287',
      'videoSigned287',
      'videoEvidence287',
      'media216',
      'signed216',
      'admin216',
      'browser216',
      'database215',
    ],
    'Actual browser Cancel at third upload preserved two photos and recovered the original confirmed stop. Live original-instance retirement/drain, exact authorized incomplete workspace cleanup, verified/reference protection and uncertainty guards passed locally.',
    'Production provider retention/schedule/alerts, hosted process isolation and actual Android/iOS/operator interruption journeys remain open.',
    'Verify staged provider lifecycle and actual devices; historical journals never grant new cleanup authority.',
  ],
  [
    6,
    'not_run',
    [],
    'No replacement production password UI has been accepted.',
    'Provider login/reset/reveal UI and keyboard/screen-reader checks remain open.',
    'Choose the controlled identity integration and test only dummy passwords.',
  ],
  [
    7,
    'partial',
    ['search210', 'operations212', 'mobile211', 'signed212'],
    'Current web/admin routes and builds run; local API errors fail safely; mobile controller fallback and Android export pass.',
    'Cold native/deep-link/chunk-failure recovery across actual devices and a second browser remains unverified.',
    'Run the complete boot/deep-link/recovery matrix on the release applications.',
  ],
  [
    8,
    'partial',
    [
      'domain212',
      'api212',
      'sdk212',
      'admin212',
      'catalogueBrowser278',
      'catalogueRendered278',
      'submissionAdmin281',
      'submissionReference281',
      'submissionRetention281',
      'submissionBrowser281',
      'submissionBuild281',
      'catalogueAudit284',
      'catalogueBuild284',
      'catalogueDomain284',
      'catalogueSdk284',
      'catalogueApi284',
      'catalogueSql284',
      'catalogueComposition284',
      'catalogueWeb284',
      'catalogueMobile284',
    ],
    'Positive exact minor-unit, purpose/period and client/server validation have executed coverage.',
    'Current combined exact-price/fees/reference browser save and recovery278 and connected author submit/withdraw281 are verified. Literal local catalogue build06-1 accepted after criterion mapping and fresh domain343/SDK333/API355/SQL73/composition34/web114/native-model24 checks284. Controlled configuration/schema admission and rollback, normalized import and complete create/edit/UI/direct-bypass release combinations remain open.',
    'Implement controlled release admission/upgrade and execute the complete boundary/import matrix; local build acceptance does not close this release case.',
  ],
  [
    9,
    'partial',
    ['searchControls577', 'ownedAndroid569', 'nativePilot568', 'search210', 'api212', 'sdk212'],
    'Actual browser and SQL/API strict Over, inclusive endpoints and one-cent rental/sale neighbours verified. Both configured Android guest screens additionally selected the exact inclusive20000.00 min/max studio0 publication.',
    'Full native boundary-triplet/physical-device and final deployed catalogue range acceptance remain open.',
    'Repeat the same boundary triplets on native devices and release deployment.',
  ],
  [
    10,
    'partial',
    [
      'hostedComposition579',
      'searchControls577',
      'syntheticRegression579',
      'completeMobile577',
      'ownedAccountRealtime578',
      'ownedAccountSample578',
      'customerPilot575',
      'ownedGallery574',
      'nativeFilters573',
      'search210',
      'mobile211',
    ],
    'Actual web filters/pages/detail-back/refresh/reset and mobile storage ordering pass. Original573/574/575 artifacts already verify basic exact-cent/studio Android process restore, durable clear and company isolation; those existing executions are now correctly mapped here. New577 complete-form model/storage checks pass with all8 application-source CI jobs.',
    'Complete-form577 native choices/process restore/clear and the full physical/operator/back-behaviour release matrix remain unverified.',
    'Inspect the actual577 full-filter run, then finish physical/operator/back-behaviour acceptance without substituting earlier basic-filter proof.',
  ],
  [
    11,
    'partial',
    ['search210', 'operations212', 'domain212', 'browser217', 'web217'],
    'Exact web/admin KES and period presentation observed, including connected public base/recurring/deposit/initial figures at320px; domain money rules tested.',
    'Favourites and actual mobile exact-price presentation are incomplete or unverified.',
    'Build favourites and verify the neighbouring prices in every listed surface.',
  ],
  [
    12,
    'partial',
    [
      'domain212',
      'api217',
      'sdk212',
      'admin212',
      'operations212',
      'browser217',
      'web217',
      'catalogueAudit284',
      'catalogueDomain284',
      'catalogueComposition284',
      'catalogueWeb284',
      'catalogueMobile284',
    ],
    'Exact fee/period/quote-required contract, submitted review and connected public named fees/deposit/initial subtotals are verified locally, including320px disclosure.',
    'Local normalized authoring/fees build accepted284; full actual native fee disclosure and normalized import/release boundary acceptance remain open.',
    'Repeat all known/unknown fee cases through normalized authoring and actual native devices.',
  ],
  [
    13,
    'partial',
    [
      'searchControls577',
      'domain212',
      'api212',
      'signed212',
      'search210',
      'catalogueAudit284',
      'catalogueDomain284',
      'catalogueApi284',
      'catalogueSql284',
      'catalogueComposition284',
    ],
    'Canonical types/purpose and synthetic public/ordinary staff data are validated.',
    'Local normalized catalogue implementation accepted284; normal deployment/schema promotion and complete all-type import/unknown-type handling remain unaccepted.',
    'Verify controlled deployment promotion/rollback and all-type import/display scenarios against the release candidate.',
  ],
  [
    14,
    'partial',
    [
      'searchControls577',
      'syntheticRegression579',
      'completeMobile577',
      'ownedAccountRealtime578',
      'ownedAccountSample578',
      'customerPilot575',
      'ownedGallery574',
      'nativeFilters573',
      'nativeGallery572',
      'nativeGallery571',
      'nativePause570',
      'ownedAndroid569',
      'nativePilot568',
      'search210',
      'api212',
      'domain212',
    ],
    'Actual exact7/8/9/10 and7+ search, studio0 and distinct private/shared bathroom results verified. Studio0 selection additionally passed through both actual Android guest screens.',
    'Other native room boundaries and all create/edit/import routes still need the complete matrix.',
    'Verify retained numeric room data through normalized authoring/import and native journeys.',
  ],
  [
    15,
    'partial',
    ['domain212', 'sdk212'],
    'Shared validation/normalization contracts have executed test coverage.',
    'Real business contact ownership and actual call/WhatsApp handoff across devices are unverified.',
    'Verify the approved company destination and device handoff without sending unsolicited messages.',
  ],
  [
    16,
    'partial',
    ['api212', 'admin212', 'signed212', 'operations212'],
    'Guarded review/version rules and an actual deliberate rejection/readback/queue refresh observed.',
    'Full deployed image-backed operator decision matrix and real pooled races remain open.',
    'Repeat approved-snapshot/edit/rejection/pause/conflict journeys with verified image bytes in staging.',
  ],
  [
    17,
    'partial',
    ['pilotViewing567', 'api212', 'signed214', 'admin214', 'calendar214', 'operations212'],
    'Current authorized Nairobi calendar and fresh inspection links verified through reschedule, renewed phone agreement, cancellation, six retained states, unscheduled request/proposal and reassignment. Capture-only uncertainty recovers the original record without sending; external delivery is explicitly unavailable.',
    'Outbound provider/consent/cadence/failure reconciliation and native/operator acceptance remain open; capture records are not delivered notifications.',
    'Integrate the controlled notification provider and verify failed/delayed/suppressed delivery with an approved test destination, then complete native/operator journeys.',
  ],
  [
    18,
    'partial',
    ['media216', 'signed217', 'admin216', 'browser216', 'api217', 'browser217'],
    'Actual signed/native0/3/4/12/13 and duplicate-finalize checks passed. Browser0/3 submission refusal, four and twelve decoded images, disabled thirteenth selection and twelve-image pending confirmation observed.',
    'Actual native devices, hosted concurrent catalogue/gallery changes and operator acceptance remain open; no browser4-image submit in this run is claimed.',
    'Repeat the photo boundary/recovery matrix on release devices and staging; retain independent API thirteenth refusal.',
  ],
  [
    19,
    'partial',
    [
      'videoDomain287',
      'videoSdk287',
      'videoApi287',
      'videoSql287',
      'videoEvidence287',
      'videoTypes287',
      'videoFormat287',
      'videoPreview287',
      'media216',
      'signed217',
      'admin216',
      'browser216',
      'api217',
      'database217',
      'browser217',
    ],
    'Actual codec format/metadata/corrupt/dimension/byte caps and upload recovery passed. Public bytes now require current approved/fresh publication and matching native seals before/after I/O; four actual anonymous WebPs decoded and pause denied later access.',
    'Production object provider access and actual device interruption/oversized-selection matrix remain open.',
    'Verify deployed object isolation and complete invalid/oversized device selections with approved test bytes.',
  ],
  [
    20,
    'not_run',
    [],
    'Guest enquiry validation is a separate implemented feature and is not signed-in feedback acceptance.',
    'Signed-in feedback author binding, blank refusal and counter behavior remain unimplemented or unverified.',
    'Implement scoped feedback if retained in launch scope and execute the separate acceptance case.',
  ],
  [
    21,
    'not_run',
    [],
    'No claim of verified call/WhatsApp ownership or an implemented fake-listing report/triage loop.',
    'Business contact handoff, durable report receipt and admin resolution remain open.',
    'Build and test a private rate-limited report/triage loop plus approved contact destinations.',
  ],
  [
    22,
    'deferred',
    [],
    'Payments, transaction booking and commission ledgers are intentionally outside the recorded pilot scope.',
    'No ledger/payment/commission functionality or nonzero transaction test is claimed.',
    'Retain truthful unavailable navigation and future acceptance criteria; obtain explicit scope change before implementing money flows.',
  ],
  [
    23,
    'partial',
    ['operations212', 'admin212'],
    'Operations empty/populated queues, current authorized actions and generic denial/unavailable states are implemented and locally observed.',
    'Report/support queue and complete unavailable-module navigation audit remain open.',
    'Build retained support/report workflows and verify their empty/loading/error/disabled states.',
  ],
  [
    24,
    'partial',
    [
      'keyboard222',
      'web222',
      'search210',
      'operations212',
      'admin212',
      'mobile211',
      'browser217',
      'web217',
    ],
    'Main/search/native approach focus corrected and observed;13-control keyboard sequence, form/gallery/navigation and320/390/1280 reflow complement connected boundary/gallery evidence.',
    'No complete WCAG2.2AA, assistive-technology, 320px/200% text or Android/iOS process audit has passed.',
    'Run and remediate the complete accessibility/browser/device matrix.',
  ],
  [
    25,
    'not_run',
    [],
    'Company policy approval is not inferred from a configured text or notice-version field.',
    'Reviewed finished company-specific policies, contacts and accountable reviewer remain open.',
    'Obtain approved policy content and verify every page/link/form notice version.',
  ],
  [
    26,
    'partial',
    [
      'syntheticRegression579',
      'completeMobile577',
      'ownedAccountRealtime578',
      'ownedAccountSample578',
      'customerPilot575',
      'ownedGallery574',
      'nativeFilters573',
      'nativeGallery572',
      'nativeGallery571',
      'nativePause570',
      'ownedAndroid569',
      'nativePilot568',
      'connectedPilot566',
      'api212',
      'sdk212',
      'signed212',
      'admin212',
    ],
    'Guest/staff enquiry validation, idempotency/recovery, denial and rate-control suites pass locally. Both actual Android guest screens retained one original enquiry across a dropped committed reply and same-task background/resume, then recovered one receipt with no automatically confirmed viewing.',
    'Production distributed abuse control and hosted durable delivery/operator acceptance remain open.',
    'Verify the configured distributed rate provider and persistent staging enquiry receipt under lost responses.',
  ],
  [
    27,
    'partial',
    ['connectedPilot566', 'search210', 'api212', 'signed212', 'admin212'],
    'Actual assignment, contact, follow-up reschedule/closure and role-limited queue journeys verified.',
    'Production identity/persistence, operator review and native journeys remain open.',
    'Repeat assignment/history/closure on the release candidate with a Realtime operator.',
  ],
  [
    28,
    'partial',
    [
      'hostedComposition579',
      'syntheticRegression579',
      'completeMobile577',
      'ownedAccountRealtime578',
      'ownedAccountSample578',
      'customerPilot575',
      'ownedGallery574',
      'nativeFilters573',
      'nativeGallery572',
      'nativeGallery571',
      'nativePause570',
      'ownedAndroid569',
      'nativePilot568',
      'connectedPilot566',
      'signed212',
      'mobile211',
      'secondBrand309',
      'secondBrandBrowser309',
    ],
    'Two synthetic company contexts and shared configuration are exercised without a code fork, including both actual Android viewing-request/original-receipt journeys.',
    'Full web/mobile/admin identity/contact/storage/cache/notification second-brand acceptance remains open.',
    'Run the entire configured second-brand flow including notifications and device storage separation.',
  ],
  [
    29,
    'partial',
    [
      'syntheticRegression579',
      'completeMobile577',
      'ownedAccountRealtime578',
      'ownedAccountSample578',
      'customerPilot575',
      'ownedGallery574',
      'nativeFilters573',
      'nativeGallery572',
      'nativeGallery571',
      'nativePause570',
      'domain212',
      'api217',
      'signed217',
      'operations212',
      'database217',
      'browser217',
    ],
    'Availability guards,720-hour stale queue and public image SQL eligibility distinguish fresh/paused/stale/foreign stock. Actual browser pause removes newly requested bytes/public page; resume restores four decoded images.',
    'The complete21/30-day prompt/public exclusion/reconfirmation matrix on deployed applications remains open.',
    'Verify exact cutoff neighbours and restoration/pause/archive precedence in current UI and staging.',
  ],
  [
    30,
    'partial',
    ['api212', 'sdk212', 'media213'],
    'Private/public projection and current role restrictions have bounded executed evidence.',
    'Audited export, retention dry-run/holds, deletion and restore re-deletion are incomplete.',
    'Implement scoped lifecycle/export controls and execute reviewed dry-run plus restore re-deletion.',
  ],
  [
    31,
    'not_run',
    [],
    'A read-only synthetic import preview does not establish a staged migration.',
    'Authorized source export, durable idempotent import, checksum/count reconciliation and rollback remain open.',
    'Resolve source rights/account access and perform an isolated approved staging rehearsal.',
  ],
  [
    32,
    'partial',
    ['backup212'],
    'Same-device source bundle, fresh clean clone and fsck passed for checkpoint212; source history only.',
    'Independent database/media/config restore, agreed recovery targets and recovery timing remain open.',
    'Create an approved independent backup and restore the complete staged platform into isolation.',
  ],
  [
    33,
    'not_run',
    [],
    'KES10,000 remains a planning/client price baseline, not measured cost or profit.',
    'Per-company metering,70/85/100% alerting and throttles remain unimplemented or unverified.',
    'Implement measured usage and test budget alerts without purchasing services.',
  ],
  [
    34,
    'partial',
    ['apiLab222', 'webLabFailed222', 'webLab222'],
    'Actual1000-listing/two-company loopback lab measured48 reads/4 clients, p95=536.007ms; current production demo web warm p95 headers<=44.437ms. Original five-second cold failure retained; limits fixed before measurement.',
    'Actual media/slow-network, private workload, hosted PostgreSQL/provider capacity and field Web Vitals remain unmeasured.',
    'Repeat the bounded lab in approved staging with actual media/private workloads and collect consented field metrics before a production capacity decision.',
  ],
  [
    35,
    'partial',
    ['api212', 'signed212', 'media213', 'admin212'],
    'Exact-version commands, once-only attempts, stale/refusal/uncertainty and immutable-history guards execute locally.',
    'True independent PostgreSQL connection races, crash recovery and production notification rollback remain open.',
    'Run independent pooled-session races and rollback/delivery integrity cases on approved staging.',
  ],
];
assert.equal(reviewed.length, 35);
const entries = cases.map((item, index) => {
  const [number, status, evidence, observed, remaining, nextAction] = reviewed[index];
  assert.equal(number, index + 1);
  if ([2, 3, 19, 30, 35].includes(number))
    evidence.push('authorizationReview223', 'authInventory223', 'authRoles223', 'authStorage223');
  if ([19, 35].includes(number)) evidence.push('browserReport223', 'signedReport223');
  if ([2, 3, 4].includes(number))
    evidence.push(
      'customerDomain311',
      'customerSql311',
      'customerSigned313',
      'customerApi313',
      'customerSdk313',
    );
  if ([2, 3, 4, 11, 28].includes(number))
    evidence.push(
      'customerMaintain315',
      'customerWeb315',
      'customerBuild315',
      'customerBrowser315',
    );
  evidence.forEach((key) => assert.ok(executions[key], `Missing evidence ${key}`));
  const originalFinding =
    index > 0 && index < 25
      ? { priority: findings[index - 1][0], title: findings[index - 1][1], sourceRow: index }
      : null;
  return {
    ...item,
    originalFinding,
    status,
    releaseCasePassed: false,
    evidence,
    observed,
    remaining,
    nextAction,
    owner: 'Boniface + Codex',
    gapId: number === 1 ? null : `GAP-${item.id}`,
  };
});
const fixes = [
  {
    id: 'FIX-568-01',
    cases: ['AC-026'],
    problem:
      'The shared SDK public barrel and synthetic enquiry handler imported each other at runtime, exposing a require-cycle warning overlay in the Android development pilot.',
    status: 'retested_in_stated_environment',
    evidence: 'nativePilot568',
    before: 'docs/evidence/native568-filters-realtime-estates-failure.xml',
    remaining:
      'The bounded two-company Expo Go journey and shared-SDK regression pass. Physical devices, hosted providers, app-kill recovery and complete release enquiry acceptance remain open.',
  },
  {
    id: 'FIX-568-02',
    cases: ['AC-009', 'AC-014'],
    problem:
      'Opening a native catalogue listing retained the results scroll offset and hid the selected title and first price/details above the viewport.',
    status: 'retested_in_stated_environment',
    evidence: 'nativePilot568',
    before: 'docs/evidence/native568-selected-realtime-estates-failure.xml',
    remaining:
      'Both configured Android screens now open the selected detail at the top and preserve the unresolved enquiry during same-task resume. Complete device/navigation/filter/gallery and release matrices remain open.',
  },
  {
    id: 'FIX-567-01',
    cases: ['AC-017'],
    problem:
      'The shared displayed viewing time omitted milliseconds from the exact saved proposal and agreement.',
    status: 'retested_in_stated_environment',
    evidence: 'pilotViewing567',
    before: 'docs/evidence/recovery567-time-before.txt',
    remaining:
      'The bounded compiled browser confirmation/recovery passes for both synthetic companies. Physical devices, hosted provider delivery and complete operator viewing acceptance remain open.',
  },
  {
    id: 'FIX-278-01',
    cases: ['AC-008', 'AC-011'],
    problem:
      'Reference creation/editing fee labels and native controls ran together at390px, obscuring exact amounts and classifications despite no page overflow.',
    status: 'retested_in_stated_environment',
    evidence: 'catalogueBrowser278',
    before: 'docs/evidence/catalogue278-narrow.jpg',
    remaining:
      'After correction all5 fee text/select controls are separate48px-high rows within the narrow client width in both creation and editing. Physical device/AT/operator acceptance and reference submission workflow remain open.',
  },
  {
    id: 'FIX-261-01',
    cases: ['AC-002', 'AC-030'],
    problem:
      'Staff invitation lifetime/expiry used statement start instead of the decision wall clock; branch/capture/revocation writers also lacked the coordinated post-company-lock authority check.',
    status: 'retested_in_stated_environment',
    evidence: 'staffDecisionSql261',
    before: 'docs/evidence/staff-lock261-negative.txt',
    remaining:
      'Clock-only negative control reproduces both timing failures;23 focused SQL checks pass. Authority loss is a single-session injection. Hosted concurrent lock/role/expiry races remain open. Connected synthetic recipient redemption is now verified in checkpoint275; actual browser clock crossing and production-provider identity remain open.',
  },
  {
    id: 'FIX-248-01',
    cases: ['AC-002', 'AC-007'],
    problem:
      'Development staff BFF rejected canonical forwarded metadata automatically added by the installed Next Node adapter.',
    status: 'retested_in_stated_environment',
    evidence: 'staffBoundary248',
    before: 'docs/evidence/staff-boundary248-before.txt',
    remaining:
      'Exact loopback metadata is transport-only; actual owned browser branch/capture/revocation GET recovery also observed. Production proxy/provider/device acceptance remains open.',
  },
  {
    id: 'FIX-216-01',
    cases: ['AC-005', 'AC-030'],
    problem: 'Retired byte handler parsed route/identity before refusing new admission.',
    status: 'retested_in_stated_environment',
    evidence: 'signed216',
    before: 'docs/evidence/2026-10-28-live-media-retirement/pipeline-focused.txt',
    remaining:
      'Outer fence now refuses before body/identity/SQL; production hosting/retention remains open.',
  },
  {
    id: 'FIX-216-02',
    cases: ['AC-005', 'AC-019'],
    problem:
      'Failed native conversion PUT described confirmed failure while original GET described processing.',
    status: 'retested_in_stated_environment',
    evidence: 'signed216',
    before: 'docs/evidence/2026-10-28-live-media-retirement/native-photo-boundaries.txt',
    remaining:
      'Matching retained failure facts are descriptive only; no new launch/deletion authority and no unknown-containment success.',
  },
  {
    id: 'FIX-210-01',
    cases: ['AC-010', 'AC-024'],
    problem: 'Invalid GeoJSON disabled the interactive Clear area control.',
    status: 'retested_in_stated_environment',
    evidence: 'search210',
    remaining: 'Full device/assistive-technology acceptance remains open.',
  },
  {
    id: 'FIX-211-01',
    cases: ['AC-003', 'AC-009', 'AC-030'],
    problem:
      'Ordinary property assignment dropped or reinterpreted an own __proto__ query key before validation.',
    status: 'retested_in_stated_environment',
    evidence: 'sdk212',
    marker: 'both public searches reject an own __proto__ query key before any network request',
    remaining: 'No privilege compromise is asserted; production security matrix remains open.',
  },
  {
    id: 'FIX-212-01',
    cases: ['AC-002', 'AC-003'],
    problem: 'Initial overview implementation queried a viewing table denied to the runtime role.',
    status: 'retested_in_stated_environment',
    evidence: 'api212',
    before: 'docs/evidence/2026-10-28-operations-overview/initial-direct-read-denied.txt',
    remaining:
      'Fixed through a narrow SQL function; raw-table denial retained. No wider grants added.',
  },
  {
    id: 'FIX-212-02',
    cases: ['AC-007'],
    problem: 'New admin imports lacked extensions required by the test compiler.',
    status: 'retested_in_stated_environment',
    evidence: 'admin212',
    before: 'docs/evidence/2026-10-28-operations-overview/admin-tests.txt',
    remaining: 'Full native/startup/device acceptance remains open.',
  },
];
for (const fix of fixes) {
  if (fix.marker) assert.ok((await read(executions[fix.evidence].path)).includes(fix.marker));
  if (fix.before) fix.beforeSha256 = textHash(await readFile(new URL(fix.before, root)));
}
const data = {
  schemaVersion: 1,
  updatedAt: '2026-12-22',
  owner: 'Boniface + Codex',
  purpose: 'Execution traceability, not product or release acceptance',
  originalReport: {
    path: originalSource,
    snapshot: originalSnapshot,
    sha256: hash(originalBytes),
    substantiveFindings: 24,
    reservedHeader: 'R-001',
    registeredLegacyChecks: 260,
    legacyResultsAreReplacementPasses: false,
  },
  catalogue: {
    path: 'docs/acceptance-catalogue.md',
    sha256: textHash(catalogue),
    hashScope: 'UTF-8 text with CRLF normalized to LF',
    caseCount: 35,
  },
  executions,
  cases: entries,
  fixes,
  acceptedReleaseGates: 0,
  limits:
    'Suite totals overlap. Case states and remaining gaps govern interpretation; no complete product acceptance case or launch gate is inferred from this index.',
};
const md = [
  '# Replacement acceptance status and defect/retest index',
  '',
  `Updated ${data.updatedAt}. All 24 substantive vendor findings plus reserved R-001 and all 35 replacement acceptance cases are linked below. This is maintained traceability, **not release acceptance**. No legacy PASS is imported as a replacement PASS.`,
  '',
  'Case states deliberately distinguish partial evidence, not run, deferred and the reserved header. Every unresolved case has a named gap and next action. Test counts overlap and must not be added into a platform completion figure.',
  '',
  '## Execution records',
  '',
  '| ID | Evidence at source commit | Actual scope |',
  '| --- | --- | --- |',
  ...Object.entries(executions).map(
    ([id, e]) =>
      `| ${id} | [${e.path.replace('docs/', '')}](${e.path.replace('docs/', '')}) · ${e.commit.slice(0, 7)} | ${e.counts ? e.counts.join(' + ') + ' passed; ' : ''}${e.environment} |`,
  ),
  '',
  '## Requirements, cases and open gaps',
  '',
  ...entries.flatMap((entry) => [
    `### ${entry.id} — ${entry.title}`,
    '',
    `**${entry.requirement ?? 'Additional replacement gate'} · ${entry.status} · ${entry.gapId ?? 'reserved correction'}**`,
    entry.originalFinding ? `Original finding: ${entry.originalFinding.title}.` : '',
    `Expected: ${entry.expected}`,
    `Observed: ${entry.observed}`,
    `Evidence: ${entry.evidence.length ? entry.evidence.map((id) => `[${id}](${executions[id].path.replace('docs/', '')})`).join(', ') : 'No product execution pass attached.'}`,
    `Still open: ${entry.remaining}`,
    `Next: ${entry.nextAction} Owner: ${entry.owner}.`,
    '',
  ]),
  '## Fixed defects and bounded retests',
  '',
  ...fixes.flatMap((fix) => [
    `- **${fix.id}** (${fix.cases.join(', ')}): ${fix.problem} Retest: [${fix.evidence}](${executions[fix.evidence].path.replace('docs/', '')}); ${fix.status}. ${fix.before ? `[Initial failure](${fix.before.replace('docs/', '')}). ` : ''}${fix.remaining}`,
  ]),
  '',
  '## Maintenance',
  '',
  'Update the reviewed scope statements and source commits in `scripts/acceptance-status.mjs` only after inspecting executed results. Run `node scripts/acceptance-status.mjs --write`, then `node scripts/acceptance-status.mjs`. The check verifies exact original finding/case coverage, report hashes, declared pass counts, no skipped/failed cases in those named suites, source ancestry and retained failure/retest links. A suite pass never automatically closes an acceptance case or release gate. Preserve older raw evidence and state exactly what a new run changes.',
  '',
].join('\n');
const json = JSON.stringify(data, null, 2) + '\n';
const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const evidenceLinks = (keys) =>
  keys
    .map((id) => `<a href="${escape(executions[id].path.replace('docs/', ''))}">${escape(id)}</a>`)
    .join(' · ');
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Replacement acceptance evidence and remaining work</title><style>
*{box-sizing:border-box}body{margin:0;background:#f5f3ee;color:#252321;font:16px/1.6 system-ui,sans-serif}main{max-width:1100px;margin:auto;padding:30px 24px}a{color:#5e0202}a:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #286078;outline-offset:4px}h1{font-size:clamp(30px,5vw,50px);line-height:1.15;max-width:850px}h2{font-size:25px}header p{max-width:850px}.notice{padding:20px;background:#fff4dd;border-left:4px solid #8c5916}.metrics{display:flex;gap:16px;flex-wrap:wrap;margin:24px 0}.metrics span{background:white;padding:14px 20px;border:1px solid #dcd6cc;border-radius:12px}.metrics strong{display:block;font-size:27px}.filters{display:flex;flex-wrap:wrap;gap:18px;background:white;padding:20px;border-radius:12px}.filters label{display:grid;gap:5px;flex:1;min-width:180px}input,select{font:inherit;min-height:48px;width:100%;padding:8px;border:1px solid #8c8278;border-radius:6px}article{border:1px solid #dcd6cc;background:white;border-radius:12px;padding:22px;margin:16px 0;overflow-wrap:anywhere}article h3{font-size:20px;margin:0}article p{margin:12px 0}.state{display:inline-block;border:1px solid #8c8278;border-radius:30px;padding:2px 12px;margin:10px 0;font-size:14px}details{border-top:1px solid #ddd6cc;padding-top:12px}summary{cursor:pointer;min-height:44px;display:list-item;color:#5e0202;font-weight:600}small{display:block;color:#61594f}code{font-size:14px}footer{margin:40px 0} [hidden]{display:none!important}@media(max-width:500px){main{padding:20px 16px}.filters{display:block}.filters label+label{margin-top:16px}article{padding:18px}.metrics span{flex:1;min-width:120px}}
</style><main><header><a href="index.html">← Delivery checklist</a><p>INDEPENDENT REBUILD / ACCEPTANCE EVIDENCE / 20 DECEMBER 2026</p><h1>What was checked. What still needs work.</h1><p>Each original finding now leads to a replacement case, bounded execution evidence and an explicit next action. Old vendor results are historical evidence.</p><p class="notice"><strong>No release acceptance is implied.</strong> Partial checks, not-run cases and deferred modules stay explicit. Suite totals overlap. Actual devices, provider/account facts, operator UAT and cutover gates remain open.</p></header><div class="metrics"><span><strong>24</strong>original findings</span><span><strong>35</strong>replacement cases linked</span><span><strong>${fixes.length}</strong>bounded defect retests</span><span><strong>0 / 14</strong>accepted release gates</span></div><section aria-labelledby="case-title"><h2 id="case-title">Cases and next actions</h2><div class="filters"><label for="case-search">Find a case, requirement or gap<input id="case-search" type="search" placeholder="For example: upload or AC-005"></label><label for="case-state">Evidence state<select id="case-state"><option value="all">All cases</option><option value="partial">Partial evidence</option><option value="not_run">Not run</option><option value="deferred">Deferred</option><option value="reserved">Reserved correction</option></select></label></div><p id="case-count" role="status">35 cases shown</p><div id="case-list">${entries.map((entry) => `<article data-state="${entry.status}" id="${entry.id}"><h3>${entry.id} · ${escape(entry.title)}</h3><small>${escape(entry.requirement ?? 'Additional replacement gate')} · ${escape(entry.gapId ?? 'Reserved header correction')}</small><span class="state">${escape(entry.status.replaceAll('_', ' '))}</span><p><strong>Observed:</strong> ${escape(entry.observed)}</p><p><strong>Still open:</strong> ${escape(entry.remaining)}</p><p><strong>Next:</strong> ${escape(entry.nextAction)}</p><small>Owner: ${escape(entry.owner)}</small><details><summary>Expected result and evidence</summary>${entry.originalFinding ? `<p>Original finding: ${escape(entry.originalFinding.title)}</p>` : ''}<p>${escape(entry.expected)}</p><p>${entry.evidence.length ? evidenceLinks(entry.evidence) : 'No product execution pass attached.'}</p><p>No complete release-case pass recorded.</p></details></article>`).join('')}</div><p id="case-empty" hidden>No cases match. Clear the search or choose all cases.</p></section><section aria-labelledby="fix-title"><h2 id="fix-title">Fixed defects and bounded retests</h2>${fixes.map((fix) => `<article><h3>${fix.id}</h3><p>${escape(fix.problem)}</p><p>${escape(fix.cases.join(', '))} · ${evidenceLinks([fix.evidence])}</p><p>${escape(fix.remaining)}</p></article>`).join('')}</section><footer><a href="acceptance-status.json" download>Download structured case ledger</a> · <a href="acceptance-status.md" download>Download detailed notes</a><p>Source report preserved byte-for-byte. Other text evidence hashes normalize CRLF to LF for portable checks. Run <code>node scripts/acceptance-status.mjs</code> in the canonical repository to verify the index. Maintenance does not close product defects automatically.</p></footer></main><script>
const search=document.querySelector('#case-search'),state=document.querySelector('#case-state'),rows=[...document.querySelectorAll('#case-list article')];function filter(){const query=search.value.trim().toLocaleLowerCase();let count=0;for(const row of rows){row.hidden=(state.value!=='all'&&row.dataset.state!==state.value)||(query&&!row.textContent.toLocaleLowerCase().includes(query));if(!row.hidden)count++;}document.querySelector('#case-count').textContent=count+' cases shown';document.querySelector('#case-empty').hidden=count!==0;}search.addEventListener('input',filter);state.addEventListener('change',filter);
</script></html>\n`;
if (process.argv.slice(2).length > 1 || (process.argv[2] && process.argv[2] !== '--write'))
  throw Error('Use no arguments to check or --write to generate.');
if (process.argv[2] === '--write') {
  await writeFile(new URL('docs/acceptance-status.json', root), json);
  await writeFile(new URL('docs/acceptance-status.md', root), md);
  await writeFile(new URL('docs/acceptance-status.html', root), html);
} else {
  assert.equal(await read('docs/acceptance-status.json'), json, 'Generated JSON is stale.');
  assert.equal(await read('docs/acceptance-status.md'), md, 'Generated Markdown is stale.');
  assert.equal(await read('docs/acceptance-status.html'), html, 'Generated HTML is stale.');
}
console.log(
  JSON.stringify({
    mode: process.argv[2] === '--write' ? 'write' : 'check',
    originalFindings: 24,
    reserved: 1,
    cases: 35,
    executions: Object.keys(executions).length,
    fixedDefects: fixes.length,
    completeReleaseCases: 0,
    acceptedReleaseGates: 0,
  }),
);
