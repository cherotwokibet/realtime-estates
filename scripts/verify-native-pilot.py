"""Actual maintained native interaction, only on the owned disposable CI AVD."""
from pathlib import Path
from native_pilot_geometry import app_scroll_bounds
import subprocess, os, sys, json, time, re, hashlib, urllib.request, xml.etree.ElementTree as ET, signal

ROOT = Path(__file__).resolve().parents[1]
CUSTOMER = os.environ.get('REALTOR_ANDROID_CUSTOMER_PILOT_MODE') == 'synthetic-mobile-customer-v1'
assert sys.platform == 'linux' and os.environ.get('GITHUB_ACTIONS') == 'true'
assert os.environ.get('REALTOR_ANDROID_PILOT_POLICY') == 'owned-disposable-ci-v1'
OUT = Path(os.environ['RUNNER_TEMP']) / 'realtor-native-pilot-evidence'
OUT.mkdir(exist_ok=True)
SERIAL = 'emulator-5554'
assert len(sys.argv) in (1, 2)
CANDIDATE = None
if len(sys.argv) == 2:
    expected = Path(os.environ['RUNNER_TEMP']).resolve() / 'realtor-native-debug-candidate'
    supplied = Path(sys.argv[1]).resolve()
    assert supplied == expected / 'build-receipt.json'
    CANDIDATE = json.loads(supplied.read_text(encoding='utf-8'))
    assert CANDIDATE['status'] == 'build-and-package-inspection-passed'
    assert CANDIDATE['sourceCommit'] == os.environ['GITHUB_SHA']
    assert CANDIDATE['tenantSlug'] in ['realtime-estates', 'sample-homes']
    package = 'com.boniface.realtor.preview.' + CANDIDATE['tenantSlug'].replace('-', '.') + '.connected'
    assert CANDIDATE['packageId'] == package and CANDIDATE['profile'] == 'owned-debug-v1'
    assert CANDIDATE['requiresMetro'] is True and CANDIDATE['productionSigning'] is False
    apk = expected / ('realtor-connected-debug-' + CANDIDATE['tenantSlug'] + '.apk')
    assert Path(CANDIDATE['apk']).resolve() == apk and apk.stat().st_size == CANDIDATE['apkBytes']
    with apk.open('rb') as source:
        assert hashlib.file_digest(source, 'sha256').hexdigest() == CANDIDATE['apkSha256']
SDK = Path(os.environ['ANDROID_HOME'])
ADB = SDK / 'platform-tools/adb'

def adb(*args):
    return subprocess.check_output([str(ADB), '-s', SERIAL, *args], text=True, timeout=30).strip()

assert adb('shell', 'getprop', 'ro.kernel.qemu') == '1'
assert adb('emu', 'avd', 'name').splitlines()[0] == 'realtor-pilot-ci'
assert adb('shell', 'getprop', 'ro.product.cpu.abi') == 'x86_64'

def wait(fn, label, seconds=60):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            value = fn()
            if value:
                return value
        except (ET.ParseError, subprocess.SubprocessError, OSError):
            pass
        time.sleep(.5)
    raise AssertionError('Native UI deadline: ' + label)

def tree():
    adb('shell', 'uiautomator', 'dump', '/sdcard/realtor-pilot.xml')
    return ET.fromstring(adb('shell', 'cat', '/sdcard/realtor-pilot.xml'))

def bounds(node):
    return tuple(int(n) for n in re.findall(r'\d+', node.attrib.get('bounds', '')))

def find(label, partial=False, root=None, class_name=None):
    for node in (root if root is not None else tree()).iter('node'):
        if class_name is not None and node.attrib.get('class') != class_name:
            continue
        values = [node.attrib.get('text', ''), node.attrib.get('content-desc', '')]
        if any((label in v if partial else label == v) for v in values):
            b = bounds(node)
            if (len(b) == 4 and b[2] > b[0] and b[3] - b[1] >= 24
                    and 64 <= (b[1]+b[3])//2 <= 1216
                    and node.attrib.get('enabled') == 'true'):
                return node
    return None

def scroll(down=True):
    b = app_scroll_bounds(tree(), PACKAGE)
    x = (b[0] + b[2]) // 2
    top, bottom = b[1] + (b[3]-b[1]) // 4, b[1] + 3*(b[3]-b[1]) // 4
    adb('shell', 'input', 'swipe', str(x), str(bottom if down else top), str(x), str(top if down else bottom), '250')

