// BEST is the only source of truth. A second unlock bit could drift out of sync.
export const LAOSJI_TARGET = 5_000_000;
const BEST_KEY = 'highway-atlas-challenge-best-v1';

const RUNS_KEY = 'highway-atlas-challenge-runs-v1';
export const RUN_LIMIT = 3;

export function isRun(run) {
  return typeof run?.id === 'string' && /^[a-z0-9-]{1,40}$/i.test(run.id) &&
    Number.isSafeInteger(run.score) && run.score > 0 &&
    Number.isSafeInteger(run.at) && run.at > 0 && run.at <= 8640000000000000;
}

export function mergeRuns(...lists) {
  const seen = new Set(), result = [];
  const runs = lists.flat().filter(isRun).sort((a, b) =>
    b.score - a.score || b.at - a.at || a.id.localeCompare(b.id));
  for (const { id, score, at } of runs) {
    if (seen.has(id)) continue;
    result.push({ id, score, at });
    seen.add(id);
    if (result.length === RUN_LIMIT) break;
  }
  return result;
}

function loadRuns() {
  try { return mergeRuns(JSON.parse(localStorage.getItem(RUNS_KEY))); }
  catch { return []; }
}

function loadBest() {
  try {
    const value = JSON.parse(localStorage.getItem(BEST_KEY));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch { return 0; }
}

export function createChallengeRecord({ readOnly = false, local = true } = {}) {
  let runs = local ? loadRuns() : [];
  let saved = local ? loadBest() : 0, nextWrite = 0;
  let best = Math.max(saved, runs[0]?.score ?? 0);
  function flush() {
    if (!local || readOnly || best === saved) return;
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
    get runs() { return runs; },
    restore(points, history = []) {
      runs = mergeRuns(runs, history);
      best = Math.max(best, runs[0]?.score ?? 0, Number.isSafeInteger(points) ? points : 0);
      flush();
    },
    finish(points) {
      if (readOnly || !Number.isSafeInteger(points) || points <= 0) return null;
      const at = Date.now();
      const id = globalThis.crypto?.randomUUID?.() ?? at.toString(36) + '-' + Math.random().toString(36).slice(2);
      const entry = { id, score: points, at };
      runs = mergeRuns(runs, local ? loadRuns() : [], [entry]);
      best = Math.max(best, runs[0].score);
      flush();
      if (local) {
        try { localStorage.setItem(RUNS_KEY, JSON.stringify(runs)); }
        catch { /* Keep the list for this session. */ }
      }
      return entry;
    },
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
