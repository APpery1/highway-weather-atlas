import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AUTOPILOT_PATH = path.join(__dirname, 'autopilot.js');

function parseArgs(argv) {
  const opts = {
    url: '',
    browser: '',
    preview: false,
    autoStart: false,
    overload: false,
    stealth: false,
    noHunt: false,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (a === '--browser' && argv[i + 1]) opts.browser = argv[++i];
    else if (a === '--preview') opts.preview = true;
    else if (a === '--auto-start') opts.autoStart = true;
    else if (a === '--overload') opts.overload = true;
    else if (a === '--stealth') opts.stealth = true;
    else if (a === '--no-hunt') opts.noHunt = true;
    else if (a === '-h' || a === '--help') opts.help = true;
  }
  return opts;
}

function findBrowser(explicitPath) {
  if (explicitPath) {
    if (fs.existsSync(explicitPath)) return explicitPath;
    throw new Error(`指定的浏览器路径不存在: ${explicitPath}`);
  }
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(localAppData, 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(localAppData, 'Microsoft\\Edge\\Application\\msedge.exe')
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error('未找到 Edge 或 Chrome，请通过 --browser "<路径>" 指定浏览器可执行文件。');
}

function getFreePort(preferred) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => {
      const srv2 = net.createServer();
      srv2.unref();
      srv2.on('error', reject);
      srv2.listen(0, '127.0.0.1', () => {
        const { port } = srv2.address();
        srv2.close(() => resolve(port));
      });
    });
    srv.listen(preferred, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {}
}

async function waitUrl(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`等待服务就绪超时: ${url}`);
}

function ensureDebugParam(rawUrl) {
  const u = new URL(rawUrl);
  u.searchParams.set('debug', '1');
  return u.toString();
}

async function connectCDP(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    }
  });
  return {
    ws,
    send(method, params = {}) {
      return new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`
高架环游 3D · 官方演示外挂一键启动器（零侵入，不改动任何原项目文件）

用法:
  node autopilot/launch-demo.mjs [选项]

选项:
  --auto-start       自动跳过开始界面，直接进入挑战模式开跑
  --overload         默认开启「自动超载 400+ KM/H 极限燃爆」演示
  --stealth          默认隐藏右上/右下外挂浮窗（纯净演示录屏，按 H 随时切回）
  --no-hunt          关闭空闲车道主动寻车，仅对当前车道前车做极限避让
  --preview          使用 vite preview (dist/) 而非 vite dev
  --url <地址>       附着到已启动的页面地址（例如 http://localhost:5173）
  --browser <路径>   手动指定 Edge/Chrome 可执行文件路径

页面内快捷键（不与游戏冲突）:
  G   开关外挂
  O   开关「自动超载 400+」
  H   隐藏 / 显示外挂浮窗
`);
    return;
  }

  const browserBin = findBrowser(opts.browser);
  const autopilotSrc = fs.readFileSync(AUTOPILOT_PATH, 'utf8');
  let server = null;
  let browser = null;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pelican-demo-profile-'));

  const cleanup = () => {
    killTree(browser?.pid);
    killTree(server?.pid);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  };
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });

  let targetUrl = opts.url;
  if (!targetUrl) {
    const port = await getFreePort(5188);
    const viteArgs = opts.preview
      ? ['/c', 'npx', 'vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1']
      : ['/c', 'npx', 'vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'];
    console.log(`[Demo] 正在启动本地服务 (${opts.preview ? 'vite preview' : 'vite dev'}) -> http://127.0.0.1:${port}/`);
    server = spawn('cmd.exe', viteArgs, { cwd: ROOT, stdio: 'ignore' });
    await waitUrl(`http://127.0.0.1:${port}/`);
    targetUrl = `http://127.0.0.1:${port}/?debug=1`;
  } else {
    targetUrl = ensureDebugParam(targetUrl);
  }

  const cdpPort = await getFreePort(9322);
  console.log(`[Demo] 正在启动演示浏览器: ${path.basename(browserBin)}`);
  browser = spawn(browserBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--window-size=1440,860',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  ], { stdio: 'ignore' });

  const targets = await (await waitUrl(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const pageTarget = targets.find(t => t.type === 'page') || targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) throw new Error('未能连接到浏览器页面调试通道');

  const cdp = await connectCDP(pageTarget.webSocketDebuggerUrl);
  await cdp.send('Page.enable');

  const bootCfg = {
    enabled: true,
    challengeOnly: true,
    autoThrottle: true,
    autoOverload: opts.overload,
    activeHunt: !opts.noHunt,
    showHud: !opts.stealth
  };

  const autoStartSnippet = opts.autoStart ? `
    (() => {
      const waitBoot = setInterval(() => {
        const dbg = window.__HIGHWAY_DEBUG__;
        if (!dbg) return;
        clearInterval(waitBoot);
        dbg.setMode('challenge');
        dbg.startGame(false);
      }, 60);
    })();
  ` : '';

  const injectedSource = `
    window.__PELICAN_AUTOPILOT_BOOT__ = ${JSON.stringify(bootCfg)};
    ${autopilotSrc}
    ${autoStartSnippet}
  `;

  // Inject into every document load so refreshing (F5) keeps the autopilot loaded automatically.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: injectedSource });
  await cdp.send('Page.navigate', { url: targetUrl });

  console.log(`[Demo] 已就绪！访问地址: ${targetUrl}`);
  console.log('[Demo] 快捷键: [G] 开关外挂 | [O] 自动超载400+ | [H] 隐藏/显示浮窗 | [M] 切换挑战模式');
  console.log('[Demo] 关闭浏览器窗口或按 Ctrl+C 自动退出并清理进程。');

  await new Promise(resolve => browser.once('exit', resolve));
  cleanup();
}

main().catch(err => {
  console.error('[Demo] 启动失败:', err.message);
  process.exit(1);
});