def tap(label, partial=False, class_name=None):
    for direction, count in [(True, 8), (False, 16)]:
        for _ in range(count):
            node = find(label, partial, class_name=class_name)
            if node is not None:
                b = bounds(node)
                adb('shell', 'input', 'tap', str((b[0]+b[2])//2), str((b[1]+b[3])//2))
                return
            scroll(direction)
    raise AssertionError('Native control not found: ' + label)

def type_value(label, value):
    tap(label, class_name='android.widget.EditText')
    adb('shell', 'input', 'text', value)
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')

def field_value(label):
    for direction, count in [(True, 8), (False, 16)]:
        for _ in range(count):
            node = find(label, class_name='android.widget.EditText')
            if node is not None:
                return node.attrib.get('text', '')
            scroll(direction)
    raise AssertionError('Native field not found: ' + label)

def notice_visible(label):
    if find(label) is not None:
        return True
    scroll(False)
    return False

def account_notice(label):
    # Account controls precede catalogue details. Search toward the header first
    # rather than spending a short credential's lifetime below the current view.
    for direction,count in [(False,5),(True,10)]:
        for _ in range(count):
            if find(label) is not None: return True
            scroll(direction)
    return False

def account_tap(label):
    for direction,count in [(False,8),(True,12)]:
        for _ in range(count):
            node=find(label)
            if node is not None:
                b=bounds(node)
                adb('shell','input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2))
                return
            scroll(direction)
    raise AssertionError('Native account control not found: '+label)

def tap_choice(group_label, option_label):
    # Android flattens the parent radiogroup. The maintained radio now exposes
    # its full group/option context directly, also distinguishing both At least
    # choices for screen-reader users. Still require a visible enabled radio.
    qualified=group_label+': '+option_label
    for direction,count in [(False,8),(True,18)]:
        for _ in range(count):
            node=find(qualified,class_name='android.widget.RadioButton')
            if node is not None:
                b=bounds(node)
                adb('shell','input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2))
                return
            scroll(direction)
    raise AssertionError('Native qualified radio not found: '+qualified)

def package_pid():
    result = subprocess.run([str(ADB), '-s', SERIAL, 'shell', 'pidof', PACKAGE], text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    assert result.returncode in (0, 1)
    return result.stdout.strip()

def capture(company, name):
    xml = adb('shell', 'cat', '/sdcard/realtor-pilot.xml')
    (OUT / f'{company}-{name}.xml').write_text(xml, encoding='utf-8')
    png = subprocess.check_output([str(ADB), '-s', SERIAL, 'exec-out', 'screencap', '-p'], timeout=30)
    (OUT / f'{company}-{name}.png').write_bytes(png)

def rpc(process, kind):
    process.stdin.write(json.dumps({'kind':kind})+'\n'); process.stdin.flush()
    return json.loads(process.stdout.readline())

def stop_group(process):
    if process and process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try: process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL); process.wait(timeout=8)

def resumed_project_tasks():
    dump = adb('shell', 'dumpsys', 'activity', 'activities')
    return {match.group(1) for line in dump.splitlines()
            if 'ResumedActivity' in line and (PACKAGE + '/') in line
            for match in re.finditer(r'\bt(\d+)\b', line)}

proofs = []
native_data_cleared = False
retained_brand_marker = None
for company in ([CANDIDATE['tenantSlug']] if CANDIDATE else ['realtime-estates', 'sample-homes']):
    PACKAGE = CANDIDATE['packageId'] if CANDIDATE else 'host.exp.exponent'
    backend = metro = None
    metro_log = backend_log = None
    try:
        backend_log = (OUT / (company+'-backend.txt')).open('w', encoding='utf-8')
        backend = subprocess.Popen(['node', 'scripts/native-pilot-backend.mjs', company], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=backend_log, text=True, start_new_session=True)
        ready_line = backend.stdout.readline()
        assert ready_line.strip(), 'Owned native backend did not become ready; inspect retained ' + company + '-backend.txt'
        ready = json.loads(ready_line)
        assert ready['ready'] and ready['origin'] == 'http://127.0.0.1:4101'
        target = ready['target']; assert target['bedrooms'] == 0
        env = {k:v for k,v in os.environ.items() if not k.startswith(('TENANT_', 'MOBILE_', 'STAFF_', 'PRIVATE_RECOVERY_', 'WEB_'))}
        env.update({'NODE_ENV':'development','CI':'1','EXPO_NO_TELEMETRY':'1','TENANT_SLUG':company,'MOBILE_CATALOGUE_MODE':'synthetic-public-pilot-v1','MOBILE_API_ORIGIN':ready['origin'],'MOBILE_ALLOW_LOOPBACK_API':'true','REACT_NATIVE_PACKAGER_HOSTNAME':'127.0.0.1','NODE_OPTIONS':'--dns-result-order=ipv4first'})
        if CUSTOMER:
            env['MOBILE_PILOT_CUSTOMER_MODE'] = 'synthetic-mobile-customer-v1'
        if CANDIDATE:
            env['MOBILE_PILOT_BUILD_VARIANT'] = 'owned-debug-v1'
        metro_log = (OUT / (company+'-metro.txt')).open('w', encoding='utf-8')
        metro = subprocess.Popen(['node', str(ROOT/'node_modules/expo/bin/cli'), 'start', '--localhost', '--port', '8081', *([] if CANDIDATE else ['--go']), '--max-workers', '2'], cwd=ROOT/'apps/mobile', env=env, stdout=metro_log, stderr=subprocess.STDOUT, start_new_session=True)
        metro_status = []
        def metro_ready():
            assert metro.poll() is None, 'Metro exited before native loading.'
            try:
                with urllib.request.urlopen('http://127.0.0.1:8081/status', timeout=2) as response:
                    body = response.read()
                    metro_status.append({'status':response.status,'body':body[:256].decode(errors='replace')})
                    return body == b'packager-status:running'
            except OSError as error:
                metro_status.append({'error':str(error)})
                return False
        try:
            wait(metro_ready, 'Metro ready', 120)
        finally:
            (OUT/(company+'-metro-status.json')).write_text(json.dumps(metro_status,indent=2)+'\n',encoding='utf-8')
        adb('reverse', 'tcp:8081', 'tcp:8081'); adb('reverse', 'tcp:4101', 'tcp:4101')
        if CANDIDATE:
            assert 'Success' in adb('install', str(apk))
        if not native_data_cleared:
            assert 'Success' in adb('shell', 'pm', 'clear', PACKAGE)
            native_data_cleared = True
        else:
            # Preserve the first company's actual preferences to test isolation.
            adb('shell', 'am', 'force-stop', PACKAGE)
        launch_observation={'initialLaunchOutput':None,'launcherForegroundReissued':False,'observedLauncherPackage':None,'foregroundReissueOutput':None,'startupGateAccepted':False}
        if CANDIDATE:
            launch_args=('shell','am','start','-W','-n',PACKAGE+'/.MainActivity')
        else:
            launch_args=('shell','am','start','-W','-a','android.intent.action.VIEW','-d','exp://127.0.0.1:8081','-p',PACKAGE)
        launch_observation['initialLaunchOutput']=adb(*launch_args)
        launch_started=time.monotonic()
        def loaded():
            t = tree()
            if find('Published homes', root=t) is not None:
                return len(resumed_project_tasks()) == 1
            launcher_packages={n.attrib.get('package') for n in t.iter('node')} & {'com.google.android.apps.nexuslauncher','com.android.launcher3'}
            if not CANDIDATE and launcher_packages and not launch_observation['launcherForegroundReissued'] and time.monotonic()-launch_started > 15 and not resumed_project_tasks():
                (OUT/(company+'-startup-launcher.xml')).write_bytes(ET.tostring(t,encoding='utf-8'))
                startup_log=adb('logcat','-d','-t','4000')
                (OUT/(company+'-startup-android-logcat.txt')).write_text(startup_log,encoding='utf-8')
                assert ('Process: '+PACKAGE+',') not in startup_log, 'Observed target-process crash; do not mask it with foreground recovery'
                launch_observation['launcherForegroundReissued']=True
                launch_observation['observedLauncherPackage']=sorted(launcher_packages)[0]
                launch_observation['foregroundReissueOutput']=adb(*launch_args)
                return False
            # Expo Go opens its development menu on first use. Dismiss only
            # the observed menu, identified by both its tooling controls.
            if not CANDIDATE and all(find(label, root=t) is not None for label in ['Reload', 'Go home', 'Toggle performance monitor']):
                node = find('Close', root=t)
                if node is not None:
                    b=bounds(node); adb('shell','input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2))
                else:
                    # A long configured company name can hide Expo Go's close
                    # icon; Android Back dismisses this identified menu only.
                    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
                return False
            # Only dismiss known first-use development information, never permission grants.
            for label in ['Got it', 'Continue']:
                node = find(label, root=t)
                if node is not None:
                    b=bounds(node); adb('shell','input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2))
            return False
        try:
            wait(loaded, 'actual connected native screen', 180)
        finally:
            launch_observation['elapsedSeconds']=time.monotonic()-launch_started
            (OUT/(company+'-startup-observation.json')).write_text(json.dumps(launch_observation,indent=2)+'\n',encoding='utf-8')
        checks = ['Current maintained connected catalogue rendered in ' + ('the exact independently owned debug APK' if CANDIDATE else 'Expo Go') + ' on the owned Android x86_64 emulator.']
        wait(lambda: rpc(backend, 'state')['searchCount'] > 0, 'first public read after filter restoration', 45)
        initial_filters = {label: field_value(label) for label in ['Location', 'Minimum price (KES)', 'Maximum price (KES)', 'Bedrooms (0 for studio or bedsitter)']}
        assert all(value == '' for value in initial_filters.values()), initial_filters
        if retained_brand_marker is not None:
            initial_query = rpc(backend, 'state')['lastSearch']
            assert all(key not in initial_query for key in ['location','min','max','beds'])
            checks.append('The second company reopened the same installed app without clearing its data and refused the first company\'s retained public search marker.')
        capture(company, 'catalogue')
        type_value('Minimum price (KES)', target['price'])
        type_value('Maximum price (KES)', target['price'])
        type_value('Bedrooms (0 for studio or bedsitter)', '0')
        tap('Search published homes')
        tap('View '+target['title'])
        wait(lambda: find(target['title']) is not None, 'selected current publication')
        assert target['photoCount'] > 0
        if target['actualGallery']:
            assert target['photoCount'] == 4
            def gallery_loaded(index):
                t = tree()
                ready = find(f'Photo {index + 1} loaded.', root=t)
                image = find(target['photoAlts'][index], root=t, class_name='android.widget.ImageView')
                if ready is not None and image is not None:
                    return True
                scroll(ready is None)
                return False
            for index in range(4):
                if index: tap('Next property photo')
                wait(lambda: gallery_loaded(index), 'actual native decoded photo ' + str(index + 1), 45)
                capture(company, 'gallery-' + str(index + 1))
            checks.append('Four images from an ordinary signed creation/upload/conversion/attachment/approval pipeline loaded through the current anonymous publication API and actual Android Image onLoad; each native image and exact public WebP bytes are retained.')
            tap('Previous property photo')
            wait(lambda: gallery_loaded(2), 'explicit previous photo navigation', 45)
            capture(company, 'gallery-back')
            gallery_state = rpc(backend, 'state')
            assert len(gallery_state['photoReads']) == 5 and all(p['status'] == 200 for p in gallery_state['photoReads'])
            assert len({p['sha256'] for p in gallery_state['photoReads']}) == 4
            checks.append('Explicit previous navigation returned to photo three with the same original public bytes; no automatic retry or unrelated photo request occurred.')
        else:
            def gallery_feedback():
                if find('Property photo unavailable.', partial=True) is not None:
                    return True
                scroll()
                return False
            wait(gallery_feedback, 'explicit unavailable photo feedback', 45)
            gallery_state = rpc(backend, 'state')
            assert len(gallery_state['refusedPhotoRequests']) == 1
            capture(company, 'gallery-unavailable')
            checks.append('A refused metadata-only photo displays explicit native unavailable feedback after one anonymous request; no image-byte success is claimed.')
        filtered=rpc(backend,'state')['lastSearch']
        assert filtered['beds']=='0' and filtered['min']==target['price'] and filtered['max']==target['price']
        capture(company, 'selected')
        checks.append('Exact public price bounds and studio zero filter open the corresponding maintained SQL publication.')
        if CUSTOMER:
            account_tap('Sign in as preview customer A')
            wait(lambda: account_notice('Signed in as preview customer A.'), 'actual current-pilot customer A activation', 45)
            tap('Save property')
            wait(lambda: account_notice('Property saved.'), 'actual favourite save acknowledgement', 45)
            tap('Continue')
            checks.append('The current owned native catalogue activated signed preview customer A and saved the exact newly published property through the same SQL service.')
            account_tap('Your saved properties')
            wait(lambda: account_notice('Saved property 1'), 'actual A saved page', 45)
            capture(company,'account-a-saved')
            checks.append('Customer A opened the maintained native saved-properties controller and read its saved row from the current catalogue API.')
            tap('View property 1')
            wait(lambda: rpc(backend,'state')['lastSearch'].get('id') == target['id'] and account_notice(target['title']), 'fresh saved public property opened', 45)
            detail_query=rpc(backend,'state')['lastSearch']
            assert detail_query['limit']=='1' and detail_query['offset']=='0' and all(k not in detail_query for k in ['min','max','beds','purpose','period'])
            if target['actualGallery']:
                wait(lambda: len(rpc(backend,'state')['photoReads']) == 6, 'new public image after explicit saved detail opening', 45)
                detail_photos=rpc(backend,'state')['photoReads']
                assert detail_photos[-1]['status']==200 and detail_photos[-1]['sha256']==detail_photos[0]['sha256']
            capture(company,'account-saved-detail')
            (OUT/(company+'-account-saved-detail.json')).write_text(json.dumps({'listingId':target['id'],'query':detail_query,'freshAnonymousReadVerified':True,'freshPhotoSha256':detail_photos[-1]['sha256'] if target['actualGallery'] else None})+'\n',encoding='utf-8')
            checks.append('Opening the saved row dispatched a fresh anonymous ID-only public query for that exact current listing, then rendered current details and the corresponding real public image rather than joining cached search stock.')
            # Accessibility scrolling can consume most of the real 120-second
            # grant. Start this distinct still-valid-account case with a fresh
            # UI identity switch and sign-in; keep the separate real expiry case and TTL unchanged.
            # B is selectable whether the older A grant is still ready or has
            # already expired. A's own sign-in is disabled while A is active.
            account_tap('Sign in as preview customer B')
            wait(lambda: account_notice('Signed in as preview customer B.'), 'separate identity before bounded active-account case', 45)
            account_activation_started=time.monotonic()
            account_tap('Sign in as preview customer A')
            wait(lambda: account_notice('Signed in as preview customer A.'), 'fresh A for active-account background', 45)
            account_tap('Your saved properties')
            wait(lambda: account_notice('Saved property 1'), 'saved private page before account background', 45)
            account_age_before_home=time.monotonic()-account_activation_started
            assert account_age_before_home < 90, 'Active-account setup exceeded its real credential lifetime budget'
            account_tasks=resumed_project_tasks(); assert len(account_tasks)==1
            account_task=next(iter(account_tasks)); account_pid=package_pid()
            adb('shell','input','keyevent','KEYCODE_HOME')
            wait(lambda: len(resumed_project_tasks())==0,'active account background',15)
            adb('shell','am','task','focus',account_task)
            wait(lambda: resumed_project_tasks()=={account_task},'same active account task resumed',15)
            assert package_pid()==account_pid
            wait(lambda: account_notice('Signed in as preview customer A.'),'active account restored after background',45)
            wait(lambda: account_notice('Your saved properties'),'closed private page after account background',45)
            assert find('Saved property 1') is None
            account_age_after_resume=time.monotonic()-account_activation_started
            assert account_age_after_resume < 115, 'Active-account resume exceeded its real credential lifetime budget'
            capture(company,'account-background-return')
            (OUT/(company+'-account-task-resume.json')).write_text(json.dumps({'taskId':account_task,'processId':account_pid,'homeBackgroundVerified':True,'sameTaskAndProcessRestored':True,'privateSavedPageHidden':True,'freshUiSignInBeforeBackground':True,'secondsSinceActivationStartedBeforeHome':account_age_before_home,'secondsSinceActivationStartedAfterResume':account_age_after_resume,'credentialLifetimeSeconds':120,'deviceOrServerClockChanged':False})+'\n',encoding='utf-8')
            checks.append('HOME and same-task/process resume preserved the still-valid account while hiding and clearing the private saved page; no stale saved row remained displayed.')
            account_tap('Sign in as preview customer B')
            wait(lambda: account_notice('Signed in as preview customer B.'), 'actual current-pilot customer B activation', 45)
            account_tap('Your saved properties')
            wait(lambda: account_notice('You have no saved properties.'), 'actual B empty saved page', 45)
            assert find('Saved property 1') is None
            capture(company,'account-b-empty')
            checks.append('Switching to separately signed customer B cleared the former private page and read an empty saved list instead of inheriting customer A data.')
            account_tap('Sign in as preview customer A')
            wait(lambda: account_notice('Signed in as preview customer A.'), 'customer A signed back in', 45)
            account_tap('Your saved properties')
            wait(lambda: account_notice('Saved property 1'), 'A server-saved row retained after account switch', 45)
            tap('Remove saved property 1')
            wait(lambda: account_notice('Property removed from saved properties.'), 'actual favourite removal acknowledgement', 45)
            tap('Continue to saved properties')
            wait(lambda: account_notice('You have no saved properties.'), 'actual A saved list after removal', 45)
            capture(company,'account-a-removed')
            checks.append('Signing back in as A recovered its server-saved row; explicit versioned removal and original receipt settlement produced an empty saved list.')
            account_tap('Sign out')
            wait(lambda: account_notice('Choose a preview customer.'), 'actual native sign-out', 45)
            assert find('Saved property 1') is None and find('Your saved properties') is None
            assert rpc(backend,'state')['submittedAttempts'] == 0
            capture(company,'account-signed-out')
            checks.append('Explicit sign-out hid account-private saved controls and data without an enquiry or an automatically confirmed viewing; the guest enquiry journey then continued on the same selected public property.')
            account_tap('Sign in as preview customer A')
            wait(lambda: account_notice('Signed in as preview customer A.'),'fresh account for real credential expiry',45)
            account_tap('Your saved properties')
            wait(lambda: account_notice('You have no saved properties.'),'private page before real credential expiry',45)
            expiry_started=time.monotonic()
            wait(lambda: account_notice('Choose a preview customer.'),'real short credential expired and private page hidden',150)
            assert find('Your saved properties') is None and find('Saved property 1') is None
            capture(company,'account-expired')
            (OUT/(company+'-account-expiry.json')).write_text(json.dumps({'actualCredentialExpiryUiVerified':True,'waitObservedSeconds':time.monotonic()-expiry_started,'privateSavedPageHidden':True,'deviceOrServerClockChanged':False})+'\n',encoding='utf-8')
            checks.append('The actual short-lived signed account expired while its private saved page was open; the native UI returned to signed-out controls and hid private rows without changing any device/server clock.')
        tap('Request a viewing')
        tap('I agree to save this fictional enquiry', partial=True)
        tap('Send viewing request')
        wait(lambda: find('The result is unconfirmed.', partial=True) is not None, 'unknown acknowledgement', 45)
        before = rpc(backend, 'state')
        assert before['submittedAttempts'] >= 1 and before['distinctOperationKeys'] == 1 and before['distinctReceipts'] == 1 and before['firstReplyLostAfterCommit']
        assert before['enquiry']['origin'] == 'mobile' and before['enquiry']['listingId'] == target['id']
        checks.append('An actual native enquiry committed through signed SQL before the fixture deliberately dropped its successful reply.')
        capture(company, 'uncertain')
        tasks = resumed_project_tasks()
        assert len(tasks) == 1, 'One current native project task must be observed before backgrounding.'
        task_id = next(iter(tasks))
        process_id = adb('shell', 'pidof', PACKAGE)
        assert re.fullmatch(r'\d+', process_id)
        adb('shell','input','keyevent','KEYCODE_HOME')
        wait(lambda: not resumed_project_tasks(), 'Android Home backgrounded the project', 15)
        # Restore the observed existing task, like Recents. A launcher intent
        # opens Expo Go Home and is a different navigation operation.
        focus_result = adb('shell', 'am', 'task', 'focus', task_id)
        wait(lambda: resumed_project_tasks() == {task_id}, 'same Android project task resumed', 15)
        assert adb('shell', 'pidof', PACKAGE) == process_id
        (OUT/(company+'-task-resume.json')).write_text(json.dumps({'taskId':task_id,'processId':process_id,'homeBackgroundVerified':True,'sameTaskAndProcessRestored':True,'focusResult':focus_result},indent=2)+'\n',encoding='utf-8')
        def original_retained():
            t=tree()
            if find('The result is unconfirmed.', partial=True, root=t) is not None: return True
            node=find('Resume viewing request',root=t)
            if node is not None:
                b=bounds(node);adb('shell','input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2))
            return False
        wait(original_retained,'same pending original after background/foreground',45)
        checks.append('Background and foreground retained the original unconfirmed enquiry in the running native app.')
        pause = rpc(backend, 'pause')
        assert pause['paused'] and pause['listingId'] == target['id']
        paused_original = rpc(backend, 'state')
        assert paused_original['publicationStatus'] == 'paused' and paused_original['addedNativeEnquiries'] == 1
        assert paused_original['enquiry'] == before['enquiry']
        checks.append('A real signed staff publication-pause operation committed while the native original enquiry was still unconfirmed.')
        assert rpc(backend,'release')['released']
        tap('Retry original request')
        wait(lambda: find('Your viewing request was received.',partial=True) is not None,'original receipt',45)
        after=rpc(backend,'state')
        assert after['submittedAttempts'] > before['submittedAttempts'] and after['distinctOperationKeys'] == 1 and after['distinctReceipts'] == 1
        assert after['enquiry'] == before['enquiry'] and after['enquiry']['version'] == '1' and after['viewingCount'] == 0
        assert find(after['enquiry']['id'],partial=True) is not None
        checks.append('Explicit native retry recovered the original receipt with one operation key, one enquiry and no automatically confirmed viewing.')
        capture(company,'received')
        tap('Done')
        tap('Request a viewing')
        tap('I agree to save this fictional enquiry', partial=True)
        tap('Send viewing request')
        wait(lambda: find('This property is no longer available for enquiries.', partial=True) is not None, 'paused stale form refusal', 45)
        assert find('Send viewing request') is None and find('Retry original request') is None
        refused = rpc(backend, 'state')
        assert refused['refusedEnquiryStatuses'] == [404] and refused['addedNativeEnquiries'] == 1
        assert refused['distinctReceipts'] == 1 and refused['distinctOperationKeys'] == 2
        assert refused['enquiry'] == before['enquiry'] and refused['viewingCount'] == 0
        capture(company, 'paused-refusal')
        checks.append('A fresh native request from the stale selected listing was refused with actual HTTP404, no second enquiry and no retry/send control.')
        tap('Back to properties'); tap('Back to results')
        tap('Search published homes')
        scroll()
        def paused_discovery_loaded():
            t = tree()
            result = rpc(backend, 'state')['lastSearchResultIds']
            ready = (find('No matching published homes.', root=t) is not None
                     or find(' matching homes.', partial=True, root=t) is not None)
            return (ready and result is not None and target['id'] not in result
                    and find('View ' + target['title'], root=t) is None)
        wait(paused_discovery_loaded, 'paused listing absent from fresh discovery', 45)
        paused_results = rpc(backend, 'state')
        assert target['id'] not in paused_results['lastSearchResultIds']
        assert paused_results['publicationStatus'] == 'paused' and paused_results['addedNativeEnquiries'] == 1
        assert paused_results['enquiry'] == before['enquiry'] and paused_results['viewingCount'] == 0
        capture(company, 'paused-results')
        checks.append('A real new native search omitted the paused listing while the original enquiry receipt and version remained unchanged.')
        wait(lambda: notice_visible('Search filters saved on this device.'), 'actual saved filter acknowledgement', 45)
        def restart_public_filters(label):
            old_pid = package_pid()
            assert old_pid
            count = rpc(backend, 'state')['searchCount']
            adb('shell','am','force-stop',PACKAGE)
            wait(lambda: package_pid() == '', 'owned app process stopped', 15)
            if CANDIDATE:
                adb('shell','am','start','-n',PACKAGE+'/.MainActivity')
            else:
                adb('shell','am','start','-a','android.intent.action.VIEW','-d','exp://127.0.0.1:8081','-p',PACKAGE)
            wait(loaded, label, 180)
            new_pid = package_pid()
            assert new_pid and new_pid != old_pid
            wait(lambda: rpc(backend,'state')['searchCount'] > count, 'real startup read after '+label, 45)
            return {'oldPid':old_pid,'newPid':new_pid,'processChanged':True}
        restored_process = restart_public_filters('saved filter process restart')
        wait(lambda: notice_visible('Saved search filters restored from this device.'), 'native saved filter restore notice', 45)
        restored_filters = {label: field_value(label) for label in initial_filters}
        assert restored_filters == {'Location':'','Minimum price (KES)':target['price'],'Maximum price (KES)':target['price'],'Bedrooms (0 for studio or bedsitter)':'0'}
        restored_state = rpc(backend,'state')
        assert restored_state['lastSearch']['min'] == restored_state['lastSearch']['max'] == target['price'] and restored_state['lastSearch']['beds'] == '0'
        assert restored_state['enquiry'] == paused_results['enquiry'] and restored_state['submittedAttempts'] == 3
        capture(company,'filters-restored')
        checks.append('After the original writes finished, a full owned-app process restart restored exact-cent and studio-zero filters from actual device storage before its first real public read, without another enquiry.')
        tap('Clear saved search filters')
        wait(lambda: notice_visible('Saved search filters cleared from this device.'), 'native clear acknowledgement', 45)
        cleared_filters = {label: field_value(label) for label in initial_filters}
        assert all(value == '' for value in cleared_filters.values())
        wait(lambda: all(key not in rpc(backend,'state')['lastSearch'] for key in ['location','min','max','beds']), 'actual reset public query', 45)
        capture(company,'filters-cleared')
        checks.append('Explicit clear acknowledged actual device removal, reset the visible criteria and dispatched a default public query.')
        cleared_process = restart_public_filters('cleared filter process restart')
        reopened_filters = {label: field_value(label) for label in initial_filters}
        assert all(value == '' for value in reopened_filters.values())
        final_filter_state = rpc(backend,'state')
        assert all(key not in final_filter_state['lastSearch'] for key in ['location','min','max','beds'])
        assert final_filter_state['enquiry'] == paused_results['enquiry'] and final_filter_state['submittedAttempts'] == 3
        capture(company,'filters-clear-reopened')
        checks.append('A second full owned-app process restart kept filters cleared and left the completed original enquiry unchanged.')
        filter_trace = {'initialFilters':initial_filters,'restoredFilters':restored_filters,'clearedFilters':cleared_filters,'reopenedAfterClear':reopened_filters,'restoreProcess':restored_process,'clearProcess':cleared_process,'restoredQuery':restored_state['lastSearch'],'clearedQuery':final_filter_state['lastSearch'],'inheritedMarkerRefused':retained_brand_marker is not None,'priorCompanyMarker':retained_brand_marker,'completedOriginalUnchanged':True,'unconfirmedWriteAppKillRecoveryVerified':False}
        # Exercise the newly visible complete shared form only after original
        # writes and the existing four-criterion restore/clear journey settle.
        full_fields={'Location':'','Minimum price (KES)':'10000.01','Maximum price (KES)':'30000.02','Bedrooms (0 for studio or bedsitter)':'0','Minimum private bathrooms':'0','Minimum shared bathrooms':'0'}
        for label,value in full_fields.items():
            if value: type_value(label,value)
        tap_choice('Property type','studio')
        tap_choice('Minimum price comparison','Strictly over')
        tap_choice('Bedroom comparison','At least')
        tap_choice('Result order','Lowest price first')
        tap('Search published homes')
        full_query={'type':'studio','min':'10000.01','max':'30000.02','minMode':'over','beds':'0','bedsMode':'at_least','privateBaths':'0','sharedBaths':'0','sort':'price_low','purpose':'rent','period':'month'}
        def full_query_applied():
            query=rpc(backend,'state')['lastSearch']
            return all(query.get(k)==v for k,v in full_query.items())
        wait(full_query_applied,'actual complete-filter public query',45)
        wait(lambda: notice_visible('Search filters saved on this device.'),'complete filters stored on device',45)
        capture(company,'full-filters-applied')
        checks.append('The maintained complete native form selected canonical studio, strict exact-cent bounds, at-least studio zero, private/shared bathroom zero and price ordering; the actual public API received every selected criterion.')
        full_restore_process=restart_public_filters('complete filters process restart')
        full_restored={label:field_value(label) for label in full_fields}
        assert full_restored==full_fields
        full_restored_state=rpc(backend,'state')
        assert all(full_restored_state['lastSearch'].get(k)==v for k,v in full_query.items())
        capture(company,'full-filters-restored')
        tap('Clear saved search filters')
        wait(lambda: notice_visible('Saved search filters cleared from this device.'),'complete filters cleared',45)
        full_clear_process=restart_public_filters('complete filter clear process restart')
        full_reopened={label:field_value(label) for label in full_fields}
        assert all(v=='' for v in full_reopened.values())
        full_cleared_state=rpc(backend,'state')
        assert all(k not in full_cleared_state['lastSearch'] for k in ['type','min','max','minMode','beds','bedsMode','privateBaths','sharedBaths'])
        assert full_cleared_state['lastSearch'].get('sort')=='catalogue'
        assert full_cleared_state['enquiry']==paused_results['enquiry'] and full_cleared_state['submittedAttempts']==3
        capture(company,'full-filters-clear-reopened')
        full_filter_trace={'appliedQuery':full_query,'restoredQuery':full_restored_state['lastSearch'],'clearedQuery':full_cleared_state['lastSearch'],'restoredFields':full_restored,'clearedFields':full_reopened,'restoreProcess':full_restore_process,'clearProcess':full_clear_process,'completedOriginalUnchanged':True}
        (OUT/(company+'-full-filters-process-restart.json')).write_text(json.dumps(full_filter_trace,indent=2)+'\n',encoding='utf-8')
        checks.append('A full process replacement restored every complete-form input and its real typed query; explicit clear followed by another replacement removed all advanced criteria without changing the original enquiry.')
        if not CANDIDATE and company == 'realtime-estates':
            retained_brand_marker = 'realtime-estates-only'
            type_value('Location',retained_brand_marker)
            tap('Search published homes')
            wait(lambda: notice_visible('Search filters saved on this device.'), 'first company retained marker saved', 45)
            assert rpc(backend,'state')['lastSearch']['location'] == retained_brand_marker
            capture(company,'filters-brand-marker')
            filter_trace['retainedMarkerForNextCompany'] = retained_brand_marker
            checks.append('The first company saved a distinctive public filter marker for the next company without clearing installed app data.')
        (OUT/(company+'-filters-process-restart.json')).write_text(json.dumps(filter_trace,indent=2)+'\n',encoding='utf-8')
        proofs.append({'policy':'actual-android-connected-pilot-v1','tenantSlug':company,'runtime':('Owned debug APK / React Native 0.86.3' if CANDIDATE else 'Expo Go 57.0.9 / React Native 0.86.3'),'packageId':PACKAGE,'ownedApkInstalled':bool(CANDIDATE),'apkSha256':CANDIDATE['apkSha256'] if CANDIDATE else None,'androidApi':adb('shell','getprop','ro.build.version.sdk'),'abi':'x86_64','tests':checks,'state':after,'pauseOperation':pause,'pauseState':paused_results,'nativeUiVerified':True,'networkFaultBridgeUsed':True,'galleryBytesVerified':target['actualGallery'],'linuxMediaImageId':target['linuxMediaImageId'],'nativeGalleryNavigationVerified':target['actualGallery'],'newPublicationApiVerified':target['actualGallery'],'nativeNewListingCreationVerified':False,'publicationPauseVerified':True,'customerUiVerified':CUSTOMER,'savedDetailNavigationVerified':CUSTOMER,'activeAccountLifecycleVerified':CUSTOMER,'publicFilterPersistenceVerified':True,'filterPersistence':filter_trace,'fullFilterPersistenceVerified':True,'fullFilterPersistence':full_filter_trace,'unconfirmedWriteAppKillRecoveryVerified':False,'physicalDeviceVerified':False,'standaloneApkVerified':False,'managedProviderVerified':False})
        print(json.dumps(proofs[-1]),flush=True)
    except BaseException:
        try:
            tree();capture(company,'failure')
            (OUT/(company+'-logcat.txt')).write_text(adb('logcat','-d','-t','500'),encoding='utf-8')
        except BaseException: pass
        raise
    finally:
        stop_group(metro)
        if backend and backend.poll() is None:
            try: backend.stdin.write('{"kind":"close"}\n');backend.stdin.flush();backend.wait(timeout=15)
            except (OSError,subprocess.TimeoutExpired):stop_group(backend)
        if metro_log:metro_log.close()
        if backend_log:backend_log.close()
manifest={'sourceCommit':os.environ['GITHUB_SHA'],'companies':proofs,'ownedCandidate':CANDIDATE,'physicalDeviceVerified':False,'standaloneApkVerified':False,'fileSha256':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in OUT.iterdir() if p.is_file()}}
(OUT/'proof.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
