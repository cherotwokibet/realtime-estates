"""Verify retained signed-SQL/native pause proof; never substitute a new device execution."""
from pathlib import Path
import datetime, hashlib, json, re, struct, subprocess, zipfile

E = Path('docs/evidence')
meta = json.loads((E / 'native570-verified-artifact.json').read_text(encoding='utf-8'))
run = json.loads((E / 'recovery570-native-run.json').read_text(encoding='utf-8'))
assert run['conclusion'] == 'success' and all(j['conclusion'] == 'success' for j in run['jobs'])
assert meta['sourceCommit'] == run['sourceCommit'] and meta['runId'] == run['runId']
source = run['sourceCommit']
subprocess.check_call(['git', 'merge-base', '--is-ancestor', source, 'HEAD'])
changes = subprocess.check_output(['git', 'diff', '--name-only', '429cd50eeebac20f9b239a29ac0aacea3c7bf0ca', source], text=True).splitlines()
assert changes and all(p.startswith('docs/') or p in {
    '.github/workflows/native-pilot.yml', 'apps/mobile/tests/native-pilot-fixture.test.mjs',
    'scripts/native-pilot-backend.mjs', 'scripts/native-pilot-fixture.mjs', 'scripts/verify-native-pilot.py',
} for p in changes)
archive = E / meta['archiveFile']
assert archive.stat().st_size == meta['archiveBytes']
assert hashlib.sha256(archive.read_bytes()).hexdigest() == meta['archiveSha256']
screens = []
with zipfile.ZipFile(archive) as z:
    prefix = 'realtor-native-pilot-evidence/'
    native = json.loads(z.read(prefix + 'proof.json'))
    assert native['sourceCommit'] == source and native['ownedCandidate'] is None
    assert {c['tenantSlug'] for c in native['companies']} == {'realtime-estates', 'sample-homes'}
    assert len(native['companies']) == 2
    for name, expected in native['fileSha256'].items():
        assert re.fullmatch(r'[a-z0-9-]+\.(png|xml|txt|json)', name)
        data = z.read(prefix + name)
        assert hashlib.sha256(data).hexdigest() == expected
        target = E / ('native570-verified-' + name)
        if target.exists():
            assert target.read_bytes() == data
        else:
            with target.open('xb') as stream:
                stream.write(data)
        if name.endswith('.png'):
            assert data[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II', data[16:24]) == (720, 1280)
            screens.append(target.name)
    assert len(screens) == 12
    for c in native['companies']:
        assert c['runtime'] == 'Expo Go 57.0.9 / React Native 0.86.3' and c['packageId'] == 'host.exp.exponent'
        assert c['nativeUiVerified'] and c['publicationPauseVerified'] and len(c['tests']) == 8
        assert c['androidApi'] == '36' and c['abi'] == 'x86_64' and not c['ownedApkInstalled']
        assert all(c[k] is False for k in ['galleryBytesVerified', 'nativeNewListingCreationVerified', 'physicalDeviceVerified', 'standaloneApkVerified', 'managedProviderVerified'])
        original, paused, operation = c['state'], c['pauseState'], c['pauseOperation']
        assert operation['paused'] and operation['listingId'] == original['enquiry']['listingId']
        assert original['publicationStatus'] == paused['publicationStatus'] == 'paused'
        assert original['distinctOperationKeys'] == original['distinctReceipts'] == 1
        assert original['submittedAttempts'] == 2 and original['firstReplyLostAfterCommit']
        assert paused['submittedAttempts'] == 3 and paused['distinctOperationKeys'] == 2
        assert paused['distinctReceipts'] == 1 and paused['refusedEnquiryStatuses'] == [404]
        assert paused['addedNativeEnquiries'] == original['addedNativeEnquiries'] == 1
        assert paused['enquiry'] == original['enquiry'] and paused['enquiry']['origin'] == 'mobile'
        assert paused['enquiry']['version'] == '1' and paused['viewingCount'] == 0
        assert paused['lastSearch']['min'] == paused['lastSearch']['max'] == '20000.00' and paused['lastSearch']['beds'] == '0'
        assert operation['listingId'] not in paused['lastSearchResultIds']
        company = c['tenantSlug']
        refused = z.read(prefix + company + '-paused-refusal.xml').decode()
        results = z.read(prefix + company + '-paused-results.xml').decode()
        received = z.read(prefix + company + '-received.xml').decode()
        assert 'This property is no longer available for enquiries.' in refused
        assert 'Send viewing request' not in refused and 'Retry original request' not in refused
        assert 'No matching published homes.' in results or ' matching homes.' in results
        assert original['enquiry']['id'] in received and 'Your viewing request was received.' in received
        task = json.loads(z.read(prefix + company + '-task-resume.json'))
        assert task['homeBackgroundVerified'] and task['sameTaskAndProcessRestored']
    (E / 'native570-verified-proof.json').write_bytes(z.read(prefix + 'proof.json'))
log = (E / 'native570-verified-job.txt').read_text(encoding='utf-8')
assert 'a committed original mobile enquiry survives actual publication pause' in log
assert re.search(r'\btests 2\b', log) and re.search(r'\bpass 2\b', log)
result = {
    'checkpoint': 570, 'observedDateEAT': '2026-12-20',
    'verifiedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'sourceCommit': source, 'nativeRun': run['runId'], 'artifact': meta,
    'actualTwoCompanyNativePauseJourneyVerified': True, 'nativeGroupsPassed': 16,
    'focusedSignedSqlTestsPassed': 2, 'screenshots': sorted(screens), 'companies': native['companies'],
    'maintainedApplicationCodeUnchangedFrom569': True, 'changedFilesFrom569': changes,
    'ownedApkPauseUiVerified': False, 'galleryBytesVerified': False,
    'newListingCreationVerified': False, 'staffPauseButtonUiVerified': False,
    'physicalDeviceVerified': False, 'productionReleaseVerified': False,
    'acceptedTasks': 59, 'totalTasks': 97, 'acceptedLaunchGates': 0,
    'billingChanged': False, 'limitsChanged': False, 'vendorAndOldLiveResourcesPreserved': True,
}
(E / '2026-12-20-recovery570.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'nativeCompanies': 2, 'nativeGroups': 16, 'screenshots': 12, 'signedSqlTests': 2, 'runtime': 'Expo Go', 'ownedApkPauseUiVerified': False}))
