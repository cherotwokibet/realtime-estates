"""Verify retained APK bytes and actual owned-package CI interaction, without running a device."""
from pathlib import Path
import datetime, hashlib, json, re, struct, subprocess, zipfile

ROOT = Path.cwd()
EVIDENCE = ROOT / 'docs/evidence'
SOURCE = '7929f02991f81bf4e0310f347890789e134c99c7'
REALTIME_SOURCE = '56526c8466dd4694ce417d988ab7bb1f308f4541'
APPLICATION = '14766139680639ee612233b3c8385e460f911a4e'

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def retain(name, data):
    target = EVIDENCE / name
    if target.exists():
        assert target.read_bytes() == data, name
    else:
        with target.open('xb') as stream:
            stream.write(data)

regression = json.loads((EVIDENCE / 'native569-application-regression.json').read_text(encoding='utf-8'))
assert regression['sourceCommit'] == APPLICATION and regression['runId'] == 50583380576
assert len(regression['jobs']) == 8 and all(j['conclusion'] == 'success' for j in regression['jobs'])
for runtime_source in [SOURCE, REALTIME_SOURCE]:
    assert not subprocess.check_output(['git', 'diff', APPLICATION, runtime_source, '--', 'apps', 'packages', 'database', 'config', 'package.json', 'package-lock.json', 'tsconfig.base.json'])

