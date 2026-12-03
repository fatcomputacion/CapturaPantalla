'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  desktopCapturer,
  dialog,
  clipboard,
  nativeImage,
  session,
  shell,
} = require('electron');
const path = require('path');
const fs = require('fs');

const RENDERER = path.join(__dirname, 'renderer');
const PRELOAD = path.join(__dirname, 'preload.js');
const ICON = path.join(__dirname, 'assets', 'icon.png');

// Extensiones locales opcionales (src/local y src/renderer/local, fuera del repositorio)
const LOCAL_DIR = path.join(__dirname, 'local');
const hasLocalEditorExt = fs.existsSync(path.join(RENDERER, 'local', 'editor-ext.js'));
function loadLocalMainExt() {
  const file = path.join(LOCAL_DIR, 'main-ext.js');
  if (!fs.existsSync(file)) return;
  try {
    require(file)({ ipcMain, app });
  } catch (err) {
    console.error('Extensión local:', err);
  }
}

let homeWin = null;
let busy = false; // evita lanzar dos capturas a la vez

// Datos que cada ventana pide al cargar (clave: webContents.id)
const initPayloads = new Map();

// Pantalla que se va a grabar (la usa el handler de getDisplayMedia)
let pendingRecordDisplayId = null;
let recordSession = null; // { control, frame }

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function baseWebPreferences(extra = {}) {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    ...extra,
  };
}

function cursorDisplay() {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
}

async function grabDisplay(display) {
  const scale = display.scaleFactor || 1;
  const size = {
    width: Math.round(display.bounds.width * scale),
    height: Math.round(display.bounds.height * scale),
  };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const source =
    sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  if (!source) throw new Error('No se encontró ninguna pantalla para capturar.');
  return source.thumbnail; // NativeImage a resolución física
}

function hideHome() {
  if (homeWin && !homeWin.isDestroyed()) homeWin.hide();
}

function showHome(focus = true) {
  if (!homeWin || homeWin.isDestroyed()) return;
  if (focus) homeWin.show();
  else homeWin.showInactive();
}

// ---------------------------------------------------------------------------
// Ventanas
// ---------------------------------------------------------------------------

function createHome() {
  homeWin = new BrowserWindow({
    width: 560,
    height: 318,
    resizable: false,
    maximizable: false,
    title: 'CapturaPantalla',
    icon: ICON,
    backgroundColor: '#15171c',
    autoHideMenuBar: true,
    show: false,
    webPreferences: baseWebPreferences(),
  });
  homeWin.setMenu(null);
  homeWin.loadFile(path.join(RENDERER, 'home.html'));
  homeWin.once('ready-to-show', () => homeWin.show());
  homeWin.on('closed', () => {
    homeWin = null;
  });
}

function openEditor(image, scaleFactor = 1) {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Editor de captura',
    icon: ICON,
    backgroundColor: '#15171c',
    autoHideMenuBar: true,
    show: false,
    webPreferences: baseWebPreferences(),
  });
  win.setMenu(null);
  initPayloads.set(win.webContents.id, {
    dataUrl: image.toDataURL(),
    scaleFactor,
    localExt: hasLocalEditorExt,
  });
  const wcId = win.webContents.id;
  win.on('closed', () => initPayloads.delete(wcId));
  win.loadFile(path.join(RENDERER, 'editor.html'));
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  return win;
}

/**
 * Muestra una superposición en CADA pantalla con su imagen congelada, para que
 * el usuario arrastre un rectángulo en el monitor que quiera.
 * `targets` = [{ display, shot }]. Devuelve { display, shot, rect } o null,
 * con `rect` en DIP relativos a esa pantalla.
 */
