"""Update the existing private dashboard from original verified Android evidence."""
from pathlib import Path
from collections import Counter
import json, re, shutil
w = Path.cwd()
d = w.parent / 'realtor-delivery-dashboard'
e = w / 'docs/evidence'
proof = json.loads((e/'2026-12-20-recovery573.json').read_text(encoding='utf-8'))
assert proof['publicFilterPersistenceVerified'] and proof['nativeGroupsPassed'] == 28
assert proof['actualProcessRestartCount'] == 4 and proof['sameInstalledAppCompanyIsolationVerified']
foundation = json.loads((e/'recovery573-foundation.json').read_text(encoding='utf-8'))
assert len(foundation['jobs']) == 8 and all(j['conclusion'] == 'success' for j in foundation['jobs'])
summary = 'Both companies now restore public search filters after a full Android app restart. Exact-cent prices and studio zero return before the first public query; explicit clear stays cleared after another restart. Sample Homes also refuses Realtime’s saved marker in the same installed app without clearing its data. Four real process transitions,28 native groups,29 screenshots and eight original public photos are retained; all eight exact-source Foundation jobs passed. Existing gallery, enquiry recovery and publication-pause checks passed in the same run. Favourites/account integration, refreshed owned APKs and broader release checks remain. Accepted tasks remain59/97 (61%); all14 launch gates remain open and billing stays disabled.'
p = json.loads((d/'dist/plan.json').read_text(encoding='utf-8'))
assert p['baselineRevision'] == 'authorized-native-gallery-572'
b = json.loads((w.parent.parent/'Progress Exports/realtor-progress-2026-12-20-prepublish573-final.json').read_text(encoding='utf-8'))
assert sum(len(s['notes']) for s in b['stages']) >= 1241
for s in p['stages']:
    old = next(x for x in b['stages'] if x['id'] == s['id'])
    existing = Counter(json.dumps(n, sort_keys=True) for n in s['notes'])
    seen = Counter()
    for n in old['notes']:
        key = json.dumps(n, sort_keys=True)
        seen[key] += 1
        if seen[key] > existing[key]: s['notes'].append(n)
    if s['id'] in ['09','12']:
        s['notes'].insert(0, dict(date='20 December 2026',author='Codex',text='Checkpoint573: '+summary+' Source3ce2ed1b/run50653505454 and Foundation50653510409 independently verified. Public filters only: no uncertain private-write app-kill recovery claimed. Next favourites/account coherence and both owned APK journeys. Owner Boniface with Codex.'))
        task = next(t for t in s['tasks'] if t['id'] == ('09-2' if s['id']=='09' else '12-3'))
        assert not task['done']
        task['evidence'] += '\nPartial connected Android filter persistence573: '+summary+' See MOBILE-FILTERS.md and evidence/2026-12-20-recovery573.json. Whole task remains open.'
p.update(baselineRevision='connected-mobile-filters-573', updatedAt='2026-12-20', baseline=summary)
assert sum(t['done'] for s in p['stages'] for t in s['tasks']) == 59
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
q = d/'dist/index.html'
html = q.read_text(encoding='utf-8')
m = re.search(r'<section class="checkpoint".*?</section>',html,re.S)
assert m
hero = '<section class="checkpoint"><p class="eyebrow">Checkpoint573 · 20 December 2026</p><h2>Saved filters survive Android restarts.</h2><p>'+summary+'</p><p><a href="MOBILE-FILTERS.md">Read the restart journey and limits</a> &middot; <a href="evidence/2026-12-20-recovery573.json">Read exact native evidence</a> &middot; <a href="evidence/native573-verified.zip" download>Download original Android filter evidence ZIP</a></p>'
for company,suffix,label in [('realtime-estates','filters-restored','Realtime · restored exact price and studio zero'),('sample-homes','filters-clear-reopened','Sample Homes · still cleared after restart')]:
    src='evidence/native573-verified-'+company+'-'+suffix+'.png'
    hero += '<figure style="display:inline-block;max-width:45%;margin:12px"><a href="'+src+'"><img src="'+src+'" width="180" height="320" style="max-width:100%;height:auto" loading="lazy" alt="'+label+'"><figcaption>'+label+'</figcaption></a></figure>'
hero += '</section>'
q.write_text(html[:m.start()]+hero+'<details><summary>Previous verified gallery journey</summary>'+m.group()+'</details>'+html[m.end():],encoding='utf-8')
(d/'dist/MOBILE-FILTERS.md').write_bytes((w/'docs/mobile-filter-persistence573.md').read_bytes())
for pattern in ['native573-*','2026-12-20-recovery573.json','recovery573-foundation.json']:
    for f in e.glob(pattern):
        if f.is_file() and f.suffix in ['.png','.xml','.json','.txt','.webp','.zip']: shutil.copy2(f,d/'dist/evidence'/f.name)
q = d/'DELIVERY-PLAN.md'
q.write_text('## Android public filter persistence573\n\n'+summary+'\n\n'+q.read_text(encoding='utf-8'),encoding='utf-8')
(d/'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:
    (d/'dist'/name).write_bytes((w/'docs'/name).read_bytes())
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']),acceptedTasks=59)))
