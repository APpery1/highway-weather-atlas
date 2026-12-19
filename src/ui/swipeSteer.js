// Distances are CSS pixels. The driving loop owns repeat timing, just as for keys.
export function createSwipeSteer({ threshold, release = threshold * .55 }) {
  let active = false, anchorX, anchorY, dir = 0, peak = 0;

  function start(x, y) {
    active = true;
    anchorX = x;
    anchorY = y;
    dir = peak = 0;
  }

  function move(x, y) {
    if (!active) return null;
    const dx = x - anchorX;
    if (!dir) {
      const distance = Math.abs(dx), vertical = Math.abs(y - anchorY);
      if (distance < threshold || (vertical > threshold && vertical > 1.6 * distance)) return null;
      dir = Math.sign(dx);
      peak = distance;
      return { press: dir };
    }

    const travel = dir * dx;
    peak = Math.max(peak, travel);
    const releaseTravel = Math.max(release, peak - threshold);
    if (travel >= releaseTravel) return null;
    const overshoot = releaseTravel - travel;
    if (overshoot >= threshold) {
      // Count the part of a fast reversal beyond the release boundary.
      anchorX += dir * releaseTravel;
      anchorY = y;
      dir = -dir;
      peak = overshoot;
      return { release: true, press: dir };
    }
    // A retreat unpresses the key. Measure the next swipe from this sample.
    start(x, y);
    return { release: true };
  }

  function end() {
    active = false;
    const held = dir !== 0;
    dir = peak = 0;
    return held ? { release: true } : null;
  }

  return { start, move, end };
}
