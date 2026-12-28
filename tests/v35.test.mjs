import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BIKE_TUNINGS,
  FLAME_THEMES,
  getBikeTuning,
  getFlameTheme,
  loadGarageExtras,
  normalizeCustomization,
  normalizeGarageExtras,
  normalizePlate,
  saveGarageExtras
} from '../src/config/customization.js';
import {
  ACHIEVEMENTS,
  PLATE_UNLOCK_BADGES,
  createAchievementStore
} from '../src/config/badges.js';

function installMockStorage(t, { throwOnAccess = false } = {}) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data = new Map();
  let reads = 0;
  let writes = 0;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key) {
        reads++;
        if (throwOnAccess) throw new Error('localStorage read forbidden');
        return data.get(key) ?? null;
      },
      setItem(key, value) {
        writes++;
        if (throwOnAccess) throw new Error('localStorage write forbidden');
        data.set(key, String(value));
      }
    }
  });
  t.after(() => (old
    ? Object.defineProperty(globalThis, 'localStorage', old)
    : delete globalThis.localStorage));
  return {
    data,
    get reads() { return reads; },
    get writes() { return writes; },
    resetCounters() { reads = 0; writes = 0; }
  };
}

function createZeroMetrics() {
  return {
    syncCount: 0,
    slingshotCount: 0,
    blizzardSafeMeters: 0,
    thunderPasses: 0,
    mistPasses: 0,
    patrolFlashCount: 0,
    busPassCount: 0,
    jumpCount: 0,
    expressDeliveries: 0,
    expressFiveStarCount: 0,
    peakSpeedKmh: 0
  };
}

test('BIKE_TUNINGS and FLAME_THEMES definitions, immutability, fallbacks, and legacy compatibility', () => {
  assert.equal(Object.isFrozen(BIKE_TUNINGS), true);
  assert.equal(BIKE_TUNINGS.length, 3);
  assert.deepEqual(BIKE_TUNINGS.map(t => t.id), ['balanced', 'agile', 'heavy']);
  assert.equal(getBikeTuning('agile').omegaScale, 1.18);
  assert.equal(getBikeTuning('agile').nearMissPad, 0.14);
  assert.equal(getBikeTuning('agile').speedCapBonusKmh, -4);
  assert.equal(getBikeTuning('heavy').draftBoostScale, 1.20);
  assert.equal(getBikeTuning('heavy').slingshotBonusKmh, 8);
  assert.equal(getBikeTuning('heavy').speedCapBonusKmh, 12);
  assert.equal(getBikeTuning('heavy').overloadDurScale, 1.12);
  assert.equal(getBikeTuning('unknown').id, 'balanced');
  assert.equal(getBikeTuning(null).id, 'balanced');

  assert.equal(Object.isFrozen(FLAME_THEMES), true);
  assert.equal(FLAME_THEMES.length, 5);
  assert.deepEqual(
    FLAME_THEMES.map(f => [f.id, f.unlockBadges]),
    [['stock', 0], ['azure', 3], ['violet', 6], ['sakura', 9], ['molten', 12]]
  );
  assert.equal(getFlameTheme('stock').outer, null);
  assert.equal(getFlameTheme('stock').turbo, null);
  assert.equal(getFlameTheme('molten').outer, '#ff9614');
  assert.equal(getFlameTheme('molten').turbo, '#fff08a');
  assert.equal(getFlameTheme('nonexistent').id, 'stock');

  // Legacy normalizeCustomization shape must remain untouched.
  assert.deepEqual(
    Object.keys(normalizeCustomization(null)),
    ['liveryId', 'helmetSkinId', 'outfitId', 'changedAt']
  );
});