companies, screenshots, artifacts = [], [], []
for label, company, run_id, runtime_source in [('owned', 'realtime-estates', 50584280527, REALTIME_SOURCE), ('sample', 'sample-homes', 50586111127, SOURCE)]:
    metadata = json.loads((EVIDENCE / f'native569-{label}-artifacts.json').read_text(encoding='utf-8'))
    assert len(metadata) == 2
    build_meta = next(a for a in metadata if 'native-debug-candidate-' in a['name'])
    ui_meta = next(a for a in metadata if 'native-debug-interaction-' in a['name'])
    for kind, meta in [('candidate', build_meta), ('ui', ui_meta)]:
        path = EVIDENCE / f'native569-{label}-{kind}.zip'
        assert path.stat().st_size == meta['size_in_bytes']
        assert digest(path) == meta['digest'].removeprefix('sha256:')
        assert meta['workflow_run']['id'] == run_id and meta['workflow_run']['head_sha'] == runtime_source
    with zipfile.ZipFile(EVIDENCE / f'native569-{label}-candidate.zip') as archive:
        assert sum(i.file_size for i in archive.infolist()) < 100_000_000
        receipt = json.loads(archive.read('build-receipt.json'))
        assert receipt['sourceCommit'] == runtime_source and receipt['tenantSlug'] == company
        assert receipt['status'] == 'build-and-package-inspection-passed'
        assert receipt['requiresMetro'] is True and receipt['productionSigning'] is False
        assert receipt['debugSigningVerified'] is True and receipt['abis'] == ['arm64-v8a', 'x86_64']
        package = 'com.boniface.realtor.preview.' + company.replace('-', '.') + '.connected'
        assert receipt['packageId'] == package
        apk = archive.getinfo(f'realtor-connected-debug-{company}.apk')
        assert apk.file_size == receipt['apkBytes']
        with archive.open(apk) as stream:
            assert hashlib.file_digest(stream, 'sha256').hexdigest() == receipt['apkSha256']
        badging = archive.read('apk-badging.txt').decode()
        signature = archive.read('apk-signature.txt').decode()
        assert "package: name='" + package + "'" in badging
        assert 'application-debuggable' in badging and "'arm64-v8a'" in badging and "'x86_64'" in badging
        assert 'Android Debug' in signature
        for name in ['build-receipt.json', 'apk-badging.txt', 'apk-signature.txt', 'expo-public-config.json']:
            retain(f'native569-{label}-' + name, archive.read(name))
    with zipfile.ZipFile(EVIDENCE / f'native569-{label}-ui.zip') as archive:
        prefix = 'realtor-native-pilot-evidence/'
        native = json.loads(archive.read(prefix + 'proof.json'))
        assert native['sourceCommit'] == runtime_source and native['ownedCandidate'] == receipt
        assert len(native['companies']) == 1
        proof = native['companies'][0]
        assert proof['tenantSlug'] == company and proof['packageId'] == package
        assert proof['ownedApkInstalled'] and proof['apkSha256'] == receipt['apkSha256']
        assert proof['nativeUiVerified'] and proof['abi'] == 'x86_64' and proof['androidApi'] == '36'
        assert proof['runtime'] == 'Owned debug APK / React Native 0.86.3' and len(proof['tests']) == 5
        assert all(proof[key] is False for key in ['galleryBytesVerified', 'nativeNewListingCreationVerified', 'publicationPauseVerified', 'physicalDeviceVerified', 'standaloneApkVerified', 'managedProviderVerified'])
        state = proof['state']
        assert state['submittedAttempts'] == 2 and state['distinctOperationKeys'] == state['distinctReceipts'] == 1
        assert state['firstReplyLostAfterCommit'] and state['enquiry']['origin'] == 'mobile'
        assert state['enquiry']['version'] == '1' and state['viewingCount'] == 0
        assert state['lastSearch']['min'] == state['lastSearch']['max'] == '20000.00' and state['lastSearch']['beds'] == '0'
        task = json.loads(archive.read(prefix + company + '-task-resume.json'))
        assert task['homeBackgroundVerified'] and task['sameTaskAndProcessRestored']
        assert re.fullmatch(r'\d+', task['taskId']) and re.fullmatch(r'\d+', task['processId'])
        for name, expected in native['fileSha256'].items():
            assert re.fullmatch(r'[a-z0-9-]+\.(png|xml|txt|json)', name)
            data = archive.read(prefix + name)
            assert hashlib.sha256(data).hexdigest() == expected
            target = f'native569-{label}-' + name
            retain(target, data)
            if name.endswith('.png'):
                assert data[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II', data[16:24]) == (720, 1280)
                screenshots.append(target)
        selected = archive.read(prefix + company + '-selected.xml').decode()
        received = archive.read(prefix + company + '-received.xml').decode()
        assert 'Back to results' in selected and package in selected
        assert state['enquiry']['id'] in received and 'Your viewing request was received.' in received and package in received
        retain(f'native569-{label}-proof.json', archive.read(prefix + 'proof.json'))
        companies.append(proof)
        artifacts.append({'company': company, 'runId': run_id, 'runtimeSource': runtime_source, 'build': build_meta, 'interaction': ui_meta})

assert len(screenshots) == 8
result = {'checkpoint': 569, 'observedDateEAT': '2026-12-20', 'verifiedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
          'sourceCommit': SOURCE, 'realtimeRuntimeSource': REALTIME_SOURCE, 'applicationRegressionSource': APPLICATION, 'applicationSourcesByteIdentical': True,
          'applicationRegressionRun': 50583380576, 'allEightApplicationRegressionJobsPassed': True,
          'newOwnedDebugApksBuilt': True, 'actualTwoCompanyOwnedApkJourneysVerified': True, 'nativeGroupsPassed': 10,
          'companies': companies, 'artifacts': artifacts, 'screenshots': sorted(screenshots),
          'requiresMetro': True, 'embeddedApplicationBundleVerified': False, 'productionStandaloneVerified': False,
          'physicalDeviceVerified': False, 'appKillRecoveryVerified': False, 'managedProviderVerified': False,
          'galleryBytesVerified': False, 'newPublicationPauseScreenVerified': False, 'operatorUatVerified': False,
          'acceptedTasks': 59, 'totalTasks': 97, 'acceptedLaunchGates': 0, 'billingChanged': False,
          'vendorAndOldLiveResourcesPreserved': True, 'initialFailureLog': 'native569-first-build-log.txt', 'sampleInitialFailureLog': 'native569-sample-first-job.txt',
          'scrollGestureGuardChecksPassed': 3, 'sampleInitialFailureScope': 'Built APK opened catalogue; form test then found Quick Settings covering app. No completed Sample journey counted from that failure.',
          'initialPluginFailureCause': 'Not established; identical plugin version resolved on next run without dependency/repository edits.'}
(EVIDENCE / '2026-12-20-recovery569.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'verifiedCompanies': len(companies), 'ownedApkGroups': 10, 'screenshots': len(screenshots), 'requiresMetro': True, 'physicalDeviceVerified': False}))
