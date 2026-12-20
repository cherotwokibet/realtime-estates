"""Keep rehearsal scroll gestures inside the current app's actual scroll container."""
import re

def app_scroll_bounds(root, package):
    candidates = []
    for node in root.iter('node'):
        if (node.get('package') != package or node.get('class') != 'android.widget.ScrollView'
                or node.get('scrollable') != 'true'):
            continue
        values = tuple(map(int, re.findall(r'\d+', node.get('bounds', ''))))
        if len(values) != 4:
            continue
        left, top, right, bottom = values
        clipped = (max(16, left), max(64, top), min(704, right), min(1216, bottom))
        if clipped[2] - clipped[0] >= 160 and clipped[3] - clipped[1] >= 200:
            candidates.append(clipped)
    assert candidates, 'No usable scroll container in the current owned app; refuse a system-UI gesture.'
    return max(candidates, key=lambda b: (b[2]-b[0]) * (b[3]-b[1]))