test('normalizePlate sanitizes, uppercases, clamps to 6 chars, and falls back to GHOST1', () => {
  assert.equal(normalizePlate('pel-99'), 'PEL-99');
  assert.equal(normalizePlate('  a\tb-1\n2\r\x003!@#中文45  '), 'AB-123');
  assert.equal(normalizePlate('abcdefghijk'), 'ABCDEF');
  assert.equal(normalizePlate('g0-7'), 'G0-7');
  assert.equal(normalizePlate(''), 'GHOST1');
  assert.equal(normalizePlate('   \n\t  '), 'GHOST1');
  assert.equal(normalizePlate('中文!@#$%^&*()ß'), 'GHOST1');
  assert.equal(normalizePlate(null), 'GHOST1');
  assert.equal(normalizePlate(undefined), 'GHOST1');
  assert.equal(normalizePlate(12345), 'GHOST1');
});

test('loadGarageExtras and saveGarageExtras persist under highway-atlas-garage-v3 and respect readOnly', t => {
  const storage = installMockStorage(t);

  assert.deepEqual(normalizeGarageExtras(null), {
    tuningId: 'balanced',
    flameId: 'stock',
    plateText: 'GHOST1'
  });

  saveGarageExtras({ tuningId: 'heavy', flameId: 'sakura', plateText: '  fast-99  ' });
  assert.equal(storage.data.has('highway-atlas-garage-v3'), true);
  assert.equal(storage.data.has('highway-atlas-custom-v1'), false);
  assert.deepEqual(loadGarageExtras(), {
    tuningId: 'heavy',
    flameId: 'sakura',
    plateText: 'FAST-9'
  });

  // Corrupted JSON falls back cleanly.
  storage.data.set('highway-atlas-garage-v3', '{bad json');
  assert.deepEqual(loadGarageExtras(), {
    tuningId: 'balanced',
    flameId: 'stock',
    plateText: 'GHOST1'
  });

  // readOnly must never touch localStorage for reads or writes.
  const strict = installMockStorage(t, { throwOnAccess: true });
  assert.deepEqual(loadGarageExtras(true), {
    tuningId: 'balanced',
    flameId: 'stock',
    plateText: 'GHOST1'
  });
  saveGarageExtras({ tuningId: 'agile', flameId: 'azure', plateText: 'ACE-1' }, true);
  assert.equal(strict.reads, 0);
  assert.equal(strict.writes, 0);
});

test('createAchievementStore evaluates all 12 badges accurately, avoids duplicates, and unlocks plate/flame tiers', t => {
  installMockStorage(t);
  assert.equal(Object.isFrozen(ACHIEVEMENTS), true);
  assert.equal(ACHIEVEMENTS.length, 12);
  assert.equal(PLATE_UNLOCK_BADGES, 2);

  const store = createAchievementStore();
  const m = createZeroMetrics();

  assert.equal(store.getUnlockedCount(), 0);
  assert.equal(store.isPlateUnlocked(), false);
  assert.equal(store.isFlameUnlocked('stock'), true);
  assert.equal(store.isFlameUnlocked('azure'), false);
  assert.equal(store.isFlameUnlocked('unknown'), false);
  assert.equal(store.evaluate(m), null);

  const steps = [
    ['first_sync', () => { m.syncCount = 0; }, () => { m.syncCount = 1; }],
    ['sync_streak', () => { m.syncCount = 9; }, () => { m.syncCount = 10; }],
    ['slingshot_pro', () => { m.slingshotCount = 4; }, () => { m.slingshotCount = 5; }],
    ['blizzard_runner', () => { m.blizzardSafeMeters = 4999.9; }, () => { m.blizzardSafeMeters = 5000; }],
    ['thunder_rider', () => { m.thunderPasses = 2; }, () => { m.thunderPasses = 3; }],
    ['mist_phantom', () => { m.mistPasses = 4; }, () => { m.mistPasses = 5; }],
    ['patrol_flash', () => { m.patrolFlashCount = 2; }, () => { m.patrolFlashCount = 3; }],
    ['titan_slayer', () => { m.busPassCount = 2; }, () => { m.busPassCount = 3; }],
    ['sky_vaulter', () => { m.jumpCount = 2; }, () => { m.jumpCount = 3; }],
    ['express_3', () => { m.expressDeliveries = 2; }, () => { m.expressDeliveries = 3; }],
    ['express_5star', () => { m.expressFiveStarCount = 4; }, () => { m.expressFiveStarCount = 5; }],
    ['mach_400', () => { m.peakSpeedKmh = 399.9; }, () => { m.peakSpeedKmh = 400; }]
  ];

  for (let i = 0; i < steps.length; i++) {
    const [expectedId, setBelow, setAt] = steps[i];
    setBelow();
    assert.equal(store.evaluate(m), null, `${expectedId} should not unlock below threshold`);
    setAt();
    const earned = store.evaluate(m);
    assert.equal(earned?.id, expectedId);
    assert.equal(store.isUnlocked(expectedId), true);
    // Never double-trigger on repeat evaluation or manual unlock.
    assert.equal(store.evaluate(m), null);
    assert.equal(store.unlock(expectedId), null);

    const count = i + 1;
    assert.equal(store.getUnlockedCount(), count);
    assert.equal(store.isPlateUnlocked(), count >= 2);
    assert.equal(store.isFlameUnlocked('azure'), count >= 3);
    assert.equal(store.isFlameUnlocked('violet'), count >= 6);
    assert.equal(store.isFlameUnlocked('sakura'), count >= 9);
    assert.equal(store.isFlameUnlocked('molten'), count >= 12);
  }

  assert.equal(store.getUnlockedIds().length, 12);
  assert.equal(store.unlock('not_a_real_badge'), null);
  assert.equal(store.getUnlockedCount(), 12);
});

