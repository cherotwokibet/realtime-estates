"""Actual captured app/system XML regression for the bounded Android test gesture."""
from pathlib import Path
import sys, xml.etree.ElementTree as ET
sys.path.insert(0, str(Path('scripts').resolve()))
from native_pilot_geometry import app_scroll_bounds

package = 'com.boniface.realtor.preview.sample.homes.connected'
root = ET.parse('docs/evidence/native569-sample-first-sample-homes-catalogue.xml').getroot()
assert app_scroll_bounds(root, package) == (16, 64, 704, 1216)
root.insert(0, ET.Element('node', {'class': 'android.widget.EditText', 'package': package,
                               'scrollable': 'true', 'bounds': '[40,0][680,48]'}))
assert app_scroll_bounds(root, package) == (16, 64, 704, 1216)
try:
    app_scroll_bounds(ET.parse('docs/evidence/native569-sample-first-sample-homes-failure.xml').getroot(), package)
except AssertionError:
    pass
else:
    raise AssertionError('Observed system-UI-only failure must refuse gestures.')
print('3 captured-XML checks passed: app scroll container, clipped scrollable input, system-UI refusal.')
