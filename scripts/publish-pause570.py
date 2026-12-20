from pathlib import Path
import json, collections, shutil, re, hashlib

w = Path.cwd()
d = w.parent / 'realtor-delivery-dashboard'
e = w / 'docs/evidence'
proof = json.loads((e / '2026-12-20-recovery570.json').read_text(encoding='utf-8'))
assert proof['actualTwoCompanyNativePauseJourneyVerified'] and proof['nativeGroupsPassed'] == 16
summary = 'Both companies passed the actual Android publication-pause journey: an original unconfirmed enquiry remained recoverable after a signed staff pause; a fresh request from the stale property screen was refused without a second enquiry; and a new search hid the paused listing. Sixteen native groups, twelve screenshots and two signed-SQL tests are retained. These checks used Expo Go on owned Android emulators. The separately verified checkpoint569 development APKs remain available below; this checkpoint does not verify pause in those APKs, gallery bytes, new-listing creation, physical devices or production acceptance. Accepted tasks remain 59/97 (61%); all 14 launch gates remain open and billing stays disabled.'
p = json.loads((d / 'dist/plan.json').read_text(encoding='utf-8'))
assert p['baselineRevision'] == 'owned-android-candidates-569'
before = json.loads((w.parent.parent / 'Progress Exports/realtor-progress-2026-12-20-before570.json').read_text(encoding='utf-8'))
assert sum(len(s['notes']) for s in before['stages']) == 1232
for stage in p['stages']:
    other = next(s for s in before['stages'] if s['id'] == stage['id'])
    seen = collections.Counter()
    existing = collections.Counter(json.dumps(n, sort_keys=True) for n in stage['notes'])
    for note in other['notes']:
        key = json.dumps(note, sort_keys=True)
        seen[key] += 1
        if seen[key] > existing[key]:
            stage['notes'].append(note)
    if stage['id'] in ['09', '12']:
        stage['notes'].insert(0, {'date': '20 December 2026', 'author': 'Codex', 'text': 'Checkpoint 570: ' + summary + ' Source4c76907b; actual native run50615868663. No whole task or release gate accepted. Next genuine gallery bytes/new-publication journey, current owned APK verification, physical and hosted/operator acceptance. Owner Boniface with Codex.'})
        task = next(t for t in stage['tasks'] if t['id'] == ('09-2' if stage['id'] == '09' else '12-3'))
        assert not task['done']
        task['evidence'] += '\nPartial actual native pause verification570: ' + summary + ' See NATIVE-PAUSE.md and evidence/2026-12-20-recovery570.json. Whole task remains open.'
p.update(baselineRevision='native-publication-pause-570', updatedAt='2026-12-20', baseline=summary)
assert sum(t['done'] for s in p['stages'] for t in s['tasks']) == 59
(d / 'dist/plan.json').write_text(json.dumps(p, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
(d / 'dist/plan-data.js').write_text('window.REALTOR_PLAN = ' + json.dumps(p, ensure_ascii=False) + ';\n', encoding='utf-8')
html = (d / 'dist/index.html').read_text(encoding='utf-8')
m = re.search(r'<section class="checkpoint".*?</section>', html, re.S)
assert m
hero = '<section class="checkpoint"><p class="eyebrow">Checkpoint 570 · 20 December 2026</p><h2>Paused listings stop new enquiries.</h2><p>' + summary + '</p><p><a href="NATIVE-PAUSE.md">Read pause journey and limits</a> &middot; <a href="evidence/2026-12-20-recovery570.json">Read exact native evidence</a></p>'
for company in ['realtime-estates', 'sample-homes']:
    hero += '<p>' + company + ': <a href="evidence/native570-verified-' + company + '-paused-refusal.png">View actual refusal</a> &middot; <a href="evidence/native570-verified-' + company + '-paused-results.png">View fresh search</a> &middot; <a href="evidence/native570-verified-' + company + '-received.png">View original receipt</a></p>'
hero += '</section>'
html = html[:m.start()] + hero + '<details><summary>Checkpoint569 owned Android downloads</summary>' + m.group() + '</details>' + html[m.end():]
(d / 'dist/index.html').write_text(html, encoding='utf-8')
(d / 'dist/NATIVE-PAUSE.md').write_bytes((w / 'docs/native-publication-pause570.md').read_bytes())
for pattern in ['native570-*.json', 'native570-*.txt', 'native570-*.png', 'native570-*.xml', '2026-12-20-recovery570.json']:
    for f in e.glob(pattern):
        if f.is_file(): shutil.copy2(f, d / 'dist/evidence' / f.name)
q = d / 'DELIVERY-PLAN.md'
q.write_text('## Actual native publication-pause journey570\n\n' + summary + '\n\nKES10,000 remains the total monthly price; vendor/live resources are preserved.\n\n' + q.read_text(encoding='utf-8'), encoding='utf-8')
(d / 'dist/DELIVERY-PLAN.md').write_bytes(q.read_bytes())
for name in ['acceptance-status.html', 'acceptance-status.json', 'acceptance-status.md']:
    (d / 'dist' / name).write_bytes((w / 'docs' / name).read_bytes())
assert hashlib.sha256((d / 'dist/downloads/realtor-preview-arm64-8153269d8c62.zip').read_bytes()).hexdigest() == '317f68363872bdada7fe1c1d03568ac23b50325b16511222d901cc9e3661b564'
print(json.dumps({'acceptedTasks': 59, 'notes': sum(len(s['notes']) for s in p['stages']), 'oldApkPreserved': True}))
