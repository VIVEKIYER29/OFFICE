import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { createApp, seedIfEmpty } from '../../server/src/app';
import { JsonStore } from '../../server/src/store';

/**
 * Keystone Scheduler desktop shell.
 * Runs the same API as the server edition inside the app, on 127.0.0.1 with a random free port,
 * stores data as JSON files in the user's profile and shows the web UI in a native window.
 */

const isDev = !app.isPackaged;
let win: BrowserWindow | null = null;
let baseUrl = '';
let dataDir = '';

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

function webDistPath(): string | null {
  const candidates = [join(process.resourcesPath || '', 'web'), resolve(__dirname, '../../web/dist')];
  return candidates.find((p) => existsSync(join(p, 'index.html'))) || null;
}

function startServer(): Promise<string> {
  dataDir = process.env.KEYSTONE_DATA_DIR || join(app.getPath('userData'), 'data');
  const store = new JsonStore(dataDir);
  seedIfEmpty(store);
  const web = webDistPath();
  if (!web) throw new Error('Web UI files not found. Run "npm run build -w web" first.');
  const server = createApp(store, web).listen(0, '127.0.0.1');
  return new Promise((ok, fail) => {
    server.once('listening', () => ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    server.once('error', fail);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1000,
    minHeight: 600,
    title: 'Keystone Scheduler',
    backgroundColor: '#f4f5f7',
    icon: join(__dirname, '../build/icon.png'),
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win?.show());
  // Keep navigation inside the app; open anything external in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(baseUrl)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(baseUrl)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  // XER export arrives as a download: ask where to save it
  win.webContents.session.on('will-download', (_e, item) => {
    item.setSaveDialogOptions({
      title: 'Export XER',
      defaultPath: join(app.getPath('documents'), item.getFilename()),
      filters: [{ name: 'Primavera XER', extensions: ['xer'] }],
    });
  });
  win.on('closed', () => (win = null));
  win.loadURL(baseUrl);
}

async function backupData() {
  const r = await dialog.showOpenDialog(win!, {
    title: 'Choose a folder for the backup',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const target = join(r.filePaths[0], `Keystone-backup-${stamp}`);
  mkdirSync(target, { recursive: true });
  cpSync(dataDir, target, { recursive: true, filter: (src) => !src.endsWith('.tmp') });
  dialog.showMessageBox(win!, { type: 'info', message: 'Backup saved', detail: target });
}

async function restoreData() {
  const r = await dialog.showOpenDialog(win!, {
    title: 'Choose a Keystone backup folder to restore',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return;
  const src = r.filePaths[0];
  if (!existsSync(join(src, 'projects.json'))) {
    dialog.showMessageBox(win!, { type: 'error', message: 'Not a Keystone backup', detail: 'The folder has no projects.json.' });
    return;
  }
  const ok = await dialog.showMessageBox(win!, {
    type: 'warning',
    buttons: ['Restore and restart', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: 'Replace all current data with this backup?',
    detail: 'Your current projects, calendars and resources will be overwritten. Make a backup first if you need them.',
  });
  if (ok.response !== 0) return;
  cpSync(src, dataDir, { recursive: true });
  app.relaunch();
  app.exit(0);
}

function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        { label: 'Back Up Data…', click: backupData },
        { label: 'Restore Data from Backup…', click: restoreData },
        { label: 'Open Data Folder', click: () => shell.openPath(dataDir) },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(isDev ? [{ role: 'toggleDevTools' } as MenuItemConstructorOptions] : []),
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About Keystone Scheduler',
          click: () =>
            dialog.showMessageBox(win!, {
              type: 'info',
              title: 'About',
              message: `Keystone Scheduler ${app.getVersion()}`,
              detail: `CPM scheduling with Primavera P6 scheduling rules.\n\nData folder:\n${dataDir}`,
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(async () => {
  try {
    baseUrl = await startServer();
  } catch (e) {
    dialog.showErrorBox('Keystone Scheduler could not start', String((e as Error).stack || e));
    app.quit();
    return;
  }
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