function selectRegion(targets, kind) {
  return new Promise((resolve) => {
    const overlays = new Map(); // webContents.id -> { win, target }
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('overlay:done', onDone);
      for (const [wcId, { win }] of overlays) {
        initPayloads.delete(wcId);
        if (!win.isDestroyed()) win.destroy();
      }
      resolve(result);
    };
    const onDone = (event, rect) => {
      const entry = overlays.get(event.sender.id);
      if (!entry) return;
      finish(rect ? { ...entry.target, rect } : null);
    };
    ipcMain.on('overlay:done', onDone);

    const cursorId = cursorDisplay().id;
    for (const target of targets) {
      const { display, shot } = target;
      const win = new BrowserWindow({
        ...display.bounds,
        frame: false,
        transparent: false,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        fullscreenable: false,
        enableLargerThanScreen: true,
        hasShadow: false,
        show: false,
        backgroundColor: '#000000',
        webPreferences: baseWebPreferences(),
      });
      win.setAlwaysOnTop(true, 'screen-saver');
      const wcId = win.webContents.id;
      overlays.set(wcId, { win, target });
      initPayloads.set(wcId, { dataUrl: shot.toDataURL(), kind });
      win.on('closed', () => finish(null));
      win.loadFile(path.join(RENDERER, 'overlay.html'));
      win.once('ready-to-show', () => {
        win.setBounds(display.bounds);
        win.show();
        // Corregir tamaño en monitores con distinta escala
        win.setBounds(display.bounds);
        if (display.id === cursorId) win.focus();
      });
    }
  });
}

async function grabAllDisplays() {
  const targets = [];
  for (const display of screen.getAllDisplays()) {
    targets.push({ display, shot: await grabDisplay(display) });
  }
  return targets;
}

// ---------------------------------------------------------------------------
// Flujo de captura
// ---------------------------------------------------------------------------

async function startCapture({ kind = 'image', mode = 'region', delay = 0 }) {
  if (busy || recordSession) return;
  busy = true;
  try {
    hideHome();
    await sleep(250); // dar tiempo a que la ventana desaparezca

    if (kind === 'image') {
      if (delay > 0) await sleep(delay * 1000);

      if (mode === 'full') {
        const display = cursorDisplay();
        openEditor(await grabDisplay(display), display.scaleFactor || 1);
        showHome(false);
        return;
      }

      const sel = await selectRegion(await grabAllDisplays(), 'image');
      if (!sel) {
        showHome();
        return;
      }
      const { display, shot, rect } = sel;
      const scale = display.scaleFactor || 1;
      const size = shot.getSize();
      const crop = clampRect(
        {
          x: Math.round(rect.x * scale),
          y: Math.round(rect.y * scale),
          width: Math.round(rect.width * scale),
          height: Math.round(rect.height * scale),
        },
        size.width,
        size.height
      );
      openEditor(shot.crop(crop), scale);
      showHome(false);
      return;
    }

    // ---- Video ----
    if (mode === 'full') {
      const display = cursorDisplay();
      const b = display.bounds;
      startRecording(display, { x: 0, y: 0, width: b.width, height: b.height }, true, delay);
      return;
    }
    const sel = await selectRegion(await grabAllDisplays(), 'video');
    if (!sel) {
      showHome();
      return;
    }
    startRecording(sel.display, sel.rect, false, delay);
  } catch (err) {
    console.error(err);
    dialog.showErrorBox('Error de captura', String(err && err.message ? err.message : err));
    showHome();
  } finally {
    busy = false;
  }
}

function clampRect(r, maxW, maxH) {
  const x = Math.max(0, Math.min(r.x, maxW - 1));
  const y = Math.max(0, Math.min(r.y, maxH - 1));
  return {
    x,
    y,
    width: Math.max(1, Math.min(r.width, maxW - x)),
    height: Math.max(1, Math.min(r.height, maxH - y)),
  };
}

// ---------------------------------------------------------------------------
// Grabación de video (sin audio)
// ---------------------------------------------------------------------------

