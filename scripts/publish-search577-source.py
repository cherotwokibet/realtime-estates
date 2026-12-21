from pathlib import Path
from collections import Counter
import json,re,shutil
w=Path.cwd();d=w.parent/'realtor-delivery-dashboard';e=w/'docs/evidence'
ci=json.loads((e/'search577-foundation.json').read_text());assert ci['sourceCommit']=='7a111100cb1a16603f8ed61a727a3cacc272e0e1' and len(ci['jobs'])==8 and all(j['conclusion']=='success' for j in ci['jobs'])
local=json.loads((e/'search577-local.json').read_text());assert local['localSourceTests']['passed']==16 and local['fullRegressionPassed'] and not local['nativeUiVerified']
summary='The current mobile catalogue now includes property type, strict/inclusive price, exact/at-least bedrooms, private/shared bathrooms and sorting through one shared search form. Sixteen local checks and all eight regression jobs passed. Android verification remains open; no new device pass or APK is claimed. Current verified downloads remain checkpoint574. Checklist59/97 (61%); all14 launch gates stay open and billing remains disabled.'
p=json.loads((d/'dist/plan.json').read_text(encoding='utf-8'));assert p['baselineRevision']=='current-mobile-accounts-575'
b=json.loads((w.parent.parent/'Progress Exports/realtor-progress-2026-12-21-prepublish577-final.json').read_text(encoding='utf-8'));assert sum(len(x['notes']) for x in b['stages'])==1250
for stage in p['stages']:
 old=next(x for x in b['stages'] if x['id']==stage['id']);have=Counter(json.dumps(n,sort_keys=True) for n in stage['notes']);seen=Counter()
 for note in old['notes']:
  key=json.dumps(note,sort_keys=True);seen[key]+=1
  if seen[key]>have[key]:stage['notes'].append(note)
 if stage['id'] in ['09','12']:
  stage['notes'].insert(0,dict(date='21 December 2026',author='Codex',text='Checkpoint577 source implementation: '+summary+' Application7a111100/Foundation50887862390 all8 passed; actual native50888607885 still pending. Existing576 overall failures and original archives retained; no native acceptance increment. Complete public v1 preferences retain valid old records. Ledger259 executions/35cases/12bounded fixes/0complete release cases; old basic filter process proofs are correctly mapped to AC010 without a new device run. Next inspect native full-form proof, then owned account APKs. Owner Boniface with Codex.'))
  t=next(t for t in stage['tasks'] if t['id']==('09-2' if stage['id']=='09' else '12-3'));assert not t['done'];t['evidence']+='\nPartial current mobile search577: '+summary+' See CURRENT-SEARCH.md and evidence/search577-local.json/search577-foundation.json. Native verification remains pending.'
p.update(baselineRevision='current-mobile-search-source-577',updatedAt='2026-12-21',baseline=summary);assert sum(t['done'] for stage in p['stages'] for t in stage['tasks'])==59
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
f=d/'dist/index.html';html=f.read_text(encoding='utf-8');m=re.search(r'<section class="checkpoint".*?</section>',html,re.S);assert m
hero='<section class="checkpoint"><p class="eyebrow">Checkpoint577 · 21 December 2026</p><h2>Complete mobile search controls implemented.</h2><p>'+summary+'</p><p><a href="CURRENT-SEARCH.md">Read verification and remaining work</a> &middot; <a href="evidence/search577-foundation.json">Read all eight regression job results</a> &middot; <a href="evidence/search577-local.json">Read focused source verification</a></p></section>'
f.write_text(html[:m.start()]+hero+'<details><summary>Latest verified native account journey</summary>'+m.group()+'</details>'+html[m.end():],encoding='utf-8')
(d/'dist/CURRENT-SEARCH.md').write_bytes((w/'docs/current-mobile-search577.md').read_bytes())
for name in ['search577-foundation.json','search577-local.json','search577-mobile-preview-ci.txt','search577-native-dispatch.json']:
 shutil.copy2(e/name,d/'dist/evidence'/name)
f=d/'DELIVERY-PLAN.md';f.write_text('## Current complete mobile search controls577\n\n'+summary+'\n\n'+f.read_text(encoding='utf-8'),encoding='utf-8');(d/'dist/DELIVERY-PLAN.md').write_bytes(f.read_bytes())
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:shutil.copy2(w/'docs'/name,d/'dist'/name)
print(json.dumps(dict(notes=sum(len(stage['notes']) for stage in p['stages']),acceptedTasks=59,nativePassClaimed=False)))
