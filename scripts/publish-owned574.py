from pathlib import Path
from collections import Counter
import json,re,shutil
w=Path.cwd(); d=w.parent/'realtor-delivery-dashboard'; e=w/'docs/evidence'
proof=json.loads((e/'2026-12-20-recovery574.json').read_text())
assert proof['actualTwoCompanyOwnedApkJourneysVerified'] and proof['nativeGroupsPassed']==26
links=json.loads((e/'native574-permanent-downloads.json').read_text())
checks=json.loads((e/'native574-permanent-download-check.json').read_text())
assert len(checks['results'])==2 and all(x['status']==200 and x['originalCiArtifactBytesVerified'] for x in checks['results'])
summary='Both current owned Android development APKs now pass the real gallery and saved-filter restart journeys. Each installed APK displayed four newly published photos, recovered the original enquiry after a dropped reply and background/resume, refused fresh reads and enquiries after publication pause, restored exact-cent/studio-zero filters after a full process restart, and kept clear effective after another restart.26 native groups,28 actual screenshots and four process transitions are retained. These debug builds require Metro and the synthetic loopback API; physical-device, iOS, offline/production and provider/operator acceptance remain open. Favourites/account integration is next. Accepted tasks remain59/97 (61%); all14 launch gates remain open and billing stays disabled.'
readme='# Current owned Android gallery and saved-filter builds\n\n20 December 2026 EAT. Boniface with Codex. Synthetic data only.\n\n'+summary+'\n\n'
for item in links['downloads']:
    readme+='- ['+item['company']+' development APK ZIP]('+item['url']+'): '+str(item['zipBytes'])+'bytes; ZIP SHA256 `'+item['zipSha256']+'`; APK SHA256 `'+item['apkSha256']+'`.\n'
readme+='\nBoth are independently owned .connected packages, debug signed, with arm64-v8a/x86_64 libraries. Actual installation and interaction were verified only on owned Android36/x86_64 emulators. APKs require Metro8081 and the synthetic loopback API4101; this is not an offline or production release. Never treat public-filter restoration as unconfirmed private-enquiry app-kill recovery. Each company uses a separate package; same-installed-app company isolation is separately proven by checkpoint573 ExpoGo. No vendor or old live resource was replaced. The old474 preview and earlier569 downloads remain available in previous dashboard sections.\n\n[Formal verification](evidence/2026-12-20-recovery574.json) checks original candidate and interaction ZIPs, receipt/source/package/signature/ABI/APK hashes, all capture hashes, gallery-byte identity, original enquiry/pause and four actual process/query transitions. Application bytes match main1d267cca, whose full Foundation50659073060 and Android50659073067 passed; build/runtime source is5da504e4. Actual build runs50659807812/50659812988 both passed. Source artifacts are preserved under commitddbd71ee, with HTTP200/exact ZIP hashes independently checked. KES10,000 remains the total recurring client price. Billing stays disabled.\n'
(w/'docs/owned-android574.md').write_text(readme,encoding='utf-8')
p=json.loads((d/'dist/plan.json').read_text(encoding='utf-8')); assert p['baselineRevision']=='connected-mobile-filters-573'
b=json.loads((w.parent.parent/'Progress Exports/realtor-progress-2026-12-20-prepublish574-final.json').read_text(encoding='utf-8'))
assert sum(len(s['notes']) for s in b['stages'])>=1244
for s in p['stages']:
    old=next(x for x in b['stages'] if x['id']==s['id']); have=Counter(json.dumps(n,sort_keys=True) for n in s['notes']); seen=Counter()
    for note in old['notes']:
        key=json.dumps(note,sort_keys=True); seen[key]+=1
        if seen[key]>have[key]: s['notes'].append(note)
    if s['id'] in ['09','12']:
        s['notes'].insert(0,dict(date='20 December 2026',author='Codex',text='Checkpoint574: '+summary+' Original APK/capture/provenance verification passed; both public source downloads returned200 with exact original hashes. Next favourites/account coherence. Whole task remains open. Owner Boniface with Codex.'))
        task=next(t for t in s['tasks'] if t['id']==('09-2' if s['id']=='09' else '12-3')); assert not task['done']
        task['evidence']+='\nPartial current owned Android574: '+summary+' See OWNED-ANDROID-574.md and evidence/2026-12-20-recovery574.json.'
p.update(baselineRevision='owned-android-gallery-filters-574',updatedAt='2026-12-20',baseline=summary)
assert sum(t['done'] for s in p['stages'] for t in s['tasks'])==59
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
q=d/'dist/index.html'; html=q.read_text(encoding='utf-8'); m=re.search(r'<section class="checkpoint".*?</section>',html,re.S); assert m
hero='<section class="checkpoint"><p class="eyebrow">Checkpoint574 · 20 December 2026</p><h2>Current Android APKs pass gallery and restart checks.</h2><p>'+summary+'</p><p><a href="OWNED-ANDROID-574.md">Read APK requirements and evidence</a> &middot; <a href="evidence/2026-12-20-recovery574.json">Read exact APK verification</a></p>'
for item in links['downloads']: hero+='<p><a href="'+item['url']+'" download>Download '+item['company']+' current development APK ZIP</a></p>'
for company,suffix,label in [('realtime-estates','gallery-4','Realtime · fourth photo in the owned APK'),('sample-homes','filters-restored','Sample Homes · restored filters in the owned APK')]:
    src='evidence/native574-'+company+'-'+company+'-'+suffix+'.png'
    hero+='<figure style="display:inline-block;max-width:45%;margin:12px"><a href="'+src+'"><img src="'+src+'" width="180" height="320" style="max-width:100%;height:auto" loading="lazy" alt="'+label+'"></a><figcaption>'+label+'</figcaption></figure>'
hero+='</section>'; q.write_text(html[:m.start()]+hero+'<details><summary>Previous verified filter checkpoint</summary>'+m.group()+'</details>'+html[m.end():],encoding='utf-8')
(d/'dist/OWNED-ANDROID-574.md').write_bytes((w/'docs/owned-android574.md').read_bytes())
for f in e.glob('native574-*'):
    if f.is_file() and (f.suffix in ['.png','.xml','.json','.txt','.webp'] or f.name.endswith('-interaction.zip')): shutil.copy2(f,d/'dist/evidence'/f.name)
shutil.copy2(e/'2026-12-20-recovery574.json',d/'dist/evidence/2026-12-20-recovery574.json')
q=d/'DELIVERY-PLAN.md';q.write_text('## Current owned Android APK gallery and filters574\n\n'+summary+'\n\n'+q.read_text(encoding='utf-8'),encoding='utf-8');(d/'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:shutil.copy2(w/'docs'/name,d/'dist'/name)
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']),acceptedTasks=59)))
