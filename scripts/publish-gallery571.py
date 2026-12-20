from pathlib import Path
import json, collections, re, shutil

w = Path.cwd()
d = w.parent / 'realtor-delivery-dashboard'
e = w / 'docs/evidence'
proof = json.loads((e / '2026-12-20-recovery571.json').read_text(encoding='utf-8'))
assert proof['actualTwoCompanyNativeGalleryRefusalVerified'] and proof['nativeGroupsPassed'] == 18
summary = 'The connected mobile catalogue now loads one bounded anonymous photo at a time with loading, empty and unavailable feedback plus previous/next controls. Both companies passed actual Android feedback after a refused metadata-only photo request, followed by the original enquiry recovery and publication-pause journey. Eighteen native groups, fourteen screenshots and ten local source tests are retained. Successful native gallery bytes, new-listing creation, updated owned APKs and physical/offline/production acceptance remain open. Full gallery regression results are separately pending. Accepted tasks remain59/97 (61%); all14 launch gates remain open and billing stays disabled.'
p = json.loads((d / 'dist/plan.json').read_text(encoding='utf-8'))
assert p['baselineRevision'] == 'native-publication-pause-570'
b = json.loads((w.parent.parent / 'Progress Exports/realtor-progress-2026-12-20-before571.json').read_text(encoding='utf-8'))
assert sum(len(s['notes']) for s in b['stages']) == 1235
for s in p['stages']:
    old = next(x for x in b['stages'] if x['id'] == s['id'])
    existing = collections.Counter(json.dumps(n, sort_keys=True) for n in s['notes'])
    seen = collections.Counter()
    for n in old['notes']:
        k = json.dumps(n, sort_keys=True)
        seen[k] += 1
        if seen[k] > existing[k]: s['notes'].append(n)
    if s['id'] in ['09', '12']:
        s['notes'].insert(0, dict(date='20 December 2026', author='Codex', text='Checkpoint571: ' + summary + ' Actual application67179b67/native50621087629. Branch integration awaits full regression. Owner Boniface with Codex.'))
        t = next(t for t in s['tasks'] if t['id'] == ('09-2' if s['id'] == '09' else '12-3'))
        assert not t['done']
        t['evidence'] += '\nPartial gallery feedback571: ' + summary + ' See NATIVE-GALLERY.md; no whole task accepted.'
p.update(baselineRevision='connected-mobile-gallery-571', updatedAt='2026-12-20', baseline=summary)
assert sum(t['done'] for s in p['stages'] for t in s['tasks']) == 59
(d / 'dist/plan.json').write_text(json.dumps(p, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
(d / 'dist/plan-data.js').write_text('window.REALTOR_PLAN = ' + json.dumps(p, ensure_ascii=False) + ';\n', encoding='utf-8')
q = d / 'dist/index.html'
html = q.read_text(encoding='utf-8')
m = re.search(r'<section class="checkpoint".*?</section>', html, re.S)
assert m
hero = '<section class="checkpoint"><p class="eyebrow">Checkpoint571 · 20 December 2026</p><h2>Mobile photos now explain failures.</h2><p>' + summary + '</p><p><a href="NATIVE-GALLERY.md">Read gallery behaviour and limits</a> &middot; <a href="evidence/2026-12-20-recovery571.json">Read exact native evidence</a></p>'
for company in ['realtime-estates', 'sample-homes']:
    hero += '<p><a href="evidence/native571-verified-' + company + '-gallery-unavailable.png">View ' + company + ' actual photo feedback</a></p>'
hero += '</section>'
q.write_text(html[:m.start()] + hero + '<details><summary>Previous verified pause journey</summary>' + m.group() + '</details>' + html[m.end():], encoding='utf-8')
(d / 'dist/NATIVE-GALLERY.md').write_bytes((w / 'docs/connected-mobile-gallery571.md').read_bytes())
for pattern in ['native571-*.json', 'native571-*.txt', 'native571-*.png', 'native571-*.xml', '2026-12-20-recovery571.json', 'recovery571-local-gallery-tests.json']:
    for f in e.glob(pattern): shutil.copy2(f, d / 'dist/evidence' / f.name)
q = d / 'DELIVERY-PLAN.md'
q.write_text('## Connected mobile gallery feedback571\n\n' + summary + '\n\n' + q.read_text(encoding='utf-8'), encoding='utf-8')
(d / 'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html', 'acceptance-status.json', 'acceptance-status.md']:
    (d / 'dist' / name).write_bytes((w / 'docs' / name).read_bytes())
print(json.dumps(dict(notes=sum(len(s['notes']) for s in p['stages']), acceptedTasks=59)))
