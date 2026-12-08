const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

let backend = null;
let quitting = false;
let backendStdout = '';

function sanitizeEnvForElectron(baseEnv) {
  const env = { ...baseEnv };
  // AppImage/desktop launchers can leak this and break spawning the system Electron binary.
  for (const k of Object.keys(env)) {
    if (k === 'ELECTRON_RUN_AS_NODE' || k.startsWith('APPIMAGE') || k === 'APPDIR' || k === 'ARGV0' || k === 'OWD') {
      delete env[k];
    }
  }
  return env;
}

function pickBackend() {
  const names = process.platform === 'win32' ? ['bl_mod_ide.exe'] : ['bl_mod_ide'];
  const candidates = [];

  // Packaged app: backend bundled via extraResources/bin
  if (process.resourcesPath) {
    for (const name of names) {
      candidates.push(path.join(process.resourcesPath, 'bin', name));
      candidates.push(path.join(process.resourcesPath, name));
    }
  }

  // Dev mode: repo root
  const root = path.resolve(__dirname, '..', '..');
  for (const name of names) candidates.push(path.join(root, name));

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function waitForServer(url, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) return resolve();
        if (Date.now() - started > timeoutMs) return reject(new Error('timeout waiting for server: ' + url));
        setTimeout(tick, 300);
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) return reject(new Error('timeout waiting for server: ' + url));
        setTimeout(tick, 300);
      });
      req.setTimeout(1000, () => { req.destroy(); });
    };
    tick();
  });
}

function parseUrlFromOutput(text) {
  const m = text.match(/https?:\/\/[^\s]+/);
  if (!m) return null;
  let url = m[0].trim();
  if (!url.endsWith('/')) url += '/';
  return url;
}

function startBackend() {
  const root = path.resolve(__dirname, '..', '..');
  const exe = pickBackend();
  const port = process.env.BL_PORT || '8765';
  const host = process.env.BL_HOST || '127.0.0.1';
  const args = ['--server', '--host', host, '--port', port];

  const cwd = fs.existsSync(exe) ? path.dirname(exe) : root;
  backend = spawn(exe, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: sanitizeEnvForElectron(process.env),
  });

  backend.stdout.on('data', (d) => {
    const s = String(d);
    backendStdout += s;
    process.stdout.write(s);
  });
  backend.stderr.on('data', (d) => process.stderr.write(String(d)));
  backend.on('exit', (code, sig) => {
    if (!quitting) {
      console.error(`[backend] exited code=${code} sig=${sig}`);
    }
  });

  const fallbackUrl = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/`;
  return { host, port, fallbackUrl };
}

function stopBackend() {
  if (!backend || backend.killed) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(backend.pid), '/t', '/f'], { windowsHide: true });
    } else {
      backend.kill('SIGTERM');
      setTimeout(() => { try { backend.kill('SIGKILL'); } catch (_) {} }, 1500);
    }
  } catch (_) {}
}

async function createWindow() {
  const { fallbackUrl } = startBackend();
  // Wait briefly for backend to print actual URL (may auto-increment port).
  const deadline = Date.now() + 4000;
  let url = null;
  while (Date.now() < deadline) {
    url = parseUrlFromOutput(backendStdout);
    if (url) break;
    await new Promise(r => setTimeout(r, 100));
  }
  if (!url) url = fallbackUrl;
  await waitForServer(url);

  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    title: 'BL Mod IDE',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  await win.loadURL(url);
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (e) {
    dialog.showErrorBox('BL Mod IDE', 'Не удалось запустить backend/UI:\n' + (e && e.message ? e.message : String(e)));
    app.quit();
  }

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      try { await createWindow(); } catch (_) { app.quit(); }
    }
  });
});

app.on('before-quit', () => {
  quitting = true;
  stopBackend();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
