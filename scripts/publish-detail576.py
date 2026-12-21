from pathlib import Path
from collections import Counter
import json,re,shutil
w=Path.cwd(); d=w.parent/'realtor-delivery-dashboard'; e=w/'docs/evidence'
proof=json.loads((e/'2026-12-21-detail576.json').read_text())
assert proof['customerAccountUiVerified'] and proof['savedDetailNavigationVerified'] and proof['activeAccountLifecycleVerified'] and proof['nativeGroupsPassed']==44
jobs=json.loads((e/'detail576-foundation.json').read_text())['jobs'];assert len(jobs)==8 and all(j['conclusion']=='success' for j in jobs)
summary='Both current Android catalogues open saved properties through a fresh anonymous ID-only read and show the current public photo. A still-valid account survives HOME and same-task resume while its private saved page closes; actual short credential expiry hides private controls without changing clocks. Account isolation, removal, sign-out, gallery, original enquiry recovery, publication pause and public-filter restart journeys also passed:44 native groups,43 screenshots and eight original photos. All eight application-source regression jobs passed; the corrected native run also passed mobile typecheck and source preflights. Current APK downloads remain checkpoint574; account APK refresh is next. Accepted tasks remain59/97 (61%); all14 launch gates remain open and billing stays disabled.'
p=json.loads((d/'dist/plan.json').read_text(encoding='utf-8'));assert p['baselineRevision']=='current-mobile-accounts-575'
b=json.loads((w.parent.parent/'Progress Exports/realtor-progress-2026-12-21-prepublish576-final.json').read_text(encoding='utf-8'));assert sum(len(s['notes']) for s in b['stages'])>=1250
for s in p['stages']:
 old=next(x for x in b['stages'] if x['id']==s['id']); have=Counter(json.dumps(n,sort_keys=True) for n in s['notes']);seen=Counter()
 for note in old['notes']:
  key=json.dumps(note,sort_keys=True);seen[key]+=1
  if seen[key]>have[key]:s['notes'].append(note)
 if s['id'] in ['09','12']:
  s['notes'].insert(0,dict(date='21 December 2026',author='Codex',text='Checkpoint576: '+summary+' Source'+proof['sourceCommit']+'/native'+str(proof['nativeRun'])+'; application-source73 full Foundation50686909893 passed; corrected import/native driver evidence retained. Next complete remaining current mobile filter coverage and refresh owned account APKs. No physical/iOS/provider release gate is inferred. Owner Boniface with Codex.'))
  task=next(t for t in s['tasks'] if t['id']==('09-2' if s['id']=='09' else '12-3'));assert not task['done'];task['evidence']+='\nPartial current mobile accounts576: '+summary+' See CURRENT-SAVED-DETAIL.md and evidence/2026-12-21-detail576.json.'
p.update(baselineRevision='current-saved-detail-576',updatedAt='2026-12-21',baseline=summary);assert sum(t['done'] for s in p['stages'] for t in s['tasks'])==59
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
q=d/'dist/index.html';html=q.read_text(encoding='utf-8');m=re.search(r'<section class="checkpoint".*?</section>',html,re.S);assert m
hero='<section class="checkpoint"><p class="eyebrow">Checkpoint576 · 21 December 2026</p><h2>Saved properties open current details; account expiry clears private views.</h2><p>'+summary+'</p><p><a href="CURRENT-SAVED-DETAIL.md">Read account verification and remaining work</a> &middot; <a href="evidence/2026-12-21-detail576.json">Read exact native evidence</a> &middot; <a href="evidence/native576-verified.zip" download>Download original account journey ZIP</a></p>'
for company,suffix,label in [('realtime-estates','account-saved-detail','Realtime · fresh saved property details'),('sample-homes','account-expired','Sample Homes · expired account cleared')]:
 src='evidence/native576-verified-'+company+'-'+suffix+'.png';hero+='<figure style="display:inline-block;max-width:45%;margin:12px"><a href="'+src+'"><img src="'+src+'" width="180" height="320" style="max-width:100%;height:auto" loading="lazy" alt="'+label+'"></a><figcaption>'+label+'</figcaption></figure>'
hero+='</section>';q.write_text(html[:m.start()]+hero+'<details><summary>Current verified development APK downloads</summary>'+m.group()+'</details>'+html[m.end():],encoding='utf-8')
(d/'dist/CURRENT-SAVED-DETAIL.md').write_bytes((w/'docs/current-saved-detail576.md').read_bytes())
# Publish account captures and the untouched complete ZIP; other frames remain in it.
for company,suffix in [('realtime-estates','account-saved-detail'),('sample-homes','account-expired')]:
 for ext in ['png','xml']:
  f=e/('native576-verified-'+company+'-'+suffix+'.'+ext);shutil.copy2(f,d/'dist/evidence'/f.name)
for name in ['native576-verified.zip','native576-verified-artifact.json','native576-verified-proof.json','detail576-native-run.json','detail576-foundation.json','2026-12-21-detail576.json']:
 shutil.copy2(e/name,d/'dist/evidence'/name)
q=d/'DELIVERY-PLAN.md';q.write_text('## Current saved-property details and account lifecycle576\n\n'+summary+'\n\n'+q.read_text(encoding='utf-8'),encoding='utf-8');(d/'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:shutil.copy2(w/'docs'/name,d/'dist'/name)
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']),acceptedTasks=59)))
