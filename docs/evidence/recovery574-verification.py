"""Verify original APK archives and native captures; never substitute for Android."""
from pathlib import Path
import datetime, hashlib, json, re, struct, subprocess, zipfile
e=Path('docs/evidence')
source='5da504e43550bb4f56469855de883d3d858c2c46'
application='1d267cca350572a0bf5e43b217d2e6b0e907b9a4'
reg=json.loads((e/'native574-application-regression.json').read_text())
assert reg['sourceCommit']==application and len(reg['jobs'])==8 and all(j['conclusion']=='success' for j in reg['jobs'])
subprocess.check_call(['git','diff','--quiet',application,source,'--','apps','packages','database','config','package.json','package-lock.json'])
subprocess.check_call(['git','diff','--quiet',source,'HEAD','--','apps','packages','database','config','package.json','package-lock.json','scripts/verify-native-pilot.py','scripts/native-pilot-fixture.mjs'])
http=json.loads((e/'2026-12-20-linux572-http.json').read_text())
def retain(name,data):
    p=e/name
    if p.exists(): assert p.read_bytes()==data
    else:
        with p.open('xb') as f: f.write(data)
companies=[]; artifacts=[]; screenshots=[]
for company,run in [('realtime-estates',50659807812),('sample-homes',50659812988)]:
    meta=json.loads((e/f'native574-{company}-artifacts.json').read_text())
    for kind in ['candidate','interaction']:
        a=next(a for a in meta if f'native-debug-{kind}-' in a['name'])
        p=e/f'native574-{company}-{kind}.zip'
        assert p.stat().st_size==a['size_in_bytes']
        with p.open('rb') as f: assert hashlib.file_digest(f,'sha256').hexdigest()==a['digest'].removeprefix('sha256:')
        assert a['workflow_run']['id']==run and a['workflow_run']['head_sha']==source
    package='com.boniface.realtor.preview.'+company.replace('-','.')+'.connected'
    with zipfile.ZipFile(e/f'native574-{company}-candidate.zip') as z:
        assert sum(i.file_size for i in z.infolist())<100_000_000
        receipt=json.loads(z.read('build-receipt.json'))
        assert receipt['sourceCommit']==source and receipt['tenantSlug']==company and receipt['packageId']==package
        assert receipt['status']=='build-and-package-inspection-passed' and receipt['requiresMetro'] is True
        assert receipt['productionSigning'] is False and receipt['debugSigningVerified'] is True
        assert receipt['abis']==['arm64-v8a','x86_64']
        info=z.getinfo(f'realtor-connected-debug-{company}.apk')
        assert info.file_size==receipt['apkBytes']
        with z.open(info) as f: assert hashlib.file_digest(f,'sha256').hexdigest()==receipt['apkSha256']
        badging=z.read('apk-badging.txt').decode(); signature=z.read('apk-signature.txt').decode()
        assert "package: name='"+package+"'" in badging and 'application-debuggable' in badging
        assert "'arm64-v8a'" in badging and "'x86_64'" in badging and 'Android Debug' in signature
        for name in ['build-receipt.json','apk-badging.txt','apk-signature.txt']:
            retain(f'native574-{company}-'+name,z.read(name))
    with zipfile.ZipFile(e/f'native574-{company}-interaction.zip') as z:
        prefix='realtor-native-pilot-evidence/'
        proof=json.loads(z.read(prefix+'proof.json'))
        assert proof['sourceCommit']==source and proof['ownedCandidate']==receipt and len(proof['companies'])==1
        c=proof['companies'][0]
        assert c['tenantSlug']==company and c['packageId']==package and c['apkSha256']==receipt['apkSha256']
        assert c['ownedApkInstalled'] and c['nativeUiVerified'] and c['androidApi']=='36' and c['abi']=='x86_64'
        assert len(c['tests'])==13 and c['runtime']=='Owned debug APK / React Native 0.86.3'
        assert all(c[k] is True for k in ['galleryBytesVerified','nativeGalleryNavigationVerified','newPublicationApiVerified','publicationPauseVerified','publicFilterPersistenceVerified'])
        assert all(c[k] is False for k in ['nativeNewListingCreationVerified','physicalDeviceVerified','standaloneApkVerified','managedProviderVerified','unconfirmedWriteAppKillRecoveryVerified'])
        pngs=webps=0
        for name,expected in proof['fileSha256'].items():
            assert re.fullmatch(r'[a-z0-9-]+\.(png|xml|txt|json|webp)',name)
            data=z.read(prefix+name); assert hashlib.sha256(data).hexdigest()==expected
            target=f'native574-{company}-'+name; retain(target,data)
            if name.endswith('.png'):
                assert data[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',data[16:24])==(720,1280)
                pngs+=1; screenshots.append(target)
            if name.endswith('.webp'): webps+=1
        assert pngs==14 and webps==4
        state,final=c['state'],c['pauseState']
        assert state['submittedAttempts']==2 and state['distinctOperationKeys']==state['distinctReceipts']==1
        assert final['submittedAttempts']==3 and final['distinctOperationKeys']==2 and final['distinctReceipts']==1
        assert final['enquiry']==state['enquiry'] and final['enquiry']['version']=='1'
        assert final['addedNativeEnquiries']==1 and final['viewingCount']==0 and final['refusedEnquiryStatuses']==[404]
        photos=state['photoReads']; assert [p['status'] for p in photos]==[200,200,200,200,200,404]
        assert photos[4]['sha256']==photos[2]['sha256'] and c['pauseOperation']['publicPhotoRefusedAfterPause']
        for i in range(4):
            image=z.read(prefix+company+f'-public-gallery-{i}.webp')
            decoded=next(x for x in http['companies'] if x['tenantSlug']==company)['anonymousPublicImages'][i]
            assert hashlib.sha256(image).hexdigest()==photos[i]['sha256']==decoded['sha256']
            xml=z.read(prefix+company+f'-gallery-{i+1}.xml').decode()
            assert f'Photo {i+1} loaded.' in xml and 'android.widget.ImageView' in xml and package in xml
        trace=json.loads(z.read(prefix+company+'-filters-process-restart.json'))
        assert trace==c['filterPersistence'] and trace['completedOriginalUnchanged'] and trace['unconfirmedWriteAppKillRecoveryVerified'] is False
        assert trace['restoredFilters']['Minimum price (KES)']==trace['restoredFilters']['Maximum price (KES)']=='20000.01'
        assert trace['restoredFilters']['Exact bedrooms (0 for studio or bedsitter)']=='0'
        for key in ['initialFilters','clearedFilters','reopenedAfterClear']: assert all(v=='' for v in trace[key].values())
        for key in ['restoreProcess','clearProcess']:
            p=trace[key]; assert p['processChanged'] and p['oldPid']!=p['newPid']
            assert re.fullmatch(r'[1-9][0-9]*',p['oldPid']) and re.fullmatch(r'[1-9][0-9]*',p['newPid'])
        assert trace['restoredQuery']['min']==trace['restoredQuery']['max']=='20000.01' and trace['restoredQuery']['beds']=='0'
        assert not any(k in trace['clearedQuery'] for k in ['location','min','max','beds'])
        assert trace['inheritedMarkerRefused'] is False and trace['priorCompanyMarker'] is None
        task=json.loads(z.read(prefix+company+'-task-resume.json'))
        assert task['homeBackgroundVerified'] and task['sameTaskAndProcessRestored']
        retain(f'native574-{company}-proof.json',z.read(prefix+'proof.json'))
        companies.append(c); artifacts.append(dict(company=company,runId=run,receipt=receipt,artifacts=meta))
result=dict(checkpoint=574,observedDateEAT='2026-12-20',verifiedAtUtc=datetime.datetime.now(datetime.timezone.utc).isoformat(),sourceCommit=source,applicationRegressionSource=application,allEightApplicationRegressionJobsPassed=True,applicationSourcesByteIdentical=True,newOwnedDebugApksBuilt=True,actualTwoCompanyOwnedApkJourneysVerified=True,nativeGroupsPassed=26,screenshots=screenshots,companies=companies,artifacts=artifacts,actualProcessRestartCount=4,galleryBytesVerified=True,publicFilterPersistenceVerified=True,sameInstalledAppCompanyIsolationVerified=False,requiresMetro=True,physicalDeviceVerified=False,productionStandaloneVerified=False,unconfirmedWriteAppKillRecoveryVerified=False,managedProviderVerified=False,acceptedTasks=59,totalTasks=97,acceptedLaunchGates=0,billingChanged=False)
(e/'2026-12-20-recovery574.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(dict(verifiedCompanies=2,ownedApkGroups=26,screenshots=len(screenshots),processRestarts=4,requiresMetro=True)))
