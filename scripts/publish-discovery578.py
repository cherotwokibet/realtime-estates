from pathlib import Path
from collections import Counter
import json,re,shutil
w=Path.cwd();d=w.parent/'realtor-delivery-dashboard';e=w/'docs/evidence'
source='ea396ac022013425eda09a3b40c44ce2bcacc3f4'
for c in ['realtime-estates','sample-homes']:
 proof=json.loads((e/f'2026-12-22-account578-{c}.json').read_text());assert proof['actualOwnedApkJourneyVerified'] and proof['nativeGroupsPassed']==23
proof=json.loads((e/'2026-12-22-search577.json').read_text());assert proof['nativeGroupsPassed']==48 and proof['actualProcessRestartCount']==8
jobs=json.loads((e/'account578-main-foundation.json').read_text())['jobs'];assert len(jobs)==8 and all(j['conclusion']=='success' for j in jobs)
summary='Both configured Android brands now pass complete mobile search, filter restart/clear, details and real photos, favourites, account background/expiry and original viewing-request recovery. Both refreshed owned debug APKs passed installation and interaction checks; all eight integrated regression jobs passed. Task09-2 implementation is accepted:60/97 tasks (62%). All14 launch gates remain open. These previews require Metro and the synthetic loopback API; hosted Firebase/catalogue composition, physical/iOS/offline/production and operator acceptance remain open. Billing stays disabled.'
p=json.loads((d/'dist/plan.json').read_text(encoding='utf-8'));assert p['baselineRevision']=='current-mobile-search-source-577'
b=json.loads((w.parent.parent/'Progress Exports/realtor-progress-2026-12-22-prepublish578.json').read_text(encoding='utf-8'));assert sum(len(s['notes']) for s in b['stages'])==1253
for s in p['stages']:
 old=next(x for x in b['stages'] if x['id']==s['id']);have=Counter(json.dumps(n,sort_keys=True) for n in s['notes']);seen=Counter()
 for n in old['notes']:
  key=json.dumps(n,sort_keys=True);seen[key]+=1
  if seen[key]>have[key]:s['notes'].append(n)
 if s['id'] in ['09','10','12']:
  s['notes'].insert(0,dict(date='22 December 2026',author='Codex',text='Checkpoint578 verified: '+summary+' Native50932462928/sourcea768:48 groups/49 frames/eight process transitions in one installed app; owned50933658617 and50933664465/source6bf:23 groups/24 frames/four transitions each. Groups overlap. Exact integrated main d755/Foundation50934325019 all8 jobs passed. Original archives/receipts/XML/PNGs and strict independent verification retained. Ledger262 executions/35cases/12bounded fixes/0complete release cases. Saved-detail title/price and fresh ID/photo HTTP verified; its own onscreen photo decoding unverified. Next09-1 coherent hosted identity/catalogue and remaining offline/release work. Owner Boniface with Codex; KES10,000 total recurring monthly.'))
  if s['id']=='09':
   t=next(t for t in s['tasks'] if t['id']=='09-2');assert not t['done'];t['done']=True;t['evidence']+='\nAccepted implementation578,22 December2026: '+summary+' See MOBILE-DISCOVERY-ACCEPTANCE.md and evidence/2026-12-22-search577.json; both exact owned account578 proofs and all-eight integrated regression metadata. Physical/provider/production stage gates remain separate. No whole release-case acceptance.'
  if s['id']=='12':
   t=next(t for t in s['tasks'] if t['id']=='12-3');assert not t['done'];t['evidence']+='\nBounded Android578 verification: '+summary+' Evidence index262 executions/35cases/0complete release cases; task12-3 and all launch gates remain open.'
p.update(baselineRevision='mobile-discovery-owned-578',updatedAt='2026-12-22',baseline=summary);assert sum(t['done'] for s in p['stages'] for t in s['tasks'])==60
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
f=d/'dist/index.html';h=f.read_text(encoding='utf-8');m=re.search(r'<section class="checkpoint".*?</section>',h,re.S);assert m
base='https://raw.githubusercontent.com/cherotwokibet/realtime-estates/'+source+'/docs/evidence/'
hero='<section class="checkpoint"><p class="eyebrow">Checkpoint578 · 22 December 2026</p><h2>Mobile discovery verified on both brands.</h2><p>'+summary+'</p><p><a href="MOBILE-DISCOVERY-ACCEPTANCE.md">Read completed criteria and remaining work</a> · <a href="evidence/account578-main-foundation.json">Read all eight regression results</a></p><p>Owned development APK archives: <a href="'+base+'native578-realtime-estates-candidate.zip" download>Realtime Estates</a> · <a href="'+base+'native578-sample-homes-candidate.zip" download>Sample Homes</a>. Debug signing; Metro and synthetic API required.</p><p><a href="'+base+'native577-verified.zip">Original complete native proof ZIP</a> · <a href="'+base+'native578-realtime-estates-interaction.zip">Realtime installed APK proof</a> · <a href="'+base+'native578-sample-homes-interaction.zip">Sample installed APK proof</a></p>'
for co,suffix,label in [('realtime-estates','full-filters-restored','Realtime · complete filters restored after process restart'),('sample-homes','gallery-4','Sample Homes · fourth real processed photo')]:
 name=f'native578-{co}-{co}-{suffix}.png';shutil.copy2(e/name,d/'dist/evidence'/name);hero+='<figure style="display:inline-block;max-width:45%;margin:12px"><a href="evidence/'+name+'"><img src="evidence/'+name+'" width="180" height="320" style="max-width:100%;height:auto" loading="lazy" alt="'+label+'"></a><figcaption>'+label+'</figcaption></figure>'
hero+='</section>';f.write_text(h[:m.start()]+hero+'<details><summary>Earlier search implementation checkpoint</summary>'+m.group()+'</details>'+h[m.end():],encoding='utf-8')
for src,dest in [('docs/current-mobile-search577.md','CURRENT-SEARCH.md'),('docs/mobile-discovery-implementation-acceptance578.md','MOBILE-DISCOVERY-ACCEPTANCE.md')]:shutil.copy2(w/src,d/'dist'/dest)
for name in ['2026-12-22-search577.json','2026-12-22-account578-realtime-estates.json','2026-12-22-account578-sample-homes.json','account578-main-foundation.json','search577-native-run.json','native577-verified-artifact.json','native578-realtime-estates-verified-artifact.json','native578-sample-homes-verified-artifact.json','account578-verifier-initial-failure.txt']:
 shutil.copy2(e/name,d/'dist/evidence'/name)
f=d/'DELIVERY-PLAN.md';f.write_text('## Complete mobile discovery implementation578\n\n'+summary+'\n\n'+f.read_text(encoding='utf-8'),encoding='utf-8');shutil.copy2(f,d/'dist/DELIVERY-PLAN.md')
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:shutil.copy2(w/'docs'/name,d/'dist'/name)
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']),acceptedTasks=60,launchGates=0,revision=p['baselineRevision'])))
