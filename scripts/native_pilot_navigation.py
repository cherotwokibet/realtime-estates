"""Bounded visible-control search, with one observation per actual scroll."""


def seek_visible(observe, match, move, fingerprint, directions):
    """Stop a direction at its observed edge; never infer or click a target."""
    current = observe()
    for direction, limit in directions:
        if not isinstance(direction, bool) or type(limit) is not int or not 0 <= limit <= 100:
            raise ValueError('Invalid bounded navigation direction.')
        previous = fingerprint(current)
        unchanged = 0
        for step in range(limit + 1):
            target = match(current)
            if target is not None:
                return target
            if step == limit:
                break
            move(direction, current)
            current = observe()
            state = fingerprint(current)
            if state == previous:
                # Android can consume one gesture while changing focus. Require
                # a second unchanged observation before declaring an edge.
                unchanged += 1
                if unchanged == 2:
                    break
            else:
                unchanged = 0
            previous = state
    return None
