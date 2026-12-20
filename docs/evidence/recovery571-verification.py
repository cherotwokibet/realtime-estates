"""Verify original CI captures; this does not execute or simulate Android."""
from pathlib import Path
import datetime, hashlib, json, re, struct, subprocess, zipfile

e = Path('docs/evidence')
meta = json.loads((e / 'native571-verified-artifact.json').read_text())
run = json.loads((e / 'recovery571-native-run.json').read_text())
assert run['conclusion'] == 'success' and all(j['conclusion'] == 'success' for j in run['jobs'])
assert meta['sourceCommit'] == run['sourceCommit'] and meta['runId'] == run['runId']
source = run['sourceCommit']
subprocess.check_call(['git', 'merge-base', '--is-ancestor', source, 'HEAD'])
subprocess.check_call(['git', 'diff', '--quiet', source, 'HEAD', '--',
    'apps/mobile/src', 'apps/mobile/app.config.ts', 'apps/mobile/index.ts',
    'apps/api', 'packages', 'database', 'config', 'package.json', 'package-lock.json',
    'scripts/native-pilot-fixture.mjs', 'scripts/verify-native-pilot.py'])
archive = e / meta['archiveFile']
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
        target = e / ('native571-verified-' + name)
        if target.exists(): assert target.read_bytes() == data
        else:
            with target.open('xb') as f: f.write(data)
        if name.endswith('.png'):
            assert data[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II', data[16:24]) == (720, 1280)
            screens.append(target.name)
    assert len(screens) == 14
    for c in native['companies']:
        assert c['runtime'] == 'Expo Go 57.0.9 / React Native 0.86.3'
        assert c['packageId'] == 'host.exp.exponent' and c['androidApi'] == '36' and c['abi'] == 'x86_64'
        assert c['nativeUiVerified'] and c['publicationPauseVerified'] and len(c['tests']) == 9
        assert all(c[k] is False for k in ['ownedApkInstalled', 'galleryBytesVerified', 'nativeNewListingCreationVerified', 'physicalDeviceVerified', 'standaloneApkVerified', 'managedProviderVerified'])
        original, paused = c['state'], c['pauseState']
        assert len(original['refusedPhotoRequests']) == 1
        assert original['distinctOperationKeys'] == original['distinctReceipts'] == 1
        assert original['submittedAttempts'] == 2 and original['firstReplyLostAfterCommit']
        assert paused['submittedAttempts'] == 3 and paused['distinctOperationKeys'] == 2
        assert paused['distinctReceipts'] == 1 and paused['refusedEnquiryStatuses'] == [404]
        assert original['addedNativeEnquiries'] == paused['addedNativeEnquiries'] == 1
        assert original['enquiry'] == paused['enquiry'] and paused['enquiry']['version'] == '1'
        assert paused['viewingCount'] == 0 and paused['publicationStatus'] == 'paused'
        assert c['pauseOperation']['paused'] and c['pauseOperation']['listingId'] not in paused['lastSearchResultIds']
        company = c['tenantSlug']
        gallery = z.read(prefix + company + '-gallery-unavailable.xml').decode()
        assert 'Property photo unavailable.' in gallery
        assert 'Refresh the property to check current details.' in gallery
        assert 'data:image/' not in gallery
        assert 'This property is no longer available for enquiries.' in z.read(prefix + company + '-paused-refusal.xml').decode()
        assert original['enquiry']['id'] in z.read(prefix + company + '-received.xml').decode()
        task = json.loads(z.read(prefix + company + '-task-resume.json'))
        assert task['homeBackgroundVerified'] and task['sameTaskAndProcessRestored']
    (e / 'native571-verified-proof.json').write_bytes(z.read(prefix + 'proof.json'))
local = json.loads((e / 'recovery571-local-gallery-tests.json').read_text())
assert local['executed'] and local['exitCode'] == 0 and local['testsPassed'] == 10
result = dict(checkpoint=571, observedDateEAT='2026-12-20', verifiedAtUtc=datetime.datetime.now(datetime.timezone.utc).isoformat(), sourceCommit=source, nativeRun=run['runId'], artifact=meta, actualTwoCompanyNativeGalleryRefusalVerified=True, nativeGroupsPassed=18, screenshots=sorted(screens), companies=native['companies'], localSourceTestsPassed=10, galleryBytesVerified=False, newListingCreationVerified=False, ownedApkUpdated=False, physicalDeviceVerified=False, productionReleaseVerified=False, acceptedTasks=59, totalTasks=97, acceptedLaunchGates=0, billingChanged=False)
(e / '2026-12-20-recovery571.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(dict(nativeGroups=18, screenshots=14, localSourceTests=10, actualGalleryRefusal=True, galleryBytesVerified=False)))
