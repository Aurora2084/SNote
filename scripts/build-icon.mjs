import { execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const svgPath = path.join(buildDir, 'icon.svg');
const pngPath = path.join(buildDir, 'icon.png');
const icoPath = path.join(buildDir, 'icon.ico');
const electronExe = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');

async function renderSvgToPngViaElectron() {
  const tempWorkDir = await fs.mkdtemp(path.join(os.tmpdir(), 'snote-icon-'));
  const userDataDir = path.join(tempWorkDir, 'userData');
  const scriptPath = path.join(tempWorkDir, 'render-icon.cjs');
  const svgContent = await fs.readFile(svgPath, 'utf-8');
  const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svgContent, 'utf-8').toString('base64')}`;

  const workerSource = `
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

app.setPath('userData', ${JSON.stringify(userDataDir)});
app.commandLine.appendSwitch('headless');
app.commandLine.appendSwitch('disable-gpu');

const html = \`<!doctype html>
<html>
<body style="margin:0;background:transparent;">
<canvas id="c" width="512" height="512"></canvas>
<script>
const { ipcRenderer } = require('electron');
const img = new Image();
img.onload = () => {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);
  const w = img.naturalWidth || 237;
  const h = img.naturalHeight || 256;
  const pad = 16;
  const maxW = 512 - pad * 2;
  const maxH = 512 - pad * 2;
  const scale = Math.min(maxW / w, maxH / h);
  const dw = w * scale;
  const dh = h * scale;
  const dx = (512 - dw) / 2;
  const dy = (512 - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
  ipcRenderer.send('icon-done', canvas.toDataURL('image/png'));
};
img.onerror = (e) => ipcRenderer.send('icon-error', String(e));
img.src = ${JSON.stringify(svgDataUrl)};
</script>
</body>
</html>\`;

app.whenReady().then(() => {
  const htmlPath = path.join(${JSON.stringify(tempWorkDir)}, 'render.html');
  fs.writeFileSync(htmlPath, html, 'utf-8');
  const win = new BrowserWindow({
    show: false,
    width: 512,
    height: 512,
    transparent: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });
  ipcMain.once('icon-done', (_event, dataUrl) => {
    const base64 = dataUrl.replace(/^data:image\\/png;base64,/, '');
    fs.writeFileSync(${JSON.stringify(pngPath)}, Buffer.from(base64, 'base64'));
    app.exit(0);
  });
  ipcMain.once('icon-error', (_event, msg) => {
    console.error('Icon render error:', msg);
    app.exit(1);
  });
  win.loadFile(htmlPath);
});
`;

  try {
    await fs.mkdir(userDataDir, { recursive: true });
    await fs.writeFile(scriptPath, workerSource, 'utf-8');
    execFileSync(electronExe, [scriptPath], { stdio: 'inherit' });
  } finally {
    await fs.rm(tempWorkDir, { recursive: true, force: true }).catch(() => {});
  }
}

function convertPngToIcoViaPython() {
  const pyCode = `
from PIL import Image
img = Image.open(${JSON.stringify(pngPath)}).convert('RGBA')
sizes = [(16,16), (24,24), (32,32), (48,48), (64,64), (128,128), (256,256)]
img.save(${JSON.stringify(icoPath)}, format='ICO', sizes=sizes, bitmap_format='bmp')
check = Image.open(${JSON.stringify(icoPath)})
print('ICO sizes:', sorted(check.info.get('sizes', [])))
`;
  execFileSync('python', ['-c', pyCode], { stdio: 'inherit' });
}

async function main() {
  if (!fsSync.existsSync(svgPath)) {
    throw new Error(`Missing source SVG icon at ${svgPath}`);
  }
  if (!fsSync.existsSync(electronExe)) {
    throw new Error(`Missing local Electron executable at ${electronExe}`);
  }
  await fs.mkdir(buildDir, { recursive: true });
  await renderSvgToPngViaElectron();
  convertPngToIcoViaPython();
  console.log(`[build-icon] Generated ${pngPath} and ${icoPath}`);
}

main().catch((err) => {
  console.error('[build-icon] Failed:', err);
  process.exit(1);
});
