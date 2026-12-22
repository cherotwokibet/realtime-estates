"""Verify original real-gallery and process-restart Android captures; never substitute a device run."""
from pathlib import Path
import datetime, hashlib, json, re, struct, subprocess, zipfile
e = Path('docs/evidence')
import os
company = os.environ['REALTOR_VERIFY_COMPANY']
assert company in ['realtime-estates','sample-homes']
meta = json.loads((e/f'native578-{company}-verified-artifact.json').read_text())
run = json.loads((e/f'account578-{company}-run.json').read_text())
assert all(j['conclusion'] == 'success' for j in run['jobs'])
source = meta['sourceCommit']
assert source == '6bf4f2151c5b07ecd9e45e8d3aba86a95e87d763'
a = meta['githubArtifact']
assert a['workflow_run']['id'] == run['runId'] and a['workflow_run']['head_sha'] == source
assert a['name'] == f'native-debug-interaction-{company}-{source}'
assert a['size_in_bytes'] == meta['archiveBytes'] and a['digest'] == 'sha256:'+meta['archiveSha256']
observed_date = datetime.datetime.fromisoformat(meta['githubArtifact']['created_at'].replace('Z','+00:00')).astimezone(datetime.timezone(datetime.timedelta(hours=3))).date().isoformat()
assert run['sourceCommit'] == source and run['runId'] == meta['runId']
subprocess.check_call(['git','merge-base','--is-ancestor',source,'HEAD'])
subprocess.check_call(['git','diff','--quiet',source,'HEAD','--','apps','packages','database','config','package.json','package-lock.json','scripts/native-pilot-fixture.mjs','scripts/native-pilot-gallery-fixture.mjs','scripts/native-pilot-backend.mjs','scripts/verify-native-pilot.py','scripts/native_pilot_navigation.py'])
archive = e/meta['archiveFile']
assert archive.stat().st_size == meta['archiveBytes']
assert hashlib.sha256(archive.read_bytes()).hexdigest() == meta['archiveSha256']
http = json.loads((e/'2026-12-20-linux572-http.json').read_text())
assert http['actualSignedPublicationPipelines'] == 2 and http['independentPublicWebpDecodes'] == 8
pngs, webps = [], []
with zipfile.ZipFile(archive) as z:
    prefix = 'realtor-native-pilot-evidence/'
    proof = json.loads(z.read(prefix+'proof.json'))
    assert proof['sourceCommit'] == source and proof['ownedCandidate'] is not None
    receipt = proof['ownedCandidate']
    assert receipt['sourceCommit'] == source and receipt['tenantSlug'] == company
    assert receipt['syntheticCustomerMode'] == 'synthetic-mobile-customer-v1'
    assert receipt['debugSigningVerified'] is True and receipt['productionSigning'] is False
    assert receipt['requiresMetro'] is True and receipt['abis'] == ['arm64-v8a','x86_64']
    assert receipt['status'] == 'build-and-package-inspection-passed'
    assert len(proof['companies']) == 1
    assert {c['tenantSlug'] for c in proof['companies']} == {company}
    for name, expected in proof['fileSha256'].items():
        assert re.fullmatch(r'[a-z0-9-]+\.(png|xml|txt|json|webp)',name)
        data = z.read(prefix+name)
        assert hashlib.sha256(data).hexdigest() == expected
        p = e/('native578-'+company+'-'+name)
        if p.exists(): assert p.read_bytes() == data
        else:
            with p.open('xb') as f: f.write(data)
        if name.endswith('.png'):
            assert data[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',data[16:24]) == (720,1280)
            pngs.append(p.name)
        if name.endswith('.webp'):
            assert data[:4] == b'RIFF' and data[8:12] == b'WEBP'
            webps.append(p.name)
    assert len(pngs) == 24 and len(webps) == 4
    for c in proof['companies']:
        company = c['tenantSlug']
        assert c['nativeUiVerified'] and c['galleryBytesVerified'] and c['nativeGalleryNavigationVerified'] and c['newPublicationApiVerified']
        assert len(c['tests']) == 23 and c['runtime'] == 'Owned debug APK / React Native 0.86.3'
        assert c['androidApi'] == '36' and c['abi'] == 'x86_64' and c['packageId'] == receipt['packageId'] == 'com.boniface.realtor.preview.'+company.replace('-','.')+'.connected'
        assert c['ownedApkInstalled'] is True and c['apkSha256'] == receipt['apkSha256']
        assert c['linuxMediaImageId'] == http['immutableImageId']
        assert all(c[k] is False for k in ['nativeNewListingCreationVerified','physicalDeviceVerified','standaloneApkVerified','managedProviderVerified'])
        state, final = c['state'], c['pauseState']
        photos = state['photoReads']
        assert len(photos) == 7 and [p['status'] for p in photos] == [200,200,200,200,200,200,404]
        assert len({p['sha256'] for p in photos[:4]}) == 4 and photos[4]['sha256'] == photos[2]['sha256']
        assert photos[5]['sha256'] == photos[0]['sha256']
        for n in range(4):
            body = z.read(prefix+company+'-public-gallery-'+str(n)+'.webp')
            assert hashlib.sha256(body).hexdigest() == photos[n]['sha256'] and len(body) == photos[n]['bytes']
            decoded_http = next(p for p in http['companies'] if p['tenantSlug'] == company)['anonymousPublicImages'][n]
            assert photos[n]['sha256'] == decoded_http['sha256']
            xml = z.read(prefix+company+'-gallery-'+str(n+1)+'.xml').decode()
            assert 'Photo '+str(n+1)+' loaded.' in xml and 'Fictional public gallery pattern '+str(n+1) in xml
            assert 'android.widget.ImageView' in xml
        assert 'Photo 3 loaded.' in z.read(prefix+company+'-gallery-back.xml').decode()
        assert c['pauseOperation']['paused'] and c['pauseOperation']['publicPhotoRefusedAfterPause']
        assert state['submittedAttempts'] == 2 and state['distinctOperationKeys'] == state['distinctReceipts'] == 1
        assert final['submittedAttempts'] == 3 and final['distinctOperationKeys'] == 2 and final['distinctReceipts'] == 1
        assert state['enquiry'] == final['enquiry'] and final['enquiry']['version'] == '1'
        assert final['addedNativeEnquiries'] == 1 and final['viewingCount'] == 0 and final['refusedEnquiryStatuses'] == [404]
        assert final['lastSearch']['min'] == final['lastSearch']['max'] == '20000.01' and final['lastSearch']['beds'] == '0'
        assert final['enquiry']['listingId'] not in final['lastSearchResultIds']
        assert final['enquiry']['id'] in z.read(prefix+company+'-received.xml').decode()
        received_xml = z.read(prefix+company+'-received.xml').decode()
        assert 'Your viewing request was received.' in received_xml
        uncertain_xml = z.read(prefix+company+'-uncertain.xml').decode()
        assert 'Request a viewing' in uncertain_xml and 'The result is unconfirmed.' in uncertain_xml
        assert c['customerUiVerified'] is True
        assert c['savedDetailNavigationVerified'] is True and c['activeAccountLifecycleVerified'] is True
        detail = json.loads(z.read(prefix+company+'-account-saved-detail.json'))
        assert detail['listingId'] == final['enquiry']['listingId']
        assert detail['query'] == dict(id=detail['listingId'], limit='1', offset='0')
        assert detail['freshAnonymousReadVerified'] is True and detail['freshPhotoSha256'] == photos[0]['sha256']
        detail_xml = z.read(prefix+company+'-account-saved-detail.xml').decode()
        # The saved-detail frame is positioned at its title/price; its photo can be below the viewport.
        # Require the visible actual detail and independently correlate the sixth HTTP photo bytes.
        # The four explicit gallery frames separately prove native Image onLoad.
        assert 'New fictional gallery studio '+company in detail_xml
        assert '20,000.01' in detail_xml and 'Back to results' in detail_xml
        account_task = json.loads(z.read(prefix+company+'-account-task-resume.json'))
        assert all(account_task[k] is True for k in ['homeBackgroundVerified','sameTaskAndProcessRestored','privateSavedPageHidden'])
        assert re.fullmatch(r'[1-9][0-9]*',str(account_task['processId']))
        assert account_task['freshUiSignInBeforeBackground'] is True
        assert 0 < account_task['secondsSinceActivationStartedBeforeHome'] < 90
        assert account_task['secondsSinceActivationStartedBeforeHome'] <= account_task['secondsSinceActivationStartedAfterResume'] < 115
        assert account_task['credentialLifetimeSeconds'] == 120 and account_task['deviceOrServerClockChanged'] is False
        resumed = z.read(prefix+company+'-account-background-return.xml').decode()
        assert 'Signed in as preview customer A.' in resumed and 'Your saved properties' in resumed
        assert 'text="Saved property 1"' not in resumed
        expiry = json.loads(z.read(prefix+company+'-account-expiry.json'))
        assert expiry['actualCredentialExpiryUiVerified'] is True and expiry['privateSavedPageHidden'] is True
        assert expiry['deviceOrServerClockChanged'] is False and 0 < expiry['waitObservedSeconds'] < 155
        expired = z.read(prefix+company+'-account-expired.xml').decode()
        assert 'Choose a preview customer.' in expired
        assert 'Signed in as preview customer' not in expired and 'text="Your saved properties"' not in expired

        for suffix,account,text in [('account-a-saved','A','Saved property 1'),('account-b-empty','B','You have no saved properties.'),('account-a-removed','A','You have no saved properties.')]:
            xml=z.read(prefix+company+'-'+suffix+'.xml').decode()
            assert text in xml
            if suffix != 'account-a-removed': assert 'New fictional gallery studio '+company in xml
            # The saved/empty frames are scrolled below the status header. The
            # actual driver waits for signed identity before opening those lists;
            # The removal frame can also be positioned below the identity header.
            # Identity is asserted by the successful exact-source driver before opening/removing,
            # rather than inferred from an offscreen header in this retained frame.
            if suffix != 'account-a-saved': assert 'text="Saved property 1"' not in xml
        xml=z.read(prefix+company+'-account-signed-out.xml').decode()
        assert 'Choose a preview customer.' in xml
        assert 'Signed in as preview customer' not in xml and 'text="Your saved properties"' not in xml
        assert c['publicFilterPersistenceVerified'] is True
        assert c['unconfirmedWriteAppKillRecoveryVerified'] is False
        trace = json.loads(z.read(prefix+company+'-filters-process-restart.json'))
        assert trace == c['filterPersistence']
        labels = ['Location','Minimum price (KES)','Maximum price (KES)','Bedrooms (0 for studio or bedsitter)']
        assert trace['restoredFilters'] == dict(zip(labels, ['', '20000.01','20000.01','0']))
        for key in ['initialFilters','clearedFilters','reopenedAfterClear']:
            assert trace[key] == dict.fromkeys(labels, '')
        for key in ['restoreProcess','clearProcess']:
            process = trace[key]
            assert process['processChanged'] is True
            assert re.fullmatch(r'[1-9][0-9]*', process['oldPid'])
            assert re.fullmatch(r'[1-9][0-9]*', process['newPid'])
            assert process['oldPid'] != process['newPid']
        assert trace['restoredQuery']['min'] == trace['restoredQuery']['max'] == '20000.01'
        assert trace['restoredQuery']['beds'] == '0'
        assert not any(k in trace['clearedQuery'] for k in ['location','min','max','beds'])
        assert trace['completedOriginalUnchanged'] is True
        assert trace['unconfirmedWriteAppKillRecoveryVerified'] is False
        assert trace['inheritedMarkerRefused'] is False and trace['priorCompanyMarker'] is None
        startup=json.loads(z.read(prefix+company+'-startup-observation.json'))
        assert startup['startupGateAccepted'] is False
        assert isinstance(startup['initialLaunchOutput'],str) and startup['initialLaunchOutput']
        if startup['launcherForegroundReissued']:
            assert startup['observedLauncherPackage'] in ['com.google.android.apps.nexuslauncher','com.android.launcher3']
            assert startup['foregroundReissueOutput']
            assert prefix+company+'-startup-launcher.xml' in z.namelist()
            startup_log=z.read(prefix+company+'-startup-android-logcat.txt').decode()
            assert 'Process: '+receipt['packageId']+',' not in startup_log
        assert c['fullFilterPersistenceVerified'] is True
        full=json.loads(z.read(prefix+company+'-full-filters-process-restart.json'))
        assert full==c['fullFilterPersistence']
        expected_query={'type':'studio','min':'10000.01','max':'30000.02','minMode':'over','beds':'0','bedsMode':'at_least','privateBaths':'0','sharedBaths':'0','sort':'price_low','purpose':'rent','period':'month'}
        assert full['appliedQuery']==expected_query
        assert all(full['restoredQuery'].get(k)==v for k,v in expected_query.items())
        assert full['restoredFields']==dict(zip(['Location','Minimum price (KES)','Maximum price (KES)','Bedrooms (0 for studio or bedsitter)','Minimum private bathrooms','Minimum shared bathrooms'],['','10000.01','30000.02','0','0','0']))
        assert full['clearedFields']==dict.fromkeys(full['restoredFields'],'')
        assert all(k not in full['clearedQuery'] for k in ['type','min','max','minMode','beds','bedsMode','privateBaths','sharedBaths'])
        assert full['clearedQuery']['sort']=='catalogue' and full['completedOriginalUnchanged'] is True
        for key in ['restoreProcess','clearProcess']:
            process=full[key]
            assert process['processChanged'] is True and process['oldPid'] != process['newPid']
            assert re.fullmatch(r'[1-9][0-9]*',process['oldPid']) and re.fullmatch(r'[1-9][0-9]*',process['newPid'])
        assert trace['clearProcess']['newPid']==full['restoreProcess']['oldPid']
        assert full['restoreProcess']['newPid']==full['clearProcess']['oldPid']
        for suffix in ['full-filters-applied','full-filters-restored','full-filters-clear-reopened']:
            assert prefix+company+'-'+suffix+'.png' in z.namelist()
            assert prefix+company+'-'+suffix+'.xml' in z.namelist()
        task = json.loads(z.read(prefix+company+'-task-resume.json'))
        assert task['homeBackgroundVerified'] and task['sameTaskAndProcessRestored']
    (e/f'native578-{company}-proof.json').write_bytes(z.read(prefix+'proof.json'))
candidate_meta = meta['candidateGithubArtifact']
candidate = e/meta['candidateArchiveFile']
assert candidate.stat().st_size == candidate_meta['size_in_bytes']
assert hashlib.sha256(candidate.read_bytes()).hexdigest() == candidate_meta['digest'].removeprefix('sha256:')
assert candidate_meta['name'] == f'native-debug-candidate-{company}-{source}'
assert candidate_meta['workflow_run']['id'] == run['runId'] and candidate_meta['workflow_run']['head_sha'] == source
with zipfile.ZipFile(candidate) as z:
    assert sum(i.file_size for i in z.infolist()) < 100_000_000
    assert json.loads(z.read('build-receipt.json')) == receipt
    with z.open(f'realtor-connected-debug-{company}.apk') as f:
        assert hashlib.file_digest(f,'sha256').hexdigest() == receipt['apkSha256']
    assert z.getinfo(f'realtor-connected-debug-{company}.apk').file_size == receipt['apkBytes']
    config=json.loads(z.read('expo-public-config.json'))
    assert config['extra']['mobilePilot']['customerMode'] == 'synthetic-mobile-customer-v1'
    assert config['android']['package'] == config['ios']['bundleIdentifier'] == receipt['packageId']
    assert config['extra']['mobilePilot']['mode'] == 'synthetic-public-pilot-v1'
    assert config['extra']['mobilePilot']['apiOrigin'] == 'http://127.0.0.1:4101'
    assert 'nativeFirebase' not in config['extra'] and 'mobileReference' not in config['extra']
    badging=z.read('apk-badging.txt').decode(); signature=z.read('apk-signature.txt').decode()
    assert "package: name='"+receipt['packageId']+"'" in badging and 'application-debuggable' in badging
    assert "'arm64-v8a'" in badging and "'x86_64'" in badging and 'Android Debug' in signature
    for name in ['build-receipt.json','expo-public-config.json','apk-badging.txt','apk-signature.txt']:
        target=e/f'native578-{company}-{name}'
        if target.exists(): assert target.read_bytes()==z.read(name)
        else: target.write_bytes(z.read(name))
reg=json.loads((e/'account578-main-foundation.json').read_text())
assert reg['sourceCommit']=='d75540e54c2fa518a93ac4899285f9393b0a52b4'
assert len(reg['jobs'])==8 and all(j['conclusion']=='success' for j in reg['jobs'])
subprocess.check_call(['git','diff','--quiet',source,reg['sourceCommit'],'--','apps','packages','database','config','package.json','package-lock.json'])
result=dict(checkpoint=578, observedDateEAT=observed_date, sourceCommit=source, runId=run['runId'], applicationRegressionSource=reg['sourceCommit'], allEightApplicationRegressionJobsPassed=True, company=company, receipt=receipt, nativeGroupsPassed=23, screenshots=pngs, publicWebps=webps, actualProcessRestartCount=4, actualOwnedApkJourneyVerified=True, savedDetailPhotoOnscreenVerified=False, sameInstalledAppCompanyIsolationVerified=False, requiresMetro=True, physicalDeviceVerified=False, productionStandaloneVerified=False, managedProviderVerified=False, acceptedLaunchGates=0)
(e/f'{observed_date}-account578-{company}.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(dict(company=company,nativeGroups=23,screenshots=len(pngs),processRestarts=4,actualOwnedApkJourneyVerified=True)))
