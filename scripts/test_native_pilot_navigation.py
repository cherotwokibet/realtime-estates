"""Pure navigation-model checks; these do not launch or verify Android."""
import unittest
import xml.etree.ElementTree as ET
from native_pilot_navigation import seek_visible


class Viewport:
    def __init__(self, pages, position=0, stuck=False):
        self.pages, self.position, self.stuck = pages, position, stuck
        self.observations = 0
        self.moves = []

    def observe(self):
        self.observations += 1
        return self.pages[self.position]

    def move(self, down, observed):
        # The gesture receives the latest captured container, with no new dump.
        assert observed is self.pages[self.position]
        self.moves.append(down)
        if not self.stuck:
            self.position = max(0, min(len(self.pages)-1, self.position+(1 if down else -1)))


def fingerprint(page):
    return tuple(sorted(page.attrib.items()))


def wanted(page):
    return page if page.get('label') == 'Wanted' and page.get('enabled') == 'true' else None


class NavigationTests(unittest.TestCase):
    def pages(self, count=5):
        return [ET.Element('node', label=str(n), enabled='true') for n in range(count)]

    def search(self, viewport, directions=((True, 8), (False, 16))):
        return seek_visible(viewport.observe, wanted, viewport.move, fingerprint, directions)

    def test_visible_leaf_target_needs_no_gesture(self):
        page = ET.Element('node', label='Wanted', enabled='true')
        v = Viewport([page])
        self.assertIs(self.search(v), page)  # An Element with no children is falsey.
        self.assertEqual(v.observations, 1)
        self.assertEqual(v.moves, [])

    def test_opposite_direction_finds_target_after_real_bottom_edge(self):
        pages = self.pages(); pages[0].set('label', 'Wanted')
        v = Viewport(pages, 3)
        self.assertIs(self.search(v), pages[0])
        self.assertLess(len(v.moves), 8)
        self.assertEqual(v.observations, len(v.moves)+1)

    def test_missing_target_stops_at_both_edges_without_24_gestures(self):
        v = Viewport(self.pages(), 2)
        self.assertIsNone(self.search(v))
        self.assertLessEqual(len(v.moves), 10)
        self.assertEqual(v.observations, len(v.moves)+1)

    def test_stuck_viewport_is_not_mistaken_for_a_successful_control(self):
        pages = self.pages(); pages[4].set('label', 'Wanted')
        v = Viewport(pages, 2, stuck=True)
        self.assertIsNone(self.search(v))
        self.assertEqual(len(v.moves), 4)
        self.assertEqual(v.observations, 5)

    def test_one_consumed_gesture_does_not_hide_a_reachable_target(self):
        pages = self.pages(); pages[2].set('label', 'Wanted')
        v = Viewport(pages, stuck=True)
        def move(down, observed):
            v.move(down, observed)
            v.stuck = False
        result = seek_visible(v.observe, wanted, move, fingerprint, ((True, 8), (False, 16)))
        self.assertIs(result, pages[2])
        self.assertEqual(v.observations, len(v.moves)+1)

    def test_disabled_target_is_not_returned(self):
        pages = self.pages(); pages[2].set('label', 'Wanted'); pages[2].set('enabled', 'false')
        v = Viewport(pages, 2)
        self.assertIsNone(self.search(v))

    def test_changing_pages_still_obey_the_explicit_step_limit(self):
        pages = self.pages(100); pages[50].set('label', 'Wanted')
        v = Viewport(pages)
        self.assertIsNone(self.search(v, ((True, 2),)))
        self.assertEqual(v.observations, 3)
        self.assertEqual(len(v.moves), 2)


if __name__ == '__main__':
    unittest.main()
