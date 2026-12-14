// BEST is the only source of truth. A second unlock bit could drift out of sync.
export const LAOSJI_TARGET = 5_000_000;
const BEST_KEY = 'highway-atlas-challenge-best-v1';

function loadBest() {
  try {
    const value = JSON.parse(localStorage.getItem(BEST_KEY));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch { return 0; }
}

export function createChallengeRecord() {
  let best = loadBest(), saved = best, nextWrite = 0;
  function flush() {
    if (best === saved) return;
    // Don't replace a higher record already saved by another tab.
    const disk = loadBest();
    best = Math.max(best, disk);
    try {
      if (best > disk) localStorage.setItem(BEST_KEY, String(best));
      saved = best;
    } catch { /* Private storage: keep playing with the in-memory record. */ }
  }
  return {
    get best() { return best; },
    get unlocked() { return best >= LAOSJI_TARGET; },
    update(score, time) {
      const points = Math.round(score);
      if (!Number.isSafeInteger(points) || points <= best) return false;
      const earned = best < LAOSJI_TARGET && points >= LAOSJI_TARGET;
      best = points;
      if (earned || time >= nextWrite) {
        flush();
        nextWrite = time + 3;
      }
      return earned;
    },
    flush
  };
}
