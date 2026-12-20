from pathlib import Path
import json, collections, re, shutil
w = Path.cwd()
d = w.parent / 'realtor-delivery-dashboard'
e = w / 'docs/evidence'
proof = json.loads((e/'2026-12-20-recovery572.json').read_text(encoding='utf-8'))
assert proof['actualAuthorizedNativeGalleryVerified'] and proof['nativeGroupsPassed'] == 20
summary = 'Both configured companies now pass a newly published four-photo studio journey on Android. Ordinary signed creation, uploads, conversion, attachment and approval feed the actual consumer gallery; four images decode with next/previous navigation. The same journey preserves the original enquiry through a dropped reply, background/resume and publication pause, while new enquiries and photo reads are refused after pause. Twenty native groups, twenty-two screenshots and eight exact public image files are retained. This is verified in Expo Go on owned emulators; current owned APKs remain the separately verified checkpoint569 builds. Physical/iOS/offline/production and hosted/operator acceptance remain open. Accepted tasks remain59/97 (61%); all14 launch gates remain open and billing stays disabled.'
p = json.loads((d/'dist/plan.json').read_text(encoding='utf-8'))
assert p['baselineRevision'] == 'connected-mobile-gallery-571'
before = w.parent.parent/'Progress Exports/realtor-progress-2026-12-20-prepublish572-final.json'
b = json.loads(before.read_text(encoding='utf-8'))
assert sum(len(s['notes']) for s in b['stages']) == 1238
for s in p['stages']:
    old = next(x for x in b['stages'] if x['id'] == s['id'])
    existing = collections.Counter(json.dumps(n, sort_keys=True) for n in s['notes'])
    seen = collections.Counter()
    for n in old['notes']:
        key = json.dumps(n, sort_keys=True)
        seen[key] += 1
        if seen[key] > existing[key]: s['notes'].append(n)
    if s['id'] in ['09','12']:
        s['notes'].insert(0,dict(date='20 December 2026',author='Codex',text='Checkpoint572: '+summary+' Actual native333b7b8b/run50629829693; signed Linux HTTPb4/run50628092645 and independent artifact/byte verification passed. Earlier full Foundation436/run50628925301 passed all8 jobs; exact integrated maina015 checks remain separately pending. Initial setup failure/cancelled superseded attempt retained. Next current owned APK/gallery and persistent filter/favourites/account coherence; no whole task accepted. Owner Boniface with Codex.'))
        t = next(t for t in s['tasks'] if t['id'] == ('09-2' if s['id']=='09' else '12-3'))
        assert not t['done']
        t['evidence'] += '\nPartial actual authorized Android gallery572: '+summary+' See AUTHORIZED-GALLERY.md and evidence/2026-12-20-recovery572.json. Filter persistence/favourites/account integration and broader release checks remain; whole task stays open.'
p.update(baselineRevision='authorized-native-gallery-572',updatedAt='2026-12-20',baseline=summary)
assert sum(t['done'] for s in p['stages'] for t in s['tasks']) == 59
(d/'dist/plan.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
(d/'dist/plan-data.js').write_text('window.REALTOR_PLAN = '+json.dumps(p,ensure_ascii=False)+';\n',encoding='utf-8')
q = d/'dist/index.html'
html = q.read_text(encoding='utf-8')
m = re.search(r'<section class="checkpoint".*?</section>',html,re.S)
assert m
hero = '<section class="checkpoint"><p class="eyebrow">Checkpoint572 · 20 December 2026</p><h2>Published photos now load on Android.</h2><p>'+summary+'</p><p><a href="AUTHORIZED-GALLERY.md">Read the complete gallery journey and limits</a> &middot; <a href="evidence/2026-12-20-recovery572.json">Read exact native evidence</a> &middot; <a href="evidence/native572-verified.zip" download>Download original Android evidence ZIP</a></p>'
for company,index,label in [('realtime-estates',1,'Realtime · photo 1 of 4'),('sample-homes',4,'Sample Homes · photo 4 of 4')]:
    src='evidence/native572-verified-'+company+'-gallery-'+str(index)+'.png'
    hero += '<figure style="display:inline-block;max-width:45%;margin:12px"><a href="'+src+'"><img src="'+src+'" width="180" height="320" style="max-width:100%;height:auto" loading="lazy" alt="'+label+' actually decoded on Android"></a><figcaption>'+label+'</figcaption></figure>'
hero += '</section>'
q.write_text(html[:m.start()]+hero+'<details><summary>Previous gallery feedback checkpoint</summary>'+m.group()+'</details>'+html[m.end():],encoding='utf-8')
(d/'dist/AUTHORIZED-GALLERY.md').write_bytes((w/'docs/authorized-native-gallery572.md').read_bytes())
for pattern in ['native572-*','linux572-*','2026-12-20-recovery572.json','2026-12-20-linux572-http.json']:
    for f in e.glob(pattern):
        if f.is_file() and f.suffix in ['.png','.xml','.json','.txt','.webp','.zip']: shutil.copy2(f,d/'dist/evidence'/f.name)
q = d/'DELIVERY-PLAN.md'
q.write_text('## Actual authorized native gallery572\n\n'+summary+'\n\n'+q.read_text(encoding='utf-8'),encoding='utf-8')
(d/'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html','acceptance-status.json','acceptance-status.md']:
    (d/'dist'/name).write_bytes((w/'docs'/name).read_bytes())
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']),acceptedTasks=59)))
