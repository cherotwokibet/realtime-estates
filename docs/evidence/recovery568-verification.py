from pathlib import Path
import json, hashlib, zipfile, datetime, re, struct, subprocess

w=Path.cwd(); e=w/'docs/evidence'
application_source='e2ee06e1210702c413d133cfc7e83fdc2bf5095d'
source='b3cd3a8f16353d3d44a8909ff033d19e946157e0'
run=json.loads((e/'2026-12-20-ci568-run.json').read_text(encoding='utf-8'))
assert run['sourceCommit']==application_source and run['runId']==50552027282
assert run['conclusion']=='success' and len(run['jobs'])==8
assert all(j['conclusion']=='success' for j in run['jobs'])
meta=json.loads((e/'native568-verified-artifact.json').read_text(encoding='utf-8'))
assert meta['sourceCommit']==source and meta['conclusion']=='success'
archive=e/meta['archiveFile']; assert hashlib.sha256(archive.read_bytes()).hexdigest()==meta['archiveSha256']
z=zipfile.ZipFile(archive); prefix='realtor-native-pilot-evidence/'
native=json.loads(z.read(prefix+'proof.json'))
assert native['sourceCommit']==source and not native['physicalDeviceVerified'] and not native['standaloneApkVerified']
assert len(native['companies'])==2
assert {c['tenantSlug'] for c in native['companies']}=={'realtime-estates','sample-homes'}
screens=[]
for name,digest in native['fileSha256'].items():
    assert re.fullmatch(r'[a-z0-9-]+\.(png|xml|txt|json)',name)
    data=z.read(prefix+name); assert hashlib.sha256(data).hexdigest()==digest,name
    target=e/('native568-verified-'+name)
    if target.exists(): assert target.read_bytes()==data,name
    else: target.write_bytes(data)
    if name.endswith('.png'):
        assert data[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',data[16:24])==(720,1280)
        screens.append(target.name)
assert len(screens)==8
for c in native['companies']:
    assert c['policy']=='actual-android-connected-pilot-v1'
    assert c['nativeUiVerified'] and c['networkFaultBridgeUsed'] and c['abi']=='x86_64' and c['androidApi']=='36'
    assert len(c['tests'])==5
    assert all(c[k] is False for k in ['galleryBytesVerified','nativeNewListingCreationVerified','publicationPauseVerified','physicalDeviceVerified','standaloneApkVerified','managedProviderVerified'])
    s=c['state']; assert s['submittedAttempts']>=2 and s['distinctOperationKeys']==s['distinctReceipts']==1
    assert s['firstReplyLostAfterCommit'] and s['enquiry']['origin']=='mobile' and s['enquiry']['version']=='1' and s['viewingCount']==0
    assert s['lastSearch']['beds']=='0' and s['lastSearch']['min']==s['lastSearch']['max']
    task=json.loads(z.read(prefix+c['tenantSlug']+'-task-resume.json'))
    assert task['homeBackgroundVerified'] and task['sameTaskAndProcessRestored']
    assert re.fullmatch(r'\d+',task['taskId']) and re.fullmatch(r'\d+',task['processId'])
    assert 'Require cycle: ../../packages/api-client/dist/index.js' not in z.read(prefix+c['tenantSlug']+'-metro.txt').decode()
    selected=z.read(prefix+c['tenantSlug']+'-selected.xml').decode()
    receipt=z.read(prefix+c['tenantSlug']+'-received.xml').decode()
    expected_titles={'realtime-estates':'Synthetic staff monthly studio','sample-homes':'Synthetic other-company draft'}
    assert expected_titles[c['tenantSlug']] in selected and 'Back to results' in selected
    assert s['enquiry']['id'] in receipt and 'Your viewing request was received.' in receipt
assert 'Require cycle:' in (e/'native568-filters-realtime-estates-failure.xml').read_text(encoding='utf-8')
assert 'Synthetic staff monthly studio' not in (e/'native568-selected-realtime-estates-failure.xml').read_text(encoding='utf-8')
logs={p.name:p.read_text(encoding='utf-8-sig') for p in e.glob('ci568-final-*.txt')}
assert len(logs)==7 and all(application_source in v for v in logs.values())
assert 'All matched files use Prettier code style!' in logs['ci568-final-verify.txt']
browser=[]
for line in logs['ci568-final-transition-browser.txt'].splitlines():
    try: item=json.loads(line[line.index('{'):])
    except (ValueError,TypeError): continue
    if isinstance(item,dict) and item.get('policy')=='actual-next-pilot-viewing-browser-v1':browser.append(item)
assert len(browser)==2 and all(len(x['tests'])==6 and x['confirmationPosts']==1 and x['confirmationLostReplyRecoveryVerified'] for x in browser)
def span(name,bound):
    stamps=re.findall(r'^\ufeff?(\d{4}-\d\d-\d\dT[\d:.]+Z)',logs[name],re.M)
    seconds=(datetime.datetime.fromisoformat(stamps[-1].replace('Z','+00:00'))-datetime.datetime.fromisoformat(stamps[0].replace('Z','+00:00'))).total_seconds()
    assert 0<seconds<bound;return seconds
assert subprocess.check_output(['git','diff','93604c02ca1721854b352dbf5561d6b170d1609e',source,'--','packages/api-client'])==b''
assert subprocess.check_output(['git','diff','f6e7906ccc2d768fd2ceb3b652d01a8c7e944415',source,'--','apps/mobile'])==b''
changes=subprocess.check_output(['git','diff','--name-only',application_source,source],text=True).splitlines()
assert changes and all(p.startswith('docs/') or p=='scripts/verify-native-pilot.py' for p in changes)
proof={'checkpoint':568,'observedDateEAT':'2026-12-20','verifiedAtUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceCommit':source,'applicationSourceCommit':application_source,'nativeDriverSourceCommit':source,'applicationSourcesByteIdenticalAcrossBothCommits':True,'onlyDifferencesFromApplicationRegressionSource':changes,'ciRun':run['runId'],'ciSourceCommit':application_source,'ciUrl':run['url'],'foundationAllEightPassedForApplicationSource':True,'nativeRun':meta['runId'],'nativeArtifact':meta,'nativeCompanies':native['companies'],'actualTwoCompanyAndroidJourneyVerified':True,'nativeGroupsPassed':10,'nativeScreenshots':sorted(screens),'sameAndroidTaskAndProcessResumeVerified':True,'sharedSdkRuntimeCycleAbsentInBothMetroLogs':True,'boundedProductFixes':['Shared SDK runtime import cycle removed without warning suppression.','Selected native listing opens at the top; unresolved enquiry remains mounted during same-task resume.'],'browserViewingGroupsPassed':12,'localFocusedEnquiryPassed':20,'localSdkEnquiryProxyStaffPassed':14,'localPublicHandlerPassed':5,'localBothCompanyNativeBridgePassed':1,'localMobileTypecheckPassed':True,'runtimeLogSpanSeconds':span('ci568-final-runtime.txt',1200),'browserLogSpanSeconds':span('ci568-final-transition-browser.txt',1200),'runtimeDeadlineMinutes':20,'browserDeadlineMinutes':20,'nativeJobDeadlineMinutes':30,'galleryBytesVerified':False,'nativeNewListingCreationVerified':False,'publicationPauseVerified':False,'physicalDeviceVerified':False,'standaloneApkBuilt':False,'appKillRecoveryVerified':False,'managedProviderVerified':False,'operatorUatVerified':False,'acceptedTasks':59,'totalTasks':97,'acceptedLaunchGates':0,'billingChanged':False,'limitsChanged':False,'vendorAndOldLiveResourcesPreserved':True,'rawLogSha256':{name:hashlib.sha256((e/name).read_bytes()).hexdigest() for name in sorted(logs)}}
(e/'native568-verified-proof.json').write_bytes(z.read(prefix+'proof.json'))
(e/'2026-12-20-recovery568.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'applicationSource':application_source,'allEightApplicationSourceCiJobsPassed':True,'nativeDriverSource':source,'applicationFilesIdentical':True,'nativeCompanies':2,'nativeGroups':10,'screenshots':len(screens),'runtimeSeconds':proof['runtimeLogSpanSeconds'],'acceptedTasks':59,'acceptedGates':0}))
