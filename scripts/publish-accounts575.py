from pathlib import Path
from collections import Counter
import json,re,shutil
w=Path.cwd(); d=w.parent/'realtor-delivery-dashboard'; e=w/'docs/evidence'
proof=json.loads((e/'2026-12-21-customer575.json').read_text())
assert proof['customerAccountUiVerified'] and proof['nativeGroupsPassed']==38
jobs=json.loads((e/'customer575-foundation.json').read_text())['jobs'];assert len(jobs)==8 and all(j['conclusion']=='success' for j in jobs)
summary='Both current Android catalogues now pass signed customer accounts and favourites against the same publication database. Customer A saved and listed the selected new property; B saw an empty list; returning A removed its server-saved row; sign-out hid private data. The existing gallery, enquiry recovery, publication-pause and public-filter restart journeys also passed:38 native groups,37 screenshots and eight original photos. All eight corrected-source regression jobs passed. Saved-property detail navigation, active-account background/expiry and refreshed account APKs remain next. Current APK downloads remain checkpoint574. Accepted tasks remain59/97 (61%); all14 launch gates remain open and billing stays disabled.'
p=json.loads((d/'dist/plan.json').read_text(encoding='utf-8'));assert p['baselineRevision']=='owned-android-gallery-filters-574'
b=json.loads((w.parent.parent/'Progress Exports/realtor-progress-2026-12-21-prepublish575-final.json').read_text(encoding='utf-8'));assert sum(len(s['notes']) for s in b['stages'])>=1247
for s in p['stages']:
 old=next(x for x in b['stages'] if x['id']==s['id']); have=Counter(json.dumps(n,sort_keys=True) for n in s['notes']);seen=Counter()
 for note in old['notes']:
  key=json.dumps(note,sort_keys=True);seen[key]+=1
  if seen[key]>have[key]:s['notes'].append(note)
 if s['id'] in ['09','12']:
  s['notes'].insert(0,dict(date='21 December 2026',author='Codex',text='Checkpoint575: '+summary+' Source07f74240/native50678043346/Foundation50678049285; original failure retained and first() correction verified. A-saved/B-empty captures scroll below identity headers; the driver separately verifies signed persona before list reads. Next fresh saved-property detail and active-account lifecycle checks, then owned APK refresh. Whole task remains open. Owner Boniface with Codex.'))
  task=next(t for t in s['tasks'] if t['id']==('09-2' if s['id']=='09' else '12-3'));assert not task['done'];task['evidence']+='\nPartial current mobile accounts575: '+summary+' See CURRENT-ACCOUNTS.md and evidence/2026-12-21-customer575.json.'
p.update(baselineRevision='current-mobile-accounts-575',updatedAt='2026-12-21',baseline=summary);assert sum(t['done'] for s in p['stages'] for t in s['tasks'])==59
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
q=d/'dist/index.html';html=q.read_text(encoding='utf-8');m=re.search(r'<section class="checkpoint".*?</section>',html,re.S);assert m
hero='<section class="checkpoint"><p class="eyebrow">Checkpoint575 · 21 December 2026</p><h2>Accounts and favourites work on the current catalogue.</h2><p>'+summary+'</p><p><a href="CURRENT-ACCOUNTS.md">Read account verification and remaining work</a> &middot; <a href="evidence/2026-12-21-customer575.json">Read exact native evidence</a> &middot; <a href="evidence/native575-verified.zip" download>Download original account journey ZIP</a></p>'
for company,suffix,label in [('realtime-estates','account-a-saved','Realtime · customer A saved row'),('sample-homes','account-b-empty','Sample Homes · customer B empty list')]:
 src='evidence/native575-verified-'+company+'-'+suffix+'.png';hero+='<figure style="display:inline-block;max-width:45%;margin:12px"><a href="'+src+'"><img src="'+src+'" width="180" height="320" style="max-width:100%;height:auto" loading="lazy" alt="'+label+'"></a><figcaption>'+label+'</figcaption></figure>'
hero+='</section>';q.write_text(html[:m.start()]+hero+'<details><summary>Current verified development APK downloads</summary>'+m.group()+'</details>'+html[m.end():],encoding='utf-8')
(d/'dist/CURRENT-ACCOUNTS.md').write_bytes((w/'docs/current-mobile-accounts575.md').read_bytes())
# Publish account captures and the untouched complete ZIP; other frames remain in it.
for f in e.glob('native575-verified-*-account-*'):
 if f.suffix in ['.png','.xml']:shutil.copy2(f,d/'dist/evidence'/f.name)
for name in ['native575-verified.zip','native575-verified-artifact.json','native575-verified-proof.json','customer575-native-run.json','customer575-foundation.json','2026-12-21-customer575.json']:
 shutil.copy2(e/name,d/'dist/evidence'/name)
q=d/'DELIVERY-PLAN.md';q.write_text('## Current mobile accounts and favourites575\n\n'+summary+'\n\n'+q.read_text(encoding='utf-8'),encoding='utf-8');(d/'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:shutil.copy2(w/'docs'/name,d/'dist'/name)
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']),acceptedTasks=59)))