test('createAchievementStore persists across reloads, handles batch unlock, resets, and enforces readOnly isolation', t => {
  const storage = installMockStorage(t);

  const first = createAchievementStore();
  const batchMetrics = createZeroMetrics();
  batchMetrics.syncCount = 10;
  batchMetrics.slingshotCount = 5;
  const firstEarned = first.evaluate(batchMetrics);
  assert.equal(firstEarned?.id, 'first_sync');
  assert.equal(first.getUnlockedCount(), 3);
  assert.deepEqual(
    first.getUnlockedIds(),
    ['first_sync', 'sync_streak', 'slingshot_pro']
  );
  assert.equal(first.isFlameUnlocked('azure'), true);
  assert.equal(storage.data.has('highway-atlas-badges-v1'), true);

  // Inject an unknown ID into persisted data and confirm reload filters it safely.
  storage.data.set(
    'highway-atlas-badges-v1',
    JSON.stringify(['first_sync', 'bogus_badge', 'mach_400', 'first_sync'])
  );
  const reloaded = createAchievementStore();
  assert.deepEqual(reloaded.getUnlockedIds(), ['first_sync', 'mach_400']);
  assert.equal(reloaded.isPlateUnlocked(), true);
  assert.equal(reloaded.isFlameUnlocked('azure'), false);

  reloaded.reset();
  assert.equal(reloaded.getUnlockedCount(), 0);
  const afterReset = createAchievementStore();
  assert.equal(afterReset.getUnlockedCount(), 0);

  // Strict readOnly must perform zero localStorage reads and zero writes.
  const strict = installMockStorage(t, { throwOnAccess: true });
  const ro = createAchievementStore({ readOnly: true });
  assert.equal(ro.getUnlockedCount(), 0);
  assert.equal(ro.unlock('first_sync')?.id, 'first_sync');
  assert.equal(ro.evaluate({ ...createZeroMetrics(), peakSpeedKmh: 420 })?.id, 'mach_400');
  assert.equal(ro.getUnlockedCount(), 2);
  assert.equal(ro.isPlateUnlocked(), true);
  ro.reset();
  assert.equal(ro.getUnlockedCount(), 0);
  assert.equal(strict.reads, 0);
  assert.equal(strict.writes, 0);
});
