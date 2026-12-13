// ==UserScript==
// @name         高架环游 3D · 官方演示外挂（挑战模式极限避让）
// @namespace    highway-weather-atlas-autopilot
// @version      1.2.0
// @description  零侵入挑战模式自动避让变道：基于 60Hz 弹簧前向仿真与 4 车道 DP 逃生规划，确保 0 撞车并最大化【极限避让】触发率（仅限本地部署 ?debug=1 启动）
// @match        *://localhost:*/*
// @match        *://127.0.0.1:*/*
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname) || location.protocol === 'file:';
  if (!isLocalHost) return;

  if (window.__PELICAN_AUTOPILOT__ && typeof window.__PELICAN_AUTOPILOT__.destroy === 'function') {
    window.__PELICAN_AUTOPILOT__.destroy();
  }

  // Exact physics & gameplay constants matching src/main.js and src/entities/traffic.js.
  const DT = 1 / 60;
  const LANE_COUNT = 4;
  const BIKE_HALF_S = 1.15;
  const COLLIDE_HALF_X = 0.26 + 0.33; // 0.59 lanes
  const CAPTURE_HALF_X = 0.56;
  const SETTLE_HALF_X = 0.62;
  const SETTLE_MAX_RELS = 4.5;
  const EXTREME_TTC = 0.38;
  const EXTREME_GAP = 9.5;
  const DODGE_MAX_TTC = 1.20;
  const DODGE_MAX_GAP = 34.0;
  const SPRING_OMEGA2 = 81;  // omega^2 (omega = 9)
  const SPRING_DAMP = 18;    // 2 * omega
  const CAR_CHANGE_TIME = 0.85;
  const OVERLOAD_ACCEL_MULT = 1.4;
  const SPEED_SAFETY_LIMIT = 1200;
  const CAR_LENGTH = { sedan: 4.50, suv: 4.75, coupe: 4.45, van: 5.40 };

  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  const config = {
    enabled: true,
    challengeOnly: true,
    autoThrottle: true,
    autoOverload: false,
    activeHunt: true,
    showHud: true,
    // Trigger inside the engine's exact (ttc <= 0.38 || gap <= 9.5) boundary.
    // setLane() invokes captureDodge() synchronously with current state, guaranteeing tight=true
    // while retaining ~0.15s margin above the 0.22s lateral clearance time.
    triggerTtc: 0.378,
    triggerGap: 9.46,
    overloadCruiseKmh: 455
  };

  if (window.__PELICAN_AUTOPILOT_BOOT__ && typeof window.__PELICAN_AUTOPILOT_BOOT__ === 'object') {
    Object.assign(config, window.__PELICAN_AUTOPILOT_BOOT__);
  }

  const stats = {
    dodgesDetected: 0,
    extremeDodges: 0,
    closeDodges: 0,
    safeDodges: 0,
    emergencyBrakes: 0,
    earlyPrepositions: 0,
    decisions: 0,
    statusText: '等待游戏初始化',
    detailText: ''
  };

  const abort = new AbortController();
  let rafId = 0;
  let backupTimerId = 0;
  let destroyed = false;

  // Synthetic keyboard input state (ArrowUp / ArrowDown are tracked separately from KeyW / KeyS in hud.js).
  let synThrottle = false;
  let synBrake = false;
  let humanBrake = false;
  let humanThrottle = false;
  let lastThrottlePulseMs = 0;

  // Motion & shadow pendingDodge estimator state.
  let hasPrev = false;
  let prevS = 0;
  let prevLane = 1;
  let prevSpeed = 0;
  let prevExtremeCount = 0;
  let prevDodgeScore = 0;
  let prevGameMode = '';
  let estLaneVel = 0;
  let simTime = 0;
  let lastLaneCmdAt = -10;
  let lastHuntAt = -10;

  const pending = {
    active: false,
    slot: -1,
    wasExtreme: false,
    expiresAt: 0,
    targetLane: 1
  };

  // ---------------------------------------------------------------------------
  // Synthetic input helpers
  // ---------------------------------------------------------------------------
  function dispatchKey(type, code, key) {
    window.dispatchEvent(new KeyboardEvent(type, {
      code,
      key,
      bubbles: true,
      cancelable: true
    }));
  }

  function setSyntheticPedals(wantThrottle, wantBrake) {
    if (wantBrake && wantThrottle) wantThrottle = false;
    if (wantThrottle !== synThrottle) {
      dispatchKey(wantThrottle ? 'keydown' : 'keyup', 'ArrowUp', 'ArrowUp');
      synThrottle = wantThrottle;
      if (wantThrottle) lastThrottlePulseMs = performance.now();
    }
    if (wantBrake !== synBrake) {
      dispatchKey(wantBrake ? 'keydown' : 'keyup', 'ArrowDown', 'ArrowDown');
      synBrake = wantBrake;
    }
  }

  function releaseSyntheticPedals() {
    setSyntheticPedals(false, false);
  }

  function ensureThrottleHeld(st) {
    if (synBrake) setSyntheticPedals(true, false);
    if (!synThrottle) {
      setSyntheticPedals(true, false);
      return;
    }
    const now = performance.now();
    if (st.speedKmh < st.currentMaxSpeed - 0.5 && st.speedKmh <= prevSpeed + 0.01 && now - lastThrottlePulseMs > 120) {
      dispatchKey('keydown', 'ArrowUp', 'ArrowUp');
      lastThrottlePulseMs = now;
    }
  }

  // ---------------------------------------------------------------------------
  // Exact traffic physics & physically tight uncertainty envelopes
  // ---------------------------------------------------------------------------
  function prepareCars(snapshot) {
    const n = snapshot.length;
    const cars = new Array(n);
    for (let i = 0; i < n; i++) {
      const v = snapshot[i];
      const len = CAR_LENGTH[v.type] || 4.75;
      cars[i] = {
        slot: v.slot,
        type: v.type,
        length: len,
        halfL: len * 0.5,
        halfS: BIKE_HALF_S + len * 0.5,
        lane: v.lane,
        targetLane: v.targetLane,
        fromLane: v.state === 'evading' ? (v.targetLane - v.signal) : v.lane,
        relS: v.relS,
        v0: v.speed / 3.6,
        speedKmh: v.speed,
        braking: !!v.braking,
        suddenBraking: !!v.suddenBraking,
        signal: v.signal || 0,
        state: v.state || 'cruising',
        noticeTime: v.noticeTime || 2.0,
        signalClock: v.signalClock || 0,
        hasSlowLeader: false,
        leaderV: 99
      };
    }
    for (let i = 0; i < n; i++) {
      const a = cars[i];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const b = cars[j];
        const ds = b.relS - a.relS;
        if (ds > 0 && ds < 42 && b.v0 < a.v0 + 0.5) {
          if (Math.abs(b.lane - a.lane) < 0.65 || Math.abs(b.targetLane - a.lane) < 0.65) {
            a.hasSlowLeader = true;
            if (b.v0 < a.leaderV) a.leaderV = b.v0;
          }
        }
      }
    }
    return cars;
  }

  // Short-horizon conservative bounds (for exact 60Hz collision verification up to ~0.75s).
  function carBoundsShort(c, t, out) {
    const v0 = c.v0;
    if (c.suddenBraking || c.braking) {
      const a = 16;
      const vFloor = c.hasSlowLeader ? Math.min(c.leaderV, 8.33) : Math.min(v0, Math.max(8.33, v0 * 0.44));
      const tb = Math.min(t, Math.max(0, v0 - vFloor) / a);
      out.sMin = c.relS + v0 * tb - 0.5 * a * tb * tb + vFloor * Math.max(0, t - tb);
      out.sMax = c.relS + v0 * t + 0.9 * t * t;
    } else if (c.hasSlowLeader) {
      const a = 11.5;
      const vFloor = Math.min(v0, Math.max(0, c.leaderV - 1.5));
      const tb = Math.min(t, Math.max(0, v0 - vFloor) / a);
      out.sMin = c.relS + v0 * tb - 0.5 * a * tb * tb + vFloor * Math.max(0, t - tb);
      out.sMax = c.relS + v0 * t + 0.4 * t * t;
    } else {
      // Free cruising car has 0.28s brakeLead before sudden -16 m/s^2 deceleration.
      const t1 = Math.min(t, 0.28);
      const t2 = Math.max(0, t - 0.28);
      const vFloor = Math.min(v0, Math.max(8.33, v0 * 0.44));
      const a = 16;
      const tb2 = Math.min(t2, Math.max(0, v0 - vFloor) / a);
      out.sMin = c.relS + v0 * t1 + v0 * tb2 - 0.5 * a * tb2 * tb2 + vFloor * Math.max(0, t2 - tb2);
      out.sMax = c.relS + v0 * t + 0.9 * t * t;
    }

    if (c.state === 'evading') {
      const u = clamp((c.signalClock + t) / CAR_CHANGE_TIME, 0, 1);
      const l = c.fromLane + c.signal * u * u * (3 - 2 * u);
      out.lMin = l;
      out.lMax = l;
    } else if (c.state === 'signaling') {
      const remain = Math.max(0, c.noticeTime - c.signalClock);
      if (t <= remain) {
        out.lMin = c.lane;
        out.lMax = c.lane;
      } else {
        const u = clamp((t - remain) / CAR_CHANGE_TIME, 0, 1);
        const lMove = c.lane + c.signal * u * u * (3 - 2 * u);
        out.lMin = Math.min(c.lane, lMove);
        out.lMax = Math.max(c.lane, lMove);
      }
    } else {
      out.lMin = c.lane;
      out.lMax = c.lane;
    }
  }

  // Strategic bounded-uncertainty bounds for multi-second 4-lane DP lookahead.
  function carBoundsDP(c, t, out) {
    const v0 = c.v0;
    let sNom;
    if (c.suddenBraking) {
      const vFloor = Math.min(v0, Math.max(8.33, v0 * 0.50));
      const tb = Math.min(t, Math.max(0, v0 - vFloor) / 11);
      sNom = c.relS + v0 * tb - 5.5 * tb * tb + vFloor * Math.max(0, t - tb);
    } else if (c.braking) {
      const vFloor = Math.min(v0, Math.max(8.33, c.hasSlowLeader ? c.leaderV : v0 * 0.72));
      const tb = Math.min(t, Math.max(0, v0 - vFloor) / 6);
      sNom = c.relS + v0 * tb - 3 * tb * tb + vFloor * Math.max(0, t - tb);
    } else {
      sNom = c.relS + v0 * t;
    }
    const pad = 1.4 + Math.min(4.2, t * 1.8);
    out.sMin = sNom - pad;
    out.sMax = sNom + pad * 0.7;

    if (c.state === 'evading') {
      const u = clamp((c.signalClock + t) / CAR_CHANGE_TIME, 0, 1);
      const l = c.fromLane + c.signal * u * u * (3 - 2 * u);
      out.lMin = l;
      out.lMax = l;
    } else if (c.state === 'signaling') {
      const remain = Math.max(0, c.noticeTime - c.signalClock);
      if (t <= remain) {
        out.lMin = c.lane;
        out.lMax = c.lane;
      } else if (t <= remain + CAR_CHANGE_TIME + 0.30) {
        const u = clamp((t - remain) / CAR_CHANGE_TIME, 0, 1);
        const lMove = c.lane + c.signal * u * u * (3 - 2 * u);
        out.lMin = Math.min(c.lane, lMove);
        out.lMax = Math.max(c.lane, lMove);
      } else {
        out.lMin = c.targetLane;
        out.lMax = c.targetLane;
      }
    } else {
      out.lMin = c.lane;
      out.lMax = c.lane;
    }
  }

  function sweptEnvelopeHit(pS0, pS1, pL0, pL1, c0, c1, halfS, halfX) {
    const pLoS = Math.min(pS0, pS1), pHiS = Math.max(pS0, pS1);
    if (pHiS < Math.min(c0.sMin, c1.sMin) - halfS || pLoS > Math.max(c0.sMax, c1.sMax) + halfS) return false;
    const pLoL = Math.min(pL0, pL1), pHiL = Math.max(pL0, pL1);
    if (pHiL < Math.min(c0.lMin, c1.lMin) - halfX || pLoL > Math.max(c0.lMax, c1.lMax) + halfX) return false;

    const sMid0 = 0.5 * (c0.sMin + c0.sMax);
    const sMid1 = 0.5 * (c1.sMin + c1.sMax);
    const sRad = halfS + 0.5 * Math.max(c0.sMax - c0.sMin, c1.sMax - c1.sMin);
    const lMid0 = 0.5 * (c0.lMin + c0.lMax);
    const lMid1 = 0.5 * (c1.lMin + c1.lMax);
    const lRad = halfX + 0.5 * Math.max(c0.lMax - c0.lMin, c1.lMax - c1.lMin);

    let enter = 0, exit = 1;
    const s0 = sMid0 - pS0, s1 = sMid1 - pS1, ds = s1 - s0;
    if (ds === 0) {
      if (Math.abs(s0) > sRad) return false;
    } else {
      const a = (-sRad - s0) / ds, b = (sRad - s0) / ds;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (enter > exit) return false;
    }
    const x0 = lMid0 - pL0, x1 = lMid1 - pL1, dx = x1 - x0;
    if (dx === 0) return Math.abs(x0) <= lRad;
    const a = (-lRad - x0) / dx, b = (lRad - x0) / dx;
    return Math.max(enter, Math.min(a, b)) <= Math.min(exit, Math.max(a, b));
  }

  function stepPlayerSpeed(spd, currentMaxSpeed, accelMult, overloadRem, throttle, brake) {
    const burning = overloadRem > 0;
    if (!burning && spd > currentMaxSpeed) {
      const decay = Math.max(52, (spd - currentMaxSpeed) * 1.15);
      return Math.max(0, Math.max(currentMaxSpeed, spd - DT * decay) - (brake ? DT * 42 : 0));
    }
    const accel = brake ? -42 : throttle ? 28 * accelMult : 0;
    return clamp(spd + DT * accel * (burning ? OVERLOAD_ACCEL_MULT : 1), 0, burning ? SPEED_SAFETY_LIMIT : currentMaxSpeed);
  }

  const bPrev = { sMin: 0, sMax: 0, lMin: 0, lMax: 0 };
  const bCurr = { sMin: 0, sMax: 0, lMin: 0, lMax: 0 };

  function simulateRollout(st, cars, schedule, horizonSec) {
    const ticks = Math.ceil(horizonSec / DT);
    let pS = 0;
    let pLane = st.lane;
    let pVel = estLaneVel;
    let pTarget = schedule.startTarget;
    let spd = st.speedKmh;
    let ol = st.overloadTimer || 0;
    const cap = st.currentMaxSpeed;
    const am = st.accelMultiplier || 1;
    const dodgeSlot = schedule.dodgeSlot ?? -1;
    const baseSafetyS = schedule.safetyS ?? 1.40;
    const baseSafetyX = schedule.safetyX ?? 0.062;
    const dodgeSafetyS = schedule.dodgeSafetyS ?? 0.58;
    const dodgeSafetyX = schedule.dodgeSafetyX ?? 0.036;
    const sw1Tick = schedule.switchTime >= 0 ? Math.round(schedule.switchTime / DT) : -1;
    const sw2Tick = schedule.switch2Time >= 0 ? Math.round(schedule.switch2Time / DT) : -1;
    let minClearance = Infinity;

    for (let k = 1; k <= ticks; k++) {
      const tPrev = (k - 1) * DT;
      const tCurr = k * DT;
      if (k - 1 === sw1Tick) pTarget = schedule.switchLane;
      if (k - 1 === sw2Tick) pTarget = schedule.switch2Lane;

      const prevPS = pS;
      const prevPL = pLane;

      spd = stepPlayerSpeed(spd, cap, am, ol, schedule.throttle, schedule.brake);
      pS += spd * DT / 3.6;
      pVel += DT * (SPRING_OMEGA2 * (pTarget - pLane) - SPRING_DAMP * pVel);
      pLane = clamp(pLane + DT * pVel, 0, LANE_COUNT - 1);
      if (Math.abs(pLane - pTarget) + Math.abs(pVel) < 1e-5) { pLane = pTarget; pVel = 0; }
      if (ol > 0) ol = Math.max(0, ol - DT);

      const useDP = tCurr > 0.72;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (c.relS < -25 && c.v0 <= spd / 3.6) continue;
        if (c.relS - pS > 300) continue;

        if (useDP) {
          carBoundsDP(c, tPrev, bPrev);
          carBoundsDP(c, tCurr, bCurr);
        } else {
          carBoundsShort(c, tPrev, bPrev);
          carBoundsShort(c, tCurr, bCurr);
        }

        const isDodge = c.slot === dodgeSlot;
        const sPad = isDodge ? dodgeSafetyS : baseSafetyS;
        const xPad = isDodge ? dodgeSafetyX : baseSafetyX;

        if (sweptEnvelopeHit(prevPS, pS, prevPL, pLane, bPrev, bCurr, c.halfS + sPad, COLLIDE_HALF_X + xPad)) {
          return {
            safe: false,
            hitTime: tCurr,
            hitSlot: c.slot,
            minClearance: 0,
            endS: pS,
            endLane: pLane,
            endVel: pVel,
            endSpeed: spd,
            endOverload: ol
          };
        }

        if (pS >= bCurr.sMin - c.halfS - 1.8 && pS <= bCurr.sMax + c.halfS + 1.8) {
          const dL = pLane < bCurr.lMin ? (bCurr.lMin - pLane) : (pLane > bCurr.lMax ? (pLane - bCurr.lMax) : 0);
          const margin = dL - COLLIDE_HALF_X;
          if (margin < minClearance) minClearance = margin;
        }
      }
    }

    return {
      safe: true,
      hitTime: Infinity,
      hitSlot: -1,
      minClearance,
      endS: pS,
      endLane: pLane,
      endVel: pVel,
      endSpeed: spd,
      endOverload: ol
    };
  }

  // ---------------------------------------------------------------------------
  // 4-Lane Rolling Dynamic Programming Survival Horizon (11 * 0.22s = 2.42s beyond startT)
  // Step size 0.22s matches the exact lateral clearance time of the omega=9 spring!
  // ---------------------------------------------------------------------------
  const DP_STEPS = 11;
  const DP_DT = 0.22;
  const dpBuf = new Float64Array((DP_STEPS + 1) * LANE_COUNT);
  const dpClearFull = new Uint8Array(DP_STEPS * LANE_COUNT);
  const dpClearEarly = new Uint8Array(DP_STEPS * LANE_COUNT);
  const dpClearLate = new Uint8Array(DP_STEPS * LANE_COUNT);
  const dpScratch = { sMin: 0, sMax: 0, lMin: 0, lMax: 0 };

  function isLaneClearDP(cars, t, pS, laneIdx, sPad, xPad) {
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (t <= 0.72) carBoundsShort(c, t, dpScratch);
      else carBoundsDP(c, t, dpScratch);
      if (pS < dpScratch.sMin - c.halfS - sPad || pS > dpScratch.sMax + c.halfS + sPad) continue;
      if (laneIdx < dpScratch.lMin - COLLIDE_HALF_X - xPad || laneIdx > dpScratch.lMax + COLLIDE_HALF_X + xPad) continue;
      return false;
    }
    return true;
  }

  function solveDPSurvival(st, cars, startT, startS, startSpeed, startOverload, throttle, brake) {
    const cap = st.currentMaxSpeed;
    const am = st.accelMultiplier || 1;
    let pS = startS;
    let spd = startSpeed;
    let ol = startOverload;

    // 4 sub-samples per 0.22s step: t = 0.00, 0.073, 0.147, 0.220
    for (let k = 0; k < DP_STEPS; k++) {
      const baseT = startT + k * DP_DT;
      const stepS = [pS, 0, 0, 0];
      for (let m = 1; m <= 3; m++) {
        // 4 or 5 60Hz ticks (~0.0733s)
        const ticks = m === 2 ? 5 : 4;
        for (let q = 0; q < ticks; q++) {
          spd = stepPlayerSpeed(spd, cap, am, ol, throttle, brake);
          pS += spd * DT / 3.6;
          if (ol > 0) ol = Math.max(0, ol - DT);
        }
        stepS[m] = pS;
      }

      for (let l = 0; l < LANE_COUNT; l++) {
        const c0 = isLaneClearDP(cars, baseT, stepS[0], l, 0.75, 0.045);
        const c1 = isLaneClearDP(cars, baseT + 0.073, stepS[1], l, 0.75, 0.045);
        const c2 = isLaneClearDP(cars, baseT + 0.147, stepS[2], l, 0.75, 0.045);
        const c3 = isLaneClearDP(cars, baseT + DP_DT, stepS[3], l, 0.75, 0.045);
        const idx = k * LANE_COUNT + l;
        // During a 1-lane switch starting at t=0: source lane occupied [0..0.22], target lane entered [0.13..0.22].
        dpClearEarly[idx] = (c0 && c1 && c2) ? 1 : 0;
        dpClearLate[idx] = (c2 && c3) ? 1 : 0;
        dpClearFull[idx] = (c0 && c1 && c2 && c3) ? 1 : 0;
      }
    }

    for (let l = 0; l < LANE_COUNT; l++) {
      dpBuf[DP_STEPS * LANE_COUNT + l] = (l === 1 || l === 2) ? 1.0 : 0.96;
    }

    for (let k = DP_STEPS - 1; k >= 0; k--) {
      for (let l = 0; l < LANE_COUNT; l++) {
        const idx = k * LANE_COUNT + l;
        let best = 0;
        if (dpClearFull[idx]) {
          best = Math.max(best, dpBuf[(k + 1) * LANE_COUNT + l]);
        }
        if (dpClearEarly[idx]) {
          if (l > 0 && dpClearLate[idx - 1]) {
            const v = dpBuf[(k + 1) * LANE_COUNT + (l - 1)] * 0.985;
            if (v > best) best = v;
          }
          if (l < LANE_COUNT - 1 && dpClearLate[idx + 1]) {
            const v = dpBuf[(k + 1) * LANE_COUNT + (l + 1)] * 0.985;
            if (v > best) best = v;
          }
        }
        dpBuf[idx] = best;
      }
    }

    return [dpBuf[0], dpBuf[1], dpBuf[2], dpBuf[3]];
  }

  // ---------------------------------------------------------------------------
  // Exact captureDodge() mirror
  // ---------------------------------------------------------------------------
  function findCaptureCar(st, cars) {
    let nearest = null;
    let gap = Infinity;
    let closing = 0;
    const vBike = st.speedKmh / 3.6;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (Math.abs(c.lane - st.lane) >= CAPTURE_HALF_X) continue;
      const d = c.relS - c.halfS;
      const vRel = vBike - c.v0;
      if (d > 0 && d < gap && vRel > 2.5) {
        nearest = c;
        gap = d;
        closing = vRel;
      }
    }
    if (!nearest) return null;
    return { car: nearest, gap, vRel: closing, ttc: gap / closing };
  }

  function findNextCarInLane(st, cars, laneIdx, minRelS = 8) {
    let best = null;
    let bestGap = Infinity;
    const vBike = st.speedKmh / 3.6;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const inLane = Math.abs(c.lane - laneIdx) < 0.52 ||
        (c.state !== 'cruising' && Math.abs(c.targetLane - laneIdx) < 0.52);
      if (!inLane) continue;
      const gap = c.relS - c.halfS;
      const vRel = vBike - c.v0;
      if (gap > minRelS && gap < bestGap && vRel > 3.5) {
        bestGap = gap;
        best = { car: c, gap, vRel, ttc: gap / vRel };
      }
    }
    return best;
  }

  // ---------------------------------------------------------------------------
  // Strict zero-suicide candidate evaluator (supports BOTH 1-lane & 2-lane chains!)
  // ---------------------------------------------------------------------------
  function evaluateImmediateSwitch(st, cars, toLane, throttle, brake, dodgeSlot, safetyScale = 1.0) {
    // Path A: 1-lane switch to `toLane` (0.28s exact 60Hz rollout clears source lane, then 2.42s DP).
    const rollT = 0.28;
    const rollout = simulateRollout(st, cars, {
      startTarget: toLane,
      switchTime: -1,
      switchLane: toLane,
      switch2Time: -1,
      switch2Lane: toLane,
      throttle,
      brake,
      dodgeSlot,
      safetyS: 1.30 * safetyScale,
      safetyX: 0.058 * safetyScale,
      dodgeSafetyS: 0.56 * safetyScale,
      dodgeSafetyX: 0.035 * safetyScale
    }, rollT);

    let bestValid = null;

    if (rollout.safe) {
      // Also verify a slightly longer stay (0.42s) OR immediate DP continuation from `toLane`.
      const dp = solveDPSurvival(
        st, cars,
        rollT, rollout.endS, rollout.endSpeed, rollout.endOverload,
        throttle, brake
      );
      const dpScore = dp[toLane];
      if (dpScore > 0) {
        let score = dpScore * 100;
        score += (toLane === 1 || toLane === 2) ? 15 : 0;
        score += Math.min(rollout.minClearance, 0.8) * 18;

        const nextInLane = findNextCarInLane(st, cars, toLane, 25);
        if (nextInLane && nextInLane.ttc >= 0.85 && nextInLane.ttc <= 2.6) {
          score += 14;
        } else if (nextInLane && nextInLane.ttc < 0.60) {
          score -= 14;
        }

        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (c.state === 'signaling' && c.targetLane === toLane && c.relS > -5 && c.relS < 130) {
            score -= 16;
          }
        }
        bestValid = { valid: true, rollout, dpScore, score, chainLane: -1 };
      }
    }

    // Path B: Explicit 2-lane chain (e.g. 3 -> 2 -> 1 or 0 -> 1 -> 2) for escaping edge traps
    // when the intermediate lane has a car 0.45-0.65s ahead that blocks staying in `toLane`!
    const curL = clamp(Math.round(st.targetLane), 0, LANE_COUNT - 1);
    const dir = Math.sign(toLane - curL);
    const chainLane = toLane + dir;
    if (dir !== 0 && chainLane >= 0 && chainLane < LANE_COUNT) {
      for (const swT of [0.15, 0.22]) {
        const chainRollT = swT + 0.30;
        const r2 = simulateRollout(st, cars, {
          startTarget: toLane,
          switchTime: swT,
          switchLane: chainLane,
          switch2Time: -1,
          switch2Lane: chainLane,
          throttle,
          brake,
          dodgeSlot,
          safetyS: 1.20 * safetyScale,
          safetyX: 0.055 * safetyScale,
          dodgeSafetyS: 0.54 * safetyScale,
          dodgeSafetyX: 0.034 * safetyScale
        }, chainRollT);
        if (!r2.safe) continue;
        const dp2 = solveDPSurvival(st, cars, chainRollT, r2.endS, r2.endSpeed, r2.endOverload, throttle, brake);
        const dpScore2 = dp2[chainLane];
        if (dpScore2 > 0) {
          // Slight preference (-4) for clean 1-lane moves when both work, otherwise gladly take the 2-lane escape!
          let score2 = dpScore2 * 100 - 4;
          score2 += (chainLane === 1 || chainLane === 2) ? 15 : 0;
          score2 += Math.min(r2.minClearance, 0.8) * 16;
          if (!bestValid || score2 > bestValid.score) {
            bestValid = { valid: true, rollout: r2, dpScore: dpScore2, score: score2, chainLane };
          }
          break;
        }
      }
    }

    if (bestValid) return bestValid;
    return { valid: false, rollout, dpScore: 0, score: -1e6, chainLane: -1 };
  }

  /**
   * Strict DP-verified adjacent picker. Only returns a lane proven collision-free AND survivable
   * for the full 2.84s lookahead! Never jumps into a dead-end trap.
   */
  function pickVerifiedAdjacent(st, cars, adjLanes, throttle, brake, dodgeSlot) {
    let best = null;
    for (const scale of [1.0, 0.72, 0.45]) {
      for (let i = 0; i < adjLanes.length; i++) {
        const cand = evaluateImmediateSwitch(st, cars, adjLanes[i], throttle, brake, dodgeSlot, scale);
        if (cand.valid && (!best || cand.score > best.score)) {
          best = { lane: adjLanes[i], ...cand };
        }
      }
      if (best) return best;
    }
    return null;
  }

  /**
   * Control Barrier Function (CBF) check:
   * Verifies that holding current targetLane for `waitDt` seconds is collision-free AND
   * still leaves a DP-survivable corridor (`dp[curL] > 0`) at `t = waitDt`.
   * By induction, never holding when this returns false guarantees an escape door never slams shut!
   */
  function canHoldFor(st, cars, waitDt, throttle, brake, dodgeSlot) {
    const curL = clamp(Math.round(st.targetLane), 0, LANE_COUNT - 1);
    const r = simulateRollout(st, cars, {
      startTarget: st.targetLane,
      switchTime: -1,
      switchLane: st.targetLane,
      switch2Time: -1,
      switch2Lane: st.targetLane,
      throttle,
      brake,
      dodgeSlot,
      safetyS: 1.25,
      safetyX: 0.055,
      dodgeSafetyS: 0.55,
      dodgeSafetyX: 0.035
    }, waitDt);
    if (!r.safe) return false;
    const dp = solveDPSurvival(st, cars, waitDt, r.endS, r.endSpeed, r.endOverload, throttle, brake);
    return dp[curL] > 0;
  }

  /**
   * Checks whether holding current lane briefly (`tDelay` in 0.08..0.44s) and THEN switching
   * opens a DP-verified escape lane (e.g., letting a car right beside us clear our rear bumper!).
   */
  function hasDelayedVerifiedEscape(st, cars, adjLanes, throttle, brake, dodgeSlot) {
    const delays = [0.10, 0.18, 0.28, 0.38];
    for (let di = 0; di < delays.length; di++) {
      const td = delays[di];
      const rollT = td + 0.28;
      for (let ai = 0; ai < adjLanes.length; ai++) {
        const adj = adjLanes[ai];
        const r = simulateRollout(st, cars, {
          startTarget: st.targetLane,
          switchTime: td,
          switchLane: adj,
          switch2Time: -1,
          switch2Lane: adj,
          throttle,
          brake,
          dodgeSlot,
          safetyS: 1.10,
          safetyX: 0.050,
          dodgeSafetyS: 0.52,
          dodgeSafetyX: 0.032
        }, rollT);
        if (!r.safe) continue;
        const dp = solveDPSurvival(st, cars, rollT, r.endS, r.endSpeed, r.endOverload, throttle, brake);
        if (dp[adj] > 0) return { delay: td, lane: adj, dpScore: dp[adj] };
      }
    }
    return null;
  }

  /**
   * Verifies whether holding the current lane until the exact Extreme Dodge trigger moment `tWait`
   * (plus a 2-tick lag buffer `0.034s`) leaves at least ONE DP-verified adjacent escape lane.
   */
  function canSafelyWaitForExtreme(st, cars, front, throttle) {
    const vRel = front.vRel;
    const c = front.car;
    const trigGap = Math.max(config.triggerTtc * vRel, config.triggerGap);
    const distToTrig = Math.max(0, front.gap - trigGap);
    const tWait = clamp(distToTrig / Math.max(2.5, vRel), 0.015, 2.2);

    const testTimes = [tWait, tWait + 0.034];
    const curL = clamp(Math.round(st.targetLane), 0, LANE_COUNT - 1);
    const adjLanes = [];
    if (curL > 0) adjLanes.push(curL - 1);
    if (curL < LANE_COUNT - 1) adjLanes.push(curL + 1);

    for (let ti = 0; ti < testTimes.length; ti++) {
      const tw = testTimes[ti];
      const horizon = tw + 0.28;
      let anyAdjSafe = false;

      for (let ai = 0; ai < adjLanes.length; ai++) {
        const adj = adjLanes[ai];
        const r = simulateRollout(st, cars, {
          startTarget: st.targetLane,
          switchTime: tw,
          switchLane: adj,
          switch2Time: -1,
          switch2Lane: adj,
          throttle,
          brake: false,
          dodgeSlot: c.slot,
          safetyS: 1.25,
          safetyX: 0.055,
          dodgeSafetyS: 0.55,
          dodgeSafetyX: 0.035
        }, horizon);
        if (!r.safe) continue;

        const dp = solveDPSurvival(st, cars, horizon, r.endS, r.endSpeed, r.endOverload, throttle, false);
        if (dp[adj] > 0) {
          anyAdjSafe = true;
          break;
        }
      }

      if (!anyAdjSafe) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Issue lane change + update shadow pendingDodge tracker
  // ---------------------------------------------------------------------------
  function commandLaneChange(dbg, st, cars, nextLane, reason) {
    const clamped = clamp(Math.round(nextLane), 0, LANE_COUNT - 1);
    if (clamped === st.targetLane) return false;

    const cap = findCaptureCar(st, cars);
    pending.active = false;
    pending.slot = -1;
    pending.wasExtreme = false;

    if (cap && !(cap.ttc > DODGE_MAX_TTC && cap.gap > DODGE_MAX_GAP)) {
      pending.active = true;
      pending.slot = cap.car.slot;
      pending.wasExtreme = !!(st.isAtCurrentCap && (cap.ttc <= EXTREME_TTC || cap.gap <= EXTREME_GAP));
      pending.expiresAt = simTime + 1.35;
      pending.targetLane = clamped;
    }

    dbg.setLane(clamped, false);
    lastLaneCmdAt = simTime;
    stats.decisions++;
    stats.detailText = reason;
    return true;
  }

  // ---------------------------------------------------------------------------
  // State synchronization & dodge telemetry accounting
  // ---------------------------------------------------------------------------
  function syncKinematicsAndStats(st, cars) {
    const runReset = !hasPrev ||
      st.gameMode !== prevGameMode ||
      st.distanceS < prevS - 5 ||
      Math.abs(st.distanceS - prevS) > 80 ||
      (st.extremeDodgeCount || 0) < prevExtremeCount ||
      (st.dodgeScore || 0) < prevDodgeScore;

    if (runReset) {
      hasPrev = true;
      prevS = st.distanceS;
      prevLane = st.lane;
      prevSpeed = st.speedKmh;
      prevExtremeCount = st.extremeDodgeCount || 0;
      prevDodgeScore = st.dodgeScore || 0;
      prevGameMode = st.gameMode;
      estLaneVel = 0;
      pending.active = false;
      if ((st.extremeDodgeCount || 0) === 0 && (st.dodgeScore || 0) === 0) {
        stats.dodgesDetected = 0;
        stats.extremeDodges = 0;
        stats.closeDodges = 0;
        stats.safeDodges = 0;
        stats.emergencyBrakes = 0;
        stats.earlyPrepositions = 0;
      }
      return;
    }

    const ds = st.distanceS - prevS;
    const avgMs = Math.max(0.1, (st.speedKmh + prevSpeed) * 0.5 / 3.6);
    const estTicks = ds > 1e-4 ? clamp(Math.round(ds / (avgMs * DT)), 1, 18) : 0;

    if (estTicks > 0) {
      simTime += estTicks * DT;
      if (estTicks === 1) {
        if (st.lane > 1e-4 && st.lane < LANE_COUNT - 1 - 1e-4) {
          estLaneVel = (st.lane - prevLane) / DT;
        } else {
          estLaneVel = 0;
        }
      } else {
        let l = prevLane;
        let v = estLaneVel;
        for (let k = 0; k < estTicks; k++) {
          v += DT * (SPRING_OMEGA2 * (st.targetLane - l) - SPRING_DAMP * v);
          l = clamp(l + DT * v, 0, LANE_COUNT - 1);
        }
        estLaneVel = v;
      }
      if (Math.abs(st.lane - st.targetLane) < 1e-4 && Math.abs(st.lane - prevLane) < 1e-4) {
        estLaneVel = 0;
      }
    }

    const extDelta = (st.extremeDodgeCount || 0) - prevExtremeCount;
    const dodgeScoreDelta = (st.dodgeScore || 0) - prevDodgeScore;
    if (extDelta > 0) {
      stats.extremeDodges += extDelta;
      stats.dodgesDetected += extDelta;
      pending.active = false;
    } else if (dodgeScoreDelta > 0 && st.gameMode === 'challenge') {
      stats.dodgesDetected += 1;
      if (st.lastDodgeGrade === 'close') stats.closeDodges += 1;
      else if (st.lastDodgeGrade === 'safe') stats.safeDodges += 1;
      pending.active = false;
    }

    if (pending.active) {
      if (simTime > pending.expiresAt) {
        pending.active = false;
      } else {
        let found = false;
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (c.slot !== pending.slot) continue;
          found = true;
          if (Math.abs(st.lane - c.lane) > SETTLE_HALF_X && c.relS <= SETTLE_MAX_RELS) {
            pending.active = false;
          }
          break;
        }
        if (!found) pending.active = false;
      }
    }

    prevS = st.distanceS;
    prevLane = st.lane;
    prevSpeed = st.speedKmh;
    prevExtremeCount = st.extremeDodgeCount || 0;
    prevDodgeScore = st.dodgeScore || 0;
  }

  // ---------------------------------------------------------------------------
  // Emergency brake & max-survival fallback (ONLY when no full-speed DP path exists)
  // ---------------------------------------------------------------------------
  function executeEmergencySurvival(dbg, st, cars, curL, adjLanes, dodgeSlot) {
    // First: check if braking opens a DP-verified stay or adjacent escape!
    const stayBrake = simulateRollout(st, cars, {
      startTarget: curL, switchTime: -1, switchLane: curL, switch2Time: -1, switch2Lane: curL,
      throttle: false, brake: true, dodgeSlot, safetyS: 0.90, safetyX: 0.045
    }, 0.28);
    const dpStayBrake = stayBrake.safe
      ? solveDPSurvival(st, cars, 0.28, stayBrake.endS, stayBrake.endSpeed, stayBrake.endOverload, false, true)[curL]
      : 0;

    const adjBrake = pickVerifiedAdjacent(st, cars, adjLanes, false, true, dodgeSlot);
    if (adjBrake && adjBrake.dpScore > dpStayBrake) {
      stats.emergencyBrakes++;
      setSyntheticPedals(false, true);
      commandLaneChange(dbg, st, cars, adjBrake.lane, `急刹逃生切道 -> 道${adjBrake.lane + 1}`);
      stats.statusText = '急刹避险切道';
      return;
    }
    if (dpStayBrake > 0) {
      stats.emergencyBrakes++;
      setSyntheticPedals(false, true);
      stats.statusText = '急刹避险等待通道';
      stats.detailText = `保道 ${curL + 1} 减速让隙`;
      return;
    }

    // Check delayed escape under braking!
    const delayedBrake = hasDelayedVerifiedEscape(st, cars, adjLanes, false, true, dodgeSlot);
    if (delayedBrake) {
      stats.emergencyBrakes++;
      setSyntheticPedals(false, true);
      stats.statusText = '急刹等待侧道空隙';
      stats.detailText = `预计 ${delayedBrake.delay.toFixed(2)}s 后切道${delayedBrake.lane + 1}`;
      return;
    }

    // Absolute worst-case: maximize collision-free survival time over 1.8s rollout while braking.
    let bestLane = curL;
    let bestHit = simulateRollout(st, cars, {
      startTarget: curL, switchTime: -1, switchLane: curL, switch2Time: -1, switch2Lane: curL,
      throttle: false, brake: true, safetyS: 0.35, safetyX: 0.02
    }, 1.8).hitTime;

    for (let i = 0; i < adjLanes.length; i++) {
      const l = adjLanes[i];
      const r = simulateRollout(st, cars, {
        startTarget: l, switchTime: -1, switchLane: l, switch2Time: -1, switch2Lane: l,
        throttle: false, brake: true, safetyS: 0.35, safetyX: 0.02
      }, 1.8);
      if (r.hitTime > bestHit + 0.05) {
        bestHit = r.hitTime;
        bestLane = l;
      }
    }

    stats.emergencyBrakes++;
    setSyntheticPedals(false, true);
    if (bestLane !== curL) {
      commandLaneChange(dbg, st, cars, bestLane, `极限急刹避险 -> 道${bestLane + 1}`);
    }
    stats.statusText = '极限急刹保护';
  }

  // ---------------------------------------------------------------------------
  // Main per-frame planner
  // ---------------------------------------------------------------------------
  function stepAutopilot() {
    const dbg = window.__HIGHWAY_DEBUG__;
    if (!dbg) {
      stats.statusText = '未检测到 ?debug=1 接口';
      stats.detailText = '请带 ?debug=1 打开页面';
      releaseSyntheticPedals();
      return;
    }

    const st = dbg.getState();
    const cars = prepareCars(st.trafficSnapshot || []);
    syncKinematicsAndStats(st, cars);

    if (!config.enabled) {
      stats.statusText = '已暂停 [G 开启]';
      stats.detailText = '';
      releaseSyntheticPedals();
      return;
    }

    if (config.challengeOnly && st.gameMode !== 'challenge') {
      stats.statusText = '待机 · 仅挑战模式生效';
      stats.detailText = '按 M 切换到挑战模式';
      releaseSyntheticPedals();
      return;
    }

    const driving = !st.titleOpen && !st.paused && !st.pauseMenuOpen && !st.guideOpen &&
      !st.rotateBlocked && !st.crashing && !st.challengeGameOver && !st.settlementOpen;
    if (!driving) {
      stats.statusText = st.challengeGameOver ? '挑战已结算 [R 重开]' :
        st.titleOpen ? '待机 · 等待发车' : '暂停中';
      releaseSyntheticPedals();
      return;
    }

    // 1. Optional Auto-Overload (400+ KM/H Inferno demo showcase).
    if (config.autoOverload && st.overloadReady) {
      const shouldIgnite =
        (!st.overloadActive && st.overdriveStacks >= 10 && st.isAtCurrentCap) ||
        (st.overloadActive && st.overloadTimer <= 0.35 && st.overdriveStacks >= (st.speedKmh >= 395 ? 1 : 2));
      if (shouldIgnite) {
        dbg.triggerOverload();
      }
    }

    // 2. Desired longitudinal throttle.
    let wantThrottle = false;
    if (config.autoThrottle && !humanBrake) {
      if (st.overloadActive) {
        wantThrottle = st.speedKmh < (config.autoOverload ? config.overloadCruiseKmh : 515);
      } else {
        wantThrottle = true;
      }
    }
    const effectiveThrottle = wantThrottle || humanThrottle;

    // 3. Evaluate staying on current targetLane.
    const stayRollout = simulateRollout(st, cars, {
      startTarget: st.targetLane,
      switchTime: -1,
      switchLane: st.targetLane,
      switch2Time: -1,
      switch2Lane: st.targetLane,
      throttle: effectiveThrottle,
      brake: humanBrake,
      dodgeSlot: -1,
      safetyS: 1.35,
      safetyX: 0.060
    }, 1.05);

    const curL = clamp(Math.round(st.targetLane), 0, LANE_COUNT - 1);
    const adjLanes = [];
    if (curL > 0) adjLanes.push(curL - 1);
    if (curL < LANE_COUNT - 1) adjLanes.push(curL + 1);

    // 4. Protect an already-armed Extreme Dodge until settleDodge() credits it!
    if (pending.active && pending.wasExtreme) {
      const stayShort = simulateRollout(st, cars, {
        startTarget: st.targetLane,
        switchTime: -1,
        switchLane: st.targetLane,
        switch2Time: -1,
        switch2Lane: st.targetLane,
        throttle: effectiveThrottle,
        brake: humanBrake,
        dodgeSlot: pending.slot,
        safetyS: 0.95,
        safetyX: 0.042
      }, 0.42);
      const dpPending = stayShort.safe
        ? solveDPSurvival(st, cars, 0.42, stayShort.endS, stayShort.endSpeed, stayShort.endOverload, effectiveThrottle, humanBrake)[curL]
        : 0;

      if (stayShort.safe && dpPending > 0) {
        stats.statusText = '极限避让结算中';
        stats.detailText = `锁定车道 ${curL + 1}`;
        if (wantThrottle) ensureThrottleHeld(st);
        else setSyntheticPedals(false, false);
        return;
      }
    }

    // 5. Inspect front car eligible for captureDodge().
    const front = findCaptureCar(st, cars);
    const settled = Math.abs(st.lane - st.targetLane) < 0.14;

    if (front) {
      const c = front.car;
      const trigGap = Math.max(config.triggerTtc * front.vRel, config.triggerGap);
      const distToTrig = Math.max(0, front.gap - trigGap);
      const tToTrig = distToTrig / Math.max(2.5, front.vRel);
      const accelRate = 28 * (st.accelMultiplier || 1) * (st.overloadActive ? OVERLOAD_ACCEL_MULT : 1);
      const tToCap = st.isAtCurrentCap ? 0 : Math.max(0, (st.currentMaxSpeed - 0.85 - st.speedKmh) / accelRate);
      const willBeAtCap = st.isAtCurrentCap || (effectiveThrottle && !humanBrake && tToCap <= tToTrig - 0.05);
      const outsideCapture = front.ttc > DODGE_MAX_TTC + 0.08 && front.gap > DODGE_MAX_GAP + 3.0;

      // 5A. INSIDE the exact Extreme Dodge window right now!
      const inExtremeWindow = st.isAtCurrentCap && (front.ttc <= config.triggerTtc || front.gap <= config.triggerGap);
      if (inExtremeWindow) {
        const bestCand = pickVerifiedAdjacent(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
        if (bestCand) {
          commandLaneChange(dbg, st, cars, bestCand.lane,
            `极限避让 TTC=${front.ttc.toFixed(2)}s gap=${front.gap.toFixed(1)}m -> 道${bestCand.lane + 1}`);
          stats.statusText = '触发【极限避让】!';
          if (wantThrottle) ensureThrottleHeld(st);
          else setSyntheticPedals(false, false);
          return;
        }
        // If no verified full-speed adjacent lane at this exact tick, check if a brief hold or braking saves us!
        if (stayRollout.hitTime > 0.30) {
          const delayed = hasDelayedVerifiedEscape(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
          if (delayed && delayed.delay < stayRollout.hitTime - 0.24) {
            stats.statusText = '等待侧道通行窗口';
            stats.detailText = `${delayed.delay.toFixed(2)}s 后极限切道${delayed.lane + 1}`;
            if (wantThrottle) ensureThrottleHeld(st);
            else setSyntheticPedals(false, false);
            return;
          }
        }
        executeEmergencySurvival(dbg, st, cars, curL, adjLanes, c.slot);
        return;
      }

      // 5B. APPROACHING a car while full-cap will be ready -> verify Wait-Then-Extreme-Dodge!
      if (willBeAtCap && front.ttc > config.triggerTtc && front.gap > config.triggerGap) {
        const safeToWait = stayRollout.hitTime > 0.34 && canSafelyWaitForExtreme(st, cars, front, effectiveThrottle);
        if (safeToWait) {
          stats.statusText = `蓄力极限避让 (${front.ttc.toFixed(2)}s)`;
          stats.detailText = `锁定前车 gap=${front.gap.toFixed(1)}m`;
          if (wantThrottle) ensureThrottleHeld(st);
          else setSyntheticPedals(false, false);
          return;
        }

        // Waiting for Extreme Dodge would box us into a multi-car wall!
        // Best case: pre-position NOW while STILL outside captureDodge's window (zero non-extreme penalty!).
        if (outsideCapture && simTime - lastLaneCmdAt > 0.24) {
          const bestPre = pickVerifiedAdjacent(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
          if (bestPre) {
            stats.earlyPrepositions++;
            commandLaneChange(dbg, st, cars, bestPre.lane, `无痕预切绕开封堵 -> 道${bestPre.lane + 1}`);
            stats.statusText = '提前预判换道';
            if (wantThrottle) ensureThrottleHeld(st);
            else setSyntheticPedals(false, false);
            return;
          }
        }

        // Control Barrier Function (CBF) gate inside capture zone:
        // Only hold if holding 0.16s longer STILL preserves a DP-survivable escape corridor!
        // The exact tick the escape door is about to close, walk through it while it is STILL open.
        const intruderSoon = !stayRollout.safe && stayRollout.hitSlot !== c.slot && stayRollout.hitTime < 0.65;
        const doorClosing = !canHoldFor(st, cars, 0.18, effectiveThrottle, humanBrake, c.slot);
        const mustAbortNow = intruderSoon || stayRollout.hitTime < 0.44 || doorClosing;
        if (mustAbortNow) {
          const bestPre = pickVerifiedAdjacent(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
          if (bestPre) {
            stats.earlyPrepositions++;
            commandLaneChange(dbg, st, cars, bestPre.lane,
              doorClosing ? `趁侧窗未关切道 -> 道${bestPre.lane + 1}` : `避让前车封堵 -> 道${bestPre.lane + 1}`);
            stats.statusText = '安全避让切道';
            if (wantThrottle) ensureThrottleHeld(st);
            else setSyntheticPedals(false, false);
            return;
          }
          const delayed = hasDelayedVerifiedEscape(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
          if (delayed && stayRollout.hitTime > delayed.delay + 0.24) {
            stats.statusText = '暂保车道待隙';
            stats.detailText = `等待侧车让位 (${delayed.delay.toFixed(2)}s)`;
            if (wantThrottle) ensureThrottleHeld(st);
            else setSyntheticPedals(false, false);
            return;
          }
          if (stayRollout.hitTime < 0.75 || doorClosing) {
            executeEmergencySurvival(dbg, st, cars, curL, adjLanes, c.slot);
            return;
          }
        }

        // Still safely inside CBF invariant: hold steady so side car clears or Extreme Dodge window opens!
        stats.statusText = `观察侧道窗口 (${front.ttc.toFixed(2)}s)`;
        stats.detailText = '保持车速等待极限时机';
        if (wantThrottle) ensureThrottleHeld(st);
        else setSyntheticPedals(false, false);
        return;
      }

      // 5C. Ramp-up phase (!willBeAtCap, e.g. 90 -> 220 km/h initial climb):
      if (!willBeAtCap) {
        const doorClosing = !canHoldFor(st, cars, 0.18, effectiveThrottle, humanBrake, c.slot);
        const mustEvade = (!stayRollout.safe && stayRollout.hitTime < 0.72) || doorClosing;
        if ((outsideCapture && simTime - lastLaneCmdAt > 0.24) || mustEvade) {
          const bestRamp = pickVerifiedAdjacent(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
          if (bestRamp) {
            if (outsideCapture) stats.earlyPrepositions++;
            commandLaneChange(dbg, st, cars, bestRamp.lane,
              outsideCapture ? `提速期无痕预切 -> 道${bestRamp.lane + 1}` : `提速期安全避让 -> 道${bestRamp.lane + 1}`);
            stats.statusText = '提速至满速中...';
            if (wantThrottle) ensureThrottleHeld(st);
            else setSyntheticPedals(false, false);
            return;
          }
          if (mustEvade) {
            const delayed = hasDelayedVerifiedEscape(st, cars, adjLanes, effectiveThrottle, humanBrake, c.slot);
            if (!delayed || stayRollout.hitTime <= delayed.delay + 0.24) {
              executeEmergencySurvival(dbg, st, cars, curL, adjLanes, c.slot);
              return;
            }
          }
        }
      }
    }

    // 6. General collision / side-intruder / CBF door-closing / strategic corridor guard.
    const stayCheckT = 0.42;
    const stayHalf = simulateRollout(st, cars, {
      startTarget: st.targetLane, switchTime: -1, switchLane: st.targetLane,
      switch2Time: -1, switch2Lane: st.targetLane, throttle: effectiveThrottle, brake: humanBrake
    }, stayCheckT);
    const dpStay = stayHalf.safe
      ? solveDPSurvival(st, cars, stayCheckT, stayHalf.endS, stayHalf.endSpeed, stayHalf.endOverload, effectiveThrottle, humanBrake)[curL]
      : 0;

    const noCaptureRisk = !front || (front.ttc > DODGE_MAX_TTC + 0.10 && front.gap > DODGE_MAX_GAP + 4);
    const cbfClosing = !canHoldFor(st, cars, 0.18, effectiveThrottle, humanBrake, -1);
    const imminentDanger = (!stayRollout.safe && stayRollout.hitTime < 0.70) || cbfClosing;
    const strategicDeadEnd = dpStay <= 0 && noCaptureRisk;

    if (imminentDanger || strategicDeadEnd) {
      const bestEsc = pickVerifiedAdjacent(st, cars, adjLanes, effectiveThrottle, humanBrake, -1);
      if (bestEsc && (imminentDanger || bestEsc.dpScore > dpStay)) {
        commandLaneChange(dbg, st, cars, bestEsc.lane,
          imminentDanger ? `紧急避让切入 -> 道${bestEsc.lane + 1}` : `提前绕开前方车墙 -> 道${bestEsc.lane + 1}`);
        stats.statusText = imminentDanger ? '紧急避让切道' : '战略绕行';
        if (wantThrottle) ensureThrottleHeld(st);
        else setSyntheticPedals(false, false);
        return;
      }

      if (imminentDanger) {
        const delayed = hasDelayedVerifiedEscape(st, cars, adjLanes, effectiveThrottle, humanBrake, -1);
        if (delayed && stayRollout.hitTime > delayed.delay + 0.24) {
          stats.statusText = '保道等侧车通过';
          stats.detailText = `${delayed.delay.toFixed(2)}s 后切道${delayed.lane + 1}`;
          if (wantThrottle) ensureThrottleHeld(st);
          else setSyntheticPedals(false, false);
          return;
        }
        executeEmergencySurvival(dbg, st, cars, curL, adjLanes, -1);
        return;
      }
    }

    // 7. Clear road: maintain throttle & center/hunt cleanly (ONLY with zero captureDodge risk!).
    if (wantThrottle) ensureThrottleHeld(st);
    else setSyntheticPedals(false, false);

    if (settled && noCaptureRisk && simTime - lastLaneCmdAt > 0.45 && simTime - lastHuntAt > 0.55) {
      if (config.activeHunt && st.isAtCurrentCap && (!front || front.ttc > 2.1)) {
        let bestHunt = null;
        for (let i = 0; i < adjLanes.length; i++) {
          const adj = adjLanes[i];
          const target = findNextCarInLane(st, cars, adj, 44);
          if (!target || target.ttc < 1.15 || target.ttc > 2.55) continue;
          const cand = evaluateImmediateSwitch(st, cars, adj, effectiveThrottle, humanBrake, -1, 1.0);
          if (!cand.valid || cand.dpScore < 0.85) continue;
          const pref = (adj === 1 || adj === 2 ? 12 : 0) - Math.abs(target.ttc - 1.55) * 8;
          if (!bestHunt || pref > bestHunt.pref) bestHunt = { lane: adj, pref, ttc: target.ttc };
        }
        if (bestHunt) {
          lastHuntAt = simTime;
          commandLaneChange(dbg, st, cars, bestHunt.lane, `主动对位极限避让 -> 道${bestHunt.lane + 1}`);
          stats.statusText = '主动寻车对位';
          return;
        }
      }

      if (curL === 0 || curL === LANE_COUNT - 1) {
        const mid = curL === 0 ? 1 : 2;
        const midNext = findNextCarInLane(st, cars, mid, -8);
        const midSafeNow = !midNext || (midNext.gap > 42 && midNext.ttc > 1.05);
        if (midSafeNow) {
          const cand = evaluateImmediateSwitch(st, cars, mid, effectiveThrottle, humanBrake, -1, 1.0);
          if (cand.valid && cand.dpScore >= dpStay - 0.02) {
            lastHuntAt = simTime;
            commandLaneChange(dbg, st, cars, mid, `回归中道增强容错 -> 道${mid + 1}`);
            stats.statusText = '中道巡航布位';
            return;
          }
        }
      }
    }

    stats.statusText = st.overloadExtreme ? '400+ 极限超载巡航' :
      st.isAtCurrentCap ? `满速巡航 (${Math.round(st.speedKmh)} KM/H)` : '全力加速中';
    stats.detailText = front ? `前方目标 ${front.ttc.toFixed(2)}s` : '前方畅通';
  }

  // ---------------------------------------------------------------------------
  // Minimal comic-styled floating overlay (toggleable with H)
  // ---------------------------------------------------------------------------
  let uiRoot = null;
  let uiRefs = null;
  let lastUiUpdate = 0;

  function mountUI() {
    if (uiRoot) return;
    const style = document.createElement('style');
    style.id = 'pelican-ap-style';
    style.textContent = `
      #pelican-ap-hud {
        position: fixed;
        right: 16px;
        bottom: 52px;
        z-index: 99999;
        width: 264px;
        padding: 10px 12px;
        border: 2.5px solid #141418;
        border-radius: 12px;
        background: rgba(255, 249, 237, 0.94);
        color: #141418;
        font: 700 12px/1.35 "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        box-shadow: 4px 4px 0 #141418;
        backdrop-filter: blur(6px);
        user-select: none;
        transition: opacity .16s ease, transform .16s ease;
      }
      #pelican-ap-hud[data-hidden="true"] {
        opacity: 0;
        pointer-events: none;
        transform: translateY(8px);
      }
      #pelican-ap-hud .ap-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 6px;
        padding-bottom: 5px;
        border-bottom: 2px dashed rgba(20,20,24,0.2);
      }
      #pelican-ap-hud .ap-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        font-weight: 900;
        letter-spacing: .02em;
      }
      #pelican-ap-hud .ap-dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        border: 1.8px solid #141418;
        background: #00e5a0;
      }
      #pelican-ap-hud[data-on="false"] .ap-dot { background: #bbb; }
      #pelican-ap-hud[data-warn="true"] .ap-dot { background: #ff641a; }
      #pelican-ap-hud .ap-rate {
        padding: 1px 6px;
        border: 1.8px solid #141418;
        border-radius: 999px;
        background: #ffd426;
        font-size: 11px;
        font-weight: 900;
      }
      #pelican-ap-hud .ap-status {
        font-size: 12px;
        font-weight: 800;
        color: #ff641a;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #pelican-ap-hud .ap-detail {
        margin-top: 2px;
        font-size: 11px;
        font-weight: 600;
        color: rgba(20,20,24,0.72);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #pelican-ap-hud .ap-btns {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        margin-top: 8px;
      }
      #pelican-ap-hud button {
        appearance: none;
        cursor: pointer;
        padding: 5px 6px;
        border: 2px solid #141418;
        border-radius: 8px;
        background: #fff;
        color: #141418;
        font: 800 11px/1.1 inherit;
        box-shadow: 2px 2px 0 #141418;
        transition: transform .08s ease;
      }
      #pelican-ap-hud button:active { transform: translate(1px, 1px); box-shadow: 1px 1px 0 #141418; }
      #pelican-ap-hud button[aria-pressed="true"] { background: #00e5a0; }
      #pelican-ap-hud button.ap-ol[aria-pressed="true"] { background: #ff641a; color: #fff; }
      #pelican-ap-hud .ap-foot {
        margin-top: 6px;
        font-size: 10px;
        font-weight: 700;
        color: rgba(20,20,24,0.58);
        display: flex;
        justify-content: space-between;
      }
    `;
    document.head.appendChild(style);

    uiRoot = document.createElement('div');
    uiRoot.id = 'pelican-ap-hud';
    uiRoot.setAttribute('role', 'region');
    uiRoot.setAttribute('aria-label', '官方演示外挂面板');
    uiRoot.innerHTML = `
      <div class="ap-head">
        <span class="ap-badge"><i class="ap-dot"></i>官方外挂 · 极限避让</span>
        <span class="ap-rate" id="apRate">极限 --</span>
      </div>
      <div class="ap-status" id="apStatus">初始化中...</div>
      <div class="ap-detail" id="apDetail"></div>
      <div class="ap-btns">
        <button type="button" id="apToggle" aria-pressed="true">外挂: 开 [G]</button>
        <button type="button" id="apOverload" class="ap-ol" aria-pressed="false">超载400: 关 [O]</button>
      </div>
      <div class="ap-foot">
        <span id="apCounts">极限 0 / 总 0</span>
        <span>[H] 隐藏面板</span>
      </div>
    `;
    document.body.appendChild(uiRoot);

    uiRefs = {
      style,
      rate: uiRoot.querySelector('#apRate'),
      status: uiRoot.querySelector('#apStatus'),
      detail: uiRoot.querySelector('#apDetail'),
      toggle: uiRoot.querySelector('#apToggle'),
      overload: uiRoot.querySelector('#apOverload'),
      counts: uiRoot.querySelector('#apCounts')
    };

    uiRefs.toggle.addEventListener('click', () => {
      config.enabled = !config.enabled;
      if (!config.enabled) releaseSyntheticPedals();
      renderUI(true);
    }, { signal: abort.signal });

    uiRefs.overload.addEventListener('click', () => {
      config.autoOverload = !config.autoOverload;
      renderUI(true);
    }, { signal: abort.signal });

    renderUI(true);
  }

  function renderUI(force = false) {
    if (!uiRoot || !uiRefs) return;
    const now = performance.now();
    if (!force && now - lastUiUpdate < 110) return;
    lastUiUpdate = now;

    uiRoot.dataset.hidden = String(!config.showHud);
    uiRoot.dataset.on = String(config.enabled);
    uiRoot.dataset.warn = String(!window.__HIGHWAY_DEBUG__);

    const total = stats.dodgesDetected;
    const pct = total > 0 ? Math.round((stats.extremeDodges / total) * 100) : 100;
    uiRefs.rate.textContent = total > 0 ? `极限 ${pct}%` : '极限 --';
    uiRefs.status.textContent = stats.statusText;
    uiRefs.detail.textContent = stats.detailText || (window.__HIGHWAY_DEBUG__ ? '挑战模式全自动零撞车托管' : '点击地址栏加 ?debug=1');
    uiRefs.toggle.setAttribute('aria-pressed', String(config.enabled));
    uiRefs.toggle.textContent = config.enabled ? '外挂: 开 [G]' : '外挂: 关 [G]';
    uiRefs.overload.setAttribute('aria-pressed', String(config.autoOverload));
    uiRefs.overload.textContent = config.autoOverload ? '超载400: 开 [O]' : '超载400: 关 [O]';
    uiRefs.counts.textContent = `极限 ${stats.extremeDodges} / 总 ${total}`;
  }

  // ---------------------------------------------------------------------------
  // Keyboard listeners
  // ---------------------------------------------------------------------------
  window.addEventListener('keydown', e => {
    if (e.isTrusted) {
      if (e.code === 'KeyS' || e.code === 'ArrowDown') humanBrake = true;
      if (e.code === 'KeyW' || e.code === 'ArrowUp') humanThrottle = true;
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.code === 'KeyG') {
          config.enabled = !config.enabled;
          if (!config.enabled) releaseSyntheticPedals();
          renderUI(true);
        } else if (e.code === 'KeyO') {
          config.autoOverload = !config.autoOverload;
          renderUI(true);
        } else if (e.code === 'KeyH') {
          config.showHud = !config.showHud;
          renderUI(true);
        }
      }
    }
  }, { capture: true, signal: abort.signal });

  window.addEventListener('keyup', e => {
    if (e.isTrusted) {
      if (e.code === 'KeyS' || e.code === 'ArrowDown') humanBrake = false;
      if (e.code === 'KeyW' || e.code === 'ArrowUp') humanThrottle = false;
    }
  }, { capture: true, signal: abort.signal });

  window.addEventListener('blur', () => {
    humanBrake = false;
    humanThrottle = false;
    releaseSyntheticPedals();
  }, { signal: abort.signal });

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------
  function loop() {
    if (destroyed) return;
    try {
      stepAutopilot();
      renderUI(false);
    } catch (err) {
      stats.statusText = '规划器异常';
      stats.detailText = String(err && err.message || err);
    }
    rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (document.body) mountUI();
    else window.addEventListener('DOMContentLoaded', mountUI, { once: true, signal: abort.signal });

    if (!new URLSearchParams(location.search).has('debug')) {
      console.warn('[Pelican Autopilot] 提示：当前页面未携带 ?debug=1，window.__HIGHWAY_DEBUG__ 不可用。请在地址后加上 ?debug=1 后重试。');
    }

    rafId = requestAnimationFrame(loop);
    backupTimerId = setInterval(() => {
      if (!destroyed && window.__HIGHWAY_DEBUG__) {
        try { stepAutopilot(); } catch {}
      }
    }, 16);
  }

  function destroy() {
    destroyed = true;
    cancelAnimationFrame(rafId);
    clearInterval(backupTimerId);
    releaseSyntheticPedals();
    abort.abort();
    if (uiRoot) { uiRoot.remove(); uiRoot = null; }
    if (uiRefs?.style) { uiRefs.style.remove(); uiRefs = null; }
    delete window.__PELICAN_AUTOPILOT__;
  }

  window.__PELICAN_AUTOPILOT__ = {
    config,
    stats,
    stepOnce: stepAutopilot,
    setEnabled(v) {
      config.enabled = !!v;
      if (!config.enabled) releaseSyntheticPedals();
      renderUI(true);
    },
    setAutoOverload(v) { config.autoOverload = !!v; renderUI(true); },
    setShowHud(v) { config.showHud = !!v; renderUI(true); },
    getStats() {
      const total = stats.dodgesDetected;
      return {
        ...stats,
        extremeRate: total > 0 ? stats.extremeDodges / total : 1
      };
    },
    destroy
  };

  start();
})();
