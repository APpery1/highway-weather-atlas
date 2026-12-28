import { FLAME_THEMES } from './customization.js';

const STORAGE_KEY = 'highway-atlas-badges-v1';

export const PLATE_UNLOCK_BADGES = 2;

export const ACHIEVEMENTS = Object.freeze([
  Object.freeze({ id: 'first_sync', name: '节拍初鸣', desc: '触发 1 次音浪 SYNC 踩拍', icon: '♪' }),
  Object.freeze({ id: 'sync_streak', name: '音浪指挥家', desc: '单局累计 10 次 SYNC 踩拍', icon: '♫' }),
  Object.freeze({ id: 'slingshot_pro', name: '弹弓大师', desc: '单局完成 5 次弹弓超车', icon: '⚡' }),
  Object.freeze({ id: 'blizzard_runner', name: '踏雪无痕', desc: '暴雪中连续无伤行驶 5 KM', icon: '❄' }),
  Object.freeze({ id: 'thunder_rider', name: '追雷骑手', desc: '雷霆充能期间完成 3 次擦肩', icon: '⛈' }),
  Object.freeze({ id: 'mist_phantom', name: '破雾魅影', desc: '晨雾中完成 5 次擦肩', icon: '☁' }),
  Object.freeze({ id: 'patrol_flash', name: '极速抓拍', desc: '单局触发 3 次警车极速抓拍', icon: '✦' }),
  Object.freeze({ id: 'titan_slayer', name: '巨兽掠影', desc: '单局完成 3 次双层巴士擦肩', icon: '▣' }),
  Object.freeze({ id: 'sky_vaulter', name: '凌空飞跃', desc: '单局完成 3 次跳台飞跃', icon: '▲' }),
  Object.freeze({ id: 'express_3', name: '准时急送', desc: '鹈鹕急送单局送达 3 单', icon: '⏱' }),
  Object.freeze({ id: 'express_5star', name: '五星骑手', desc: '鹈鹕急送单局达成 5 次五星送达', icon: '★' }),
  Object.freeze({ id: 'mach_400', name: '破壁 400+', desc: '极限超载时速突破 400 KM/H', icon: '🔥' })
]);

const badgeById = new Map(ACHIEVEMENTS.map(b => [b.id, b]));
const flameThresholds = new Map(FLAME_THEMES.map(f => [f.id, f.unlockBadges]));

function meetsCondition(id, m) {
  switch (id) {
    case 'first_sync': return m.syncCount >= 1;
    case 'sync_streak': return m.syncCount >= 10;
    case 'slingshot_pro': return m.slingshotCount >= 5;
    case 'blizzard_runner': return m.blizzardSafeMeters >= 5000;
    case 'thunder_rider': return m.thunderPasses >= 3;
    case 'mist_phantom': return m.mistPasses >= 5;
    case 'patrol_flash': return m.patrolFlashCount >= 3;
    case 'titan_slayer': return m.busPassCount >= 3;
    case 'sky_vaulter': return m.jumpCount >= 3;
    case 'express_3': return m.expressDeliveries >= 3;
    case 'express_5star': return m.expressFiveStarCount >= 5;
    case 'mach_400': return m.peakSpeedKmh >= 400;
    default: return false;
  }
}

export function createAchievementStore({ readOnly = false } = {}) {
  const unlocked = new Set();

  if (!readOnly) {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (Array.isArray(saved)) {
        for (let i = 0; i < saved.length; i++) {
          const id = saved[i];
          if (badgeById.has(id)) unlocked.add(id);
        }
      }
    } catch { /* Storage unavailable or corrupted: start with empty in-memory set. */ }
  }

  function persist() {
    if (readOnly) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...unlocked]));
    } catch { /* Keep in-memory unlocks when storage is unavailable. */ }
  }

  function evaluate(metrics) {
    if (!metrics || unlocked.size >= ACHIEVEMENTS.length) return null;
    let firstUnlocked = null;
    for (let i = 0; i < ACHIEVEMENTS.length; i++) {
      const badge = ACHIEVEMENTS[i];
      if (unlocked.has(badge.id)) continue;
      if (meetsCondition(badge.id, metrics)) {
        unlocked.add(badge.id);
        if (firstUnlocked === null) firstUnlocked = badge;
      }
    }
    if (firstUnlocked !== null) persist();
    return firstUnlocked;
  }

  function unlock(id) {
    const badge = badgeById.get(id);
    if (!badge || unlocked.has(id)) return null;
    unlocked.add(id);
    persist();
    return badge;
  }

  function isUnlocked(id) {
    return unlocked.has(id);
  }

  function getUnlockedIds() {
    return [...unlocked];
  }

  function getUnlockedCount() {
    return unlocked.size;
  }

  function isFlameUnlocked(flameId) {
    const needed = flameThresholds.get(flameId);
    return needed !== undefined && unlocked.size >= needed;
  }

  function isPlateUnlocked() {
    return unlocked.size >= PLATE_UNLOCK_BADGES;
  }

  function reset() {
    unlocked.clear();
    persist();
  }

  return {
    evaluate,
    unlock,
    isUnlocked,
    getUnlockedIds,
    getUnlockedCount,
    isFlameUnlocked,
    isPlateUnlocked,
    reset
  };
}
