import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AUTOPILOT_PATH = path.join(__dirname, 'autopilot.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

function getFreePort(preferred) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => {
      const s2 = net.createServer();
      s2.unref();
      s2.on('error', reject);
      s2.listen(0, '127.0.0.1', () => { const { port } = s2.address(); s2.close(() => resolve(port)); });
    });
    srv.listen(preferred, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

function killTree(pid) {
  if (!pid) return;
  try { execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' }); } catch {}
}

async function waitUrl(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return r; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function connectCDP(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });
  return {
    ws,
    send: (method, params = {}) => new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    }),
    on: (method, fn) => {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(fn);
    }
  };
}

async function evalJS(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`JS error: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception?.description || '')}`);
  }
  return res.result?.value;
}

const autopilotSrc = fs.readFileSync(AUTOPILOT_PATH, 'utf8');
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelican-ap-verify-'));
let server = null;
let browser = null;

try {
  const port = await getFreePort(4199);
  const cdpPort = await getFreePort(9299);
  const usePreview = fs.existsSync(path.join(ROOT, 'dist', 'index.html'));
  const viteCmd = usePreview
    ? ['/c', 'npx', 'vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1']
    : ['/c', 'npx', 'vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'];

  console.log(`[Verify] Starting ${usePreview ? 'vite preview' : 'vite dev'} on port ${port}...`);
  server = spawn('cmd.exe', viteCmd, { cwd: ROOT, stdio: 'ignore' });
  await waitUrl(`http://127.0.0.1:${port}/`);

  browser = spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--window-size=1280,720',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  ], { stdio: 'ignore' });

  const targets = await (await waitUrl(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const cdp = await connectCDP(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  const errors = [];
  cdp.on('Runtime.consoleAPICalled', p => {
    if (p.type === 'error') errors.push((p.args || []).map(a => a.value ?? a.description ?? '').join(' '));
  });
  cdp.on('Runtime.exceptionThrown', p => errors.push(p.exceptionDetails?.text || 'exception'));

  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: autopilotSrc });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/?debug=1` });

  await evalJS(cdp, `new Promise(res => {
    const t = setInterval(() => {
      if (window.__HIGHWAY_DEBUG__ && window.__PELICAN_AUTOPILOT__) { clearInterval(t); res(true); }
    }, 40);
  })`);

  // Helper to run deterministic accelerated simulation in Challenge mode.
  async function runStressTest({ name, simSeconds, ticksPerStep = 1, autoOverload = false, startLane = 1, teleportS = 0, weather = 'sunny' }) {
    console.log(`\n[Test] ${name} (${simSeconds}s sim, ${ticksPerStep} tick/decision, overload=${autoOverload})...`);
    await evalJS(cdp, `(() => {
      const dbg = window.__HIGHWAY_DEBUG__;
      const ap = window.__PELICAN_AUTOPILOT__;
      dbg.setTitleOpen(false);
      dbg.setMode('challenge');
      dbg.resetRun();
      if (${teleportS} > 0) dbg.teleport(${teleportS});
      dbg.setWeather(${JSON.stringify(weather)}, true);
      dbg.setLane(${startLane}, true);
      ap.setAutoOverload(${autoOverload});
      ap.setEnabled(true);
    })()`);

    const totalSteps = Math.round((simSeconds * 60) / ticksPerStep);
    const batchSize = 240; // ~4 sim seconds per batch to keep CDP responsive
    const nonExtremeLogs = [];
    let crashedAt = null;

    for (let done = 0; done < totalSteps; done += batchSize) {
      const n = Math.min(batchSize, totalSteps - done);
      const batchRes = await evalJS(cdp, `(() => {
        const dbg = window.__HIGHWAY_DEBUG__;
        const ap = window.__PELICAN_AUTOPILOT__;
        const logs = [];
        let prevDodgeScore = dbg.getState().dodgeScore;
        let prevExt = dbg.getState().extremeDodgeCount;
        for (let i = 0; i < ${n}; i++) {
          ap.stepOnce();
          dbg.step(1/60, ${ticksPerStep});
          const st = dbg.getState();
          if (st.dodgeScore > prevDodgeScore && st.extremeDodgeCount === prevExt) {
            logs.push({
              s: Math.round(st.runDistanceS),
              spd: Math.round(st.speedKmh),
              cap: st.currentMaxSpeed,
              grade: st.lastDodgeGrade,
              detail: ap.stats.detailText
            });
          }
          prevDodgeScore = st.dodgeScore;
          prevExt = st.extremeDodgeCount;
          if (st.collisionCount > 0 || st.challengeGameOver) {
            return {
              crashed: true,
              s: Math.round(st.runDistanceS),
              spd: Math.round(st.speedKmh),
              lane: st.lane,
              targetLane: st.targetLane,
              detail: ap.stats.detailText,
              traffic: st.trafficSnapshot.filter(c => Math.abs(c.relS) < 35),
              logs
            };
          }
        }
        return { crashed: false, logs };
      })()`);

      nonExtremeLogs.push(...batchRes.logs);
      if (batchRes.crashed) {
        crashedAt = batchRes;
        break;
      }
    }

    const summary = await evalJS(cdp, `(() => {
      const st = window.__HIGHWAY_DEBUG__.getState();
      const ap = window.__PELICAN_AUTOPILOT__.getStats();
      return {
        crashes: st.collisionCount,
        gameOver: st.challengeGameOver,
        distanceKm: +(st.runDistanceS / 1000).toFixed(2),
        peakSpeed: Math.round(st.peakSpeed),
        peakOverdrive: st.peakOverdrive,
        finalSpeed: Math.round(st.speedKmh),
        score: st.score,
        extremeDodgeCount: st.extremeDodgeCount,
        nearMissCount: st.nearMissCount,
        bestCombo: st.bestCombo,
        apDodges: ap.dodgesDetected,
        apExtreme: ap.extremeDodges,
        apClose: ap.closeDodges,
        apSafe: ap.safeDodges,
        apExtremeRatePct: +(ap.extremeRate * 100).toFixed(1),
        emergencyBrakes: ap.emergencyBrakes,
        earlyPrepositions: ap.earlyPrepositions,
        webglErrors: st.webglErrors,
        consoleErrors: st.consoleErrors
      };
    })()`);

    console.log('  Result:', JSON.stringify(summary));
    if (nonExtremeLogs.length) {
      console.log('  Non-extreme dodges:', JSON.stringify(nonExtremeLogs.slice(0, 8)));
    }
    if (crashedAt) {
      console.log('  CRASH DETAILS:', JSON.stringify(crashedAt));
    }
    return { summary, crashedAt, nonExtremeLogs };
  }

  // 1. Casual mode isolation test
  console.log('[Test 0] Casual mode non-interference & hotkey test...');
  const casualCheck = await evalJS(cdp, `(async () => {
    const dbg = window.__HIGHWAY_DEBUG__;
    const ap = window.__PELICAN_AUTOPILOT__;
    dbg.setTitleOpen(false);
    dbg.setMode('casual');
    dbg.resetRun();
    dbg.setLane(1, true);
    const laneBefore = dbg.getState().targetLane;
    const speedBefore = dbg.getState().speedKmh;
    for (let i = 0; i < 90; i++) { ap.stepOnce(); dbg.step(1/60, 1); }
    const st = dbg.getState();
    return {
      mode: st.gameMode,
      statusText: ap.stats.statusText,
      laneUnchanged: st.targetLane === laneBefore,
      speedUnchanged: Math.abs(st.speedKmh - speedBefore) < 0.2
    };
  })()`);
  console.log('  Casual check:', JSON.stringify(casualCheck));

  // 2. Standard 350 km/h Challenge endurance (180s sim @ 60Hz)
  const r1 = await runStressTest({ name: 'Challenge 350 km/h Endurance (60Hz)', simSeconds: 180, ticksPerStep: 1, autoOverload: false, startLane: 1 });

  // 3. 30fps lag jitter simulation (90s sim @ 2 ticks/decision)
  const r2 = await runStressTest({ name: 'Challenge 350 km/h Lag Resilience (30fps / 2 ticks)', simSeconds: 90, ticksPerStep: 2, autoOverload: false, startLane: 0, teleportS: 800, weather: 'thunder' });

  // 4. 400+ KM/H Inferno Auto-Overload endurance (120s sim @ 60Hz)
  const r3 = await runStressTest({ name: 'Challenge 400+ KM/H Inferno Auto-Overload (60Hz)', simSeconds: 120, ticksPerStep: 1, autoOverload: true, startLane: 2, teleportS: 1600, weather: 'night' });

  // 5. Real-time rAF live browser run (22s real wall-clock)
  console.log('\n[Test 4] Real-time rAF live run (22s wall-clock in Challenge Mode)...');
  await evalJS(cdp, `(() => {
    const dbg = window.__HIGHWAY_DEBUG__;
    const ap = window.__PELICAN_AUTOPILOT__;
    dbg.setTitleOpen(false);
    dbg.setMode('challenge');
    dbg.resetRun();
    ap.setAutoOverload(false);
    ap.setEnabled(true);
  })()`);
  await new Promise(r => setTimeout(r, 22000));
  const liveSummary = await evalJS(cdp, `(() => {
    const st = window.__HIGHWAY_DEBUG__.getState();
    const ap = window.__PELICAN_AUTOPILOT__.getStats();
    return {
      fps: Math.round(st.fps),
      crashes: st.collisionCount,
      gameOver: st.challengeGameOver,
      distanceKm: +(st.runDistanceS / 1000).toFixed(2),
      peakSpeed: Math.round(st.peakSpeed),
      peakOverdrive: st.peakOverdrive,
      score: st.score,
      extremeDodgeCount: st.extremeDodgeCount,
      apDodges: ap.dodgesDetected,
      apExtreme: ap.extremeDodges,
      apExtremeRatePct: +(ap.extremeRate * 100).toFixed(1),
      emergencyBrakes: ap.emergencyBrakes,
      webglErrors: st.webglErrors,
      consoleErrors: st.consoleErrors
    };
  })()`);
  console.log('  Live rAF Result:', JSON.stringify(liveSummary));
  console.log('  Page/Console errors:', errors.length, errors.slice(0, 5));

  const allZeroCrash =
    r1.summary.crashes === 0 &&
    r2.summary.crashes === 0 &&
    r3.summary.crashes === 0 &&
    liveSummary.crashes === 0;
  console.log('\n=== OVERALL ZERO-CRASH:', allZeroCrash ? 'PASS' : 'FAIL', '===');
  if (!allZeroCrash || errors.length > 0) process.exitCode = 1;
} finally {
  killTree(browser?.pid);
  killTree(server?.pid);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