function startRecording(display, region, isFull, delay) {
  pendingRecordDisplayId = display.id;
  const b = display.bounds;
  const absRegion = {
    x: b.x + region.x,
    y: b.y + region.y,
    width: region.width,
    height: region.height,
  };

  // Marco visible alrededor del área (excluido de la captura)
  let frame = null;
  if (!isFull) {
    const pad = 4;
    frame = new BrowserWindow({
      x: absRegion.x - pad,
      y: absRegion.y - pad,
      width: absRegion.width + pad * 2,
      height: absRegion.height + pad * 2,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: baseWebPreferences(),
    });
    frame.setAlwaysOnTop(true, 'screen-saver');
    frame.setIgnoreMouseEvents(true);
    frame.setContentProtection(true);
    frame.loadFile(path.join(RENDERER, 'frame.html'));
    frame.once('ready-to-show', () => frame.showInactive());
  }

  // Barra de control: arriba del área si hay lugar, si no abajo, si no arriba-centro
  const cw = 330;
  const ch = 52;
  let cx = Math.round(absRegion.x + absRegion.width / 2 - cw / 2);
  let cy = absRegion.y - ch - 12;
  if (isFull || cy < b.y) {
    cy = absRegion.y + absRegion.height + 12;
    if (isFull || cy + ch > b.y + b.height) cy = b.y + 12;
  }
  cx = Math.max(b.x + 8, Math.min(cx, b.x + b.width - cw - 8));

  const control = new BrowserWindow({
    x: cx,
    y: cy,
    width: cw,
    height: ch,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: false,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'Grabando…',
    webPreferences: baseWebPreferences({ backgroundThrottling: false }),
  });
  control.setAlwaysOnTop(true, 'screen-saver');
  control.setContentProtection(true);
  initPayloads.set(control.webContents.id, {
    region, // DIP relativo a la pantalla
    displaySize: { width: b.width, height: b.height },
    scaleFactor: display.scaleFactor || 1,
    isFull,
    delay,
  });
  const wcId = control.webContents.id;
  control.loadFile(path.join(RENDERER, 'recorder.html'));
  control.once('ready-to-show', () => control.showInactive());

  recordSession = { control, frame };
  control.on('closed', () => {
    initPayloads.delete(wcId);
    endRecordingSession();
  });
}

function endRecordingSession() {
  if (!recordSession) return;
  const { control, frame } = recordSession;
  recordSession = null;
  pendingRecordDisplayId = null;
  if (frame && !frame.isDestroyed()) frame.destroy();
  if (control && !control.isDestroyed()) control.destroy();
  showHome();
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

ipcMain.handle('init:get', (event) => initPayloads.get(event.sender.id) || null);

ipcMain.on('capture:start', (_e, opts) => startCapture(opts || {}));

ipcMain.handle('image:open', async (event) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(parent, {
    title: 'Abrir imagen para anotar',
    properties: ['openFile'],
    filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif'] }],
  });
  if (res.canceled || !res.filePaths[0]) return false;
  const img = nativeImage.createFromPath(res.filePaths[0]);
  if (img.isEmpty()) {
    dialog.showErrorBox('No se pudo abrir', 'El archivo no es una imagen válida.');
    return false;
  }
  openEditor(img, 1);
  return true;
});

ipcMain.handle('image:save', async (event, dataUrl) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showSaveDialog(parent, {
    title: 'Guardar captura',
    defaultPath: path.join(app.getPath('pictures'), `captura-${timestamp()}.png`),
    filters: [{ name: 'Imagen PNG', extensions: ['png'] }],
  });
  if (res.canceled || !res.filePath) return null;
  const base64 = String(dataUrl).replace(/^data:image\/png;base64,/, '');
  await fs.promises.writeFile(res.filePath, Buffer.from(base64, 'base64'));
  return res.filePath;
});

ipcMain.handle('image:copy', (_e, dataUrl) => {
  clipboard.writeImage(nativeImage.createFromDataURL(dataUrl));
  return true;
});

ipcMain.handle('file:reveal', (_e, filePath) => {
  if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath);
  return true;
});

ipcMain.handle('video:save', async (event, { buffer, ext }) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const safeExt = ext === 'mp4' ? 'mp4' : 'webm';
  const res = await dialog.showSaveDialog(parent, {
    title: 'Guardar video',
    defaultPath: path.join(app.getPath('videos'), `grabacion-${timestamp()}.${safeExt}`),
    filters: [{ name: `Video ${safeExt.toUpperCase()}`, extensions: [safeExt] }],
  });
  if (res.canceled || !res.filePath) return null;
  await fs.promises.writeFile(res.filePath, Buffer.from(buffer));
  return res.filePath;
});

ipcMain.on('recorder:close', () => endRecordingSession());

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (homeWin) {
      if (homeWin.isMinimized()) homeWin.restore();
      homeWin.show();
      homeWin.focus();
    }
  });

  app.whenReady().then(() => {
    loadLocalMainExt();

    // getDisplayMedia() en el grabador: entrega la pantalla elegida, sin audio
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        const source =
          sources.find((s) => String(s.display_id) === String(pendingRecordDisplayId)) ||
          sources[0];
        callback(source ? { video: source } : {});
      } catch (err) {
        console.error(err);
        callback({});
      }
    });

    createHome();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
