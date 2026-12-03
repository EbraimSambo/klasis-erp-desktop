import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  dialog,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import { Bonjour } from 'bonjour-service';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BRAND } from './brand';
import { ConfigStore, type WindowState } from './config-store';
import { discoverServers, type DiscoveredServer, type MdnsClient } from './discovery';
import { findLocalServer, isLoopback, localServerCandidates } from './local-server';
import { readMachineConfig, type MachineConfig } from './machine-config';
import { decideNavigation } from './navigation';
import { checkServer } from './server-check';
import { normalizeServerUrl, originOf } from './server-url';

type SetupReason = 'first-run' | 'unreachable' | 'settings' | 'waiting-local';

const SETUP_HTML = path.join(__dirname, '..', 'renderer', 'setup.html');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
/** Ícone da janela (Linux); no Windows vem do próprio .exe. */
const WINDOW_ICON = path.join(__dirname, '..', 'brand-icon.png');
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Servidor no próprio PC: quanto esperar que os serviços arranquem (ex.: logo após ligar o PC). */
const LOCAL_WAIT_MS = 3 * 60 * 1000;
const LOCAL_POLL_MS = 3000;
/** Atalho do técnico: abre a configuração do servidor em qualquer ecrã. */
const TECHNICIAN_SHORTCUT = 'Ctrl+Alt+Shift+S';
const USER_UNREACHABLE =
  'Não foi possível ligar ao servidor da escola. Confirme que o computador está na rede ou contacte o técnico.';

/** Desenvolvimento (`pnpm dev` / `pnpm start`): nunca na app instalada. */
const IS_DEV = !app.isPackaged;
/** Em dev, abre logo este servidor (ex.: http://localhost:3001), sem usar o guardado. */
const DEV_SERVER_URL = IS_DEV ? process.env.KLASIS_SERVER_URL?.trim() || undefined : undefined;
const DEV_DEVTOOLS = IS_DEV && process.env.KLASIS_DEVTOOLS === '1';

// Nome e pasta de dados da marca (%APPDATA%\<marca>, ~/.config/<marca>). Em dev,
// à parte (<marca> Dev): não mexe na app instalada. Tem de ser antes do
// requestSingleInstanceLock, que depende desta pasta.
app.setName(BRAND.name);
app.setPath('userData', path.join(app.getPath('appData'), IS_DEV ? `${BRAND.name} Dev` : BRAND.name));

let mainWindow: BrowserWindow | null = null;
let config: ConfigStore;
/** Origem do servidor aberto na janela (null no ecrã de configuração). */
let serverOrigin: string | null = null;
/**
 * Ecrã local: `technician` mostra a configuração completa (servidores, endereço,
 * impressora); senão só a mensagem e "Tentar de novo" para o utilizador comum.
 */
let setupState: { reason: SetupReason; message?: string; technician: boolean } = {
  reason: 'first-run',
  technician: true,
};
let machineConfig: MachineConfig = {};
/** Muda a cada troca de ecrã: uma espera em curso desiste se a pessoa fizer outra coisa. */
let screenId = 0;

// ---------------------------------------------------------------- registo
function log(message: string): void {
  const line = `${new Date().toISOString()} ${message}\n`;
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'main.log'), line);
  } catch {
    // sem registo não se perde nada de importante
  }
  if (!app.isPackaged) process.stdout.write(line);
}

// ---------------------------------------------------------------- quem pede
const setupFileUrl = () => pathToFileURL(SETUP_HTML);

function isFromSetupPage(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'file:' && parsed.pathname === setupFileUrl().pathname;
  } catch {
    return false;
  }
}

function isFromServerPage(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  return Boolean(url && serverOrigin && originOf(url) === serverOrigin);
}

// ---------------------------------------------------------------- janela
function createWindow(): BrowserWindow {
  const state: WindowState = config.get().window ?? { width: 1280, height: 800 };
  const window = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: BRAND.name,
    backgroundColor: '#ffffff',
    ...(process.platform === 'linux' ? { icon: WINDOW_ICON } : {}),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: true,
    },
  });
  if (state.maximized) window.maximize();
  window.once('ready-to-show', () => {
    window.show();
    if (DEV_DEVTOOLS) window.webContents.openDevTools({ mode: 'detach' });
  });

  const saveState = () => {
    if (window.isDestroyed()) return;
    const bounds = window.getNormalBounds();
    config.update({ window: { ...bounds, maximized: window.isMaximized() } });
  };
  window.on('close', saveState);

  const contents = window.webContents;
  contents.setUserAgent(`${contents.getUserAgent()} KlasisDesktop/${app.getVersion()}`);

  // Navegação: só o servidor escolhido (ou o ecrã local); o resto vai para o browser.
  const guard = (event: Electron.Event, url: string) => {
    if (url.startsWith('file:')) {
      if (new URL(url).pathname !== setupFileUrl().pathname) event.preventDefault();
      return;
    }
    const decision = decideNavigation(url, serverOrigin);
    if (decision === 'allow') return;
    event.preventDefault();
    if (decision === 'external') void shell.openExternal(url);
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);

  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideNavigation(url, serverOrigin);
    // Janela em branco: o Klasis escreve lá o documento e imprime-o.
    if (decision === 'popup' || decision === 'allow')
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: window,
          width: 900,
          height: 700,
          autoHideMenuBar: true,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        },
      };
    if (decision === 'external') void shell.openExternal(url);
    return { action: 'deny' };
  });

  // O servidor caiu (ou a rede): ecrã com "tentar de novo" em vez de uma página de erro.
  contents.on('did-fail-load', (_event, errorCode, errorDescription, url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || !serverOrigin) return; // -3: navegação cancelada
    log(`Falhou ${url}: ${errorCode} ${errorDescription}`);
    void showSetup('unreachable', 'Perdeu-se a ligação ao servidor da escola.');
  });
  contents.on('render-process-gone', (_event, details) => {
    log(`Renderer terminou: ${details.reason}`);
    if (details.reason !== 'clean-exit') contents.reload();
  });

  // Atalho do técnico (funciona também nas páginas do servidor; não está no menu).
  contents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      input.control &&
      input.alt &&
      input.shift &&
      input.key.toLowerCase() === 's'
    ) {
      event.preventDefault();
      void showSetup('settings');
    }
  });

  return window;
}

/**
 * Ecrã local. O técnico vê a configuração completa na primeira execução (ainda
 * sem servidor) e com o atalho; o utilizador comum só vê a mensagem e
 * "Tentar de novo".
 */
async function showSetup(reason: SetupReason, message?: string): Promise<void> {
  if (!mainWindow) return;
  screenId++;
  serverOrigin = null;
  setupState = { reason, message, technician: reason === 'first-run' || reason === 'settings' };
  mainWindow.setTitle(setupState.technician ? `${BRAND.name} — Configuração` : BRAND.name);
  await mainWindow.loadFile(SETUP_HTML);
}

async function openServer(url: string): Promise<void> {
  if (!mainWindow) return;
  screenId++;
  serverOrigin = originOf(url);
  mainWindow.setTitle(BRAND.name);
  log(`A abrir ${url}`);
  await mainWindow.loadURL(url).catch(() => undefined); // falhas tratadas em did-fail-load
}

/** Servidor instalado neste PC (escolas com um só computador), se estiver a responder. */
function findServerOnThisPc(): Promise<string | null> {
  return findLocalServer(
    localServerCandidates((file) => fs.readFileSync(file, 'utf8'), process.env, process.platform),
  );
}

function discoverNetwork(): Promise<DiscoveredServer[]> {
  return discoverServers(() => new Bonjour() as unknown as MdnsClient, 3000).catch(() => []);
}

/** Um só servidor Klasis na rede (o caso normal numa escola) e a responder. Vários → null. */
async function findSingleNetworkServer(): Promise<string | null> {
  const found = await discoverNetwork();
  if (found.length !== 1) {
    if (found.length > 1) log(`${found.length} servidores na rede: a escolha fica para o técnico`);
    return null;
  }
  const result = await checkServer(found[0].url);
  return result.ok ? result.url : null;
}

/** Sem servidor configurado: este PC primeiro, depois um servidor único na rede. */
async function autoDetectServer(): Promise<string | null> {
  return (await findServerOnThisPc()) ?? (await findSingleNetworkServer());
}

function useAndOpen(url: string, how: string): Promise<void> {
  log(`Servidor ${how}: ${url}`);
  config.useServer(normalizeServerUrl(url));
  return openServer(url);
}

/**
 * O servidor guardado é este PC e ainda não responde (normal logo após ligar o
 * computador: os serviços demoram a arrancar). Mostra que se espera e abre o
 * Klasis assim que o servidor responder.
 */
async function waitForLocalServer(url: string): Promise<void> {
  await showSetup('waiting-local', `A aguardar que o ${BRAND.name} arranque neste computador…`);
  const id = screenId;
  const deadline = Date.now() + LOCAL_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, LOCAL_POLL_MS));
    if (id !== screenId || !mainWindow) return; // a pessoa escolheu outra coisa
    const result = await checkServer(url);
    if (id !== screenId) return;
    if (result.ok) return openServer(result.url);
  }
  if (id !== screenId) return;
  log(`Servidor local ${url} não arrancou em ${LOCAL_WAIT_MS / 1000}s`);
  await showSetup(
    'unreachable',
    `O ${BRAND.name} não arrancou neste computador. Reinicie o computador ou contacte o técnico.`,
  );
}

/** Servidor a usar: dev → escolhido nesta conta → definido na instalação (técnico). */
function configuredServer(): string | undefined {
  return DEV_SERVER_URL ?? config.get().serverUrl ?? machineConfig.serverUrl;
}

/**
 * Arranque, sem perguntar nada ao utilizador sempre que possível:
 * 1. servidor configurado (conta ou instalação), se responder;
 * 2. sem nenhum: o servidor deste PC ou o único servidor da rede;
 * 3. configurado mas em baixo: este PC → esperar que arranque; na rede →
 *    procurar de novo (o servidor pode ter mudado de IP);
 * 4. só então o ecrã: do técnico se nunca foi configurado, senão do utilizador.
 */
async function start(): Promise<void> {
  const saved = configuredServer();
  if (!saved) {
    const found = await autoDetectServer();
    if (found) return useAndOpen(found, 'encontrado automaticamente');
    return showSetup('first-run');
  }
  const result = await checkServer(saved);
  if (result.ok) return openServer(result.url);
  log(`Servidor ${saved} indisponível: ${result.reason}`);
  if (isLoopback(saved)) return waitForLocalServer(saved);
  if (!DEV_SERVER_URL) {
    const moved = await findSingleNetworkServer();
    if (moved && originOf(moved) !== originOf(saved)) return useAndOpen(moved, 'mudou de endereço');
  }
  return showSetup('unreachable', USER_UNREACHABLE);
}

// ---------------------------------------------------------------- IPC
function registerIpc(): void {
  ipcMain.on('app:version', (event) => {
    event.returnValue = app.getVersion();
  });

  ipcMain.handle('app:list-printers', async (event) => {
    if (!isFromServerPage(event) && !isFromSetupPage(event)) throw new Error('Pedido recusado');
    return listPrinters();
  });

  ipcMain.handle('app:print', async (event, options: { silent?: boolean; printer?: string }) => {
    if (!isFromServerPage(event)) throw new Error('Pedido recusado');
    const silent = Boolean(options?.silent);
    const deviceName = options?.printer || config.get().printer || undefined;
    await new Promise<void>((resolve, reject) => {
      event.sender.print({ silent, printBackground: true, deviceName }, (success, reason) =>
        success || reason === 'cancelled' ? resolve() : reject(new Error(reason)),
      );
    });
  });

  // Imprime um documento HTML (factura, talão) numa janela escondida. O print()
  // de um iframe não abre o diálogo no Electron, por isso a web usa este canal.
  ipcMain.handle(
    'app:print-html',
    async (
      event,
      html: string,
      options: { silent?: boolean; printer?: string; receiptWidthMm?: number },
    ) => {
      if (!isFromServerPage(event) || !serverOrigin) throw new Error('Pedido recusado');
      const deviceName = options?.printer || config.get().printer || undefined;
      await printHtmlDocument(String(html ?? ''), serverOrigin, {
        silent: Boolean(options?.silent),
        deviceName,
        receiptWidthMm: Number(options?.receiptWidthMm) || undefined,
      });
    },
  );

  ipcMain.on('app:open-settings', (event) => {
    if (isFromServerPage(event)) void showSetup('settings');
  });

  // "Tentar de novo" do utilizador: repete o arranque (inclui procurar o servidor na rede).
  ipcMain.on('setup:retry', (event) => {
    if (isFromSetupPage(event)) void start();
  });

  // Ecrã de configuração (só a página local pode usar estes canais).
  const setupOnly =
    <T extends unknown[], R>(handler: (...args: T) => R) =>
    (event: IpcMainInvokeEvent, ...args: T): R => {
      if (!isFromSetupPage(event)) throw new Error('Pedido recusado');
      return handler(...args);
    };

  ipcMain.handle(
    'setup:get-state',
    setupOnly(() => ({
      ...setupState,
      config: config.get(),
      currentServer: configuredServer() ?? null,
      machineServer: machineConfig.serverUrl ?? null,
      shortcut: TECHNICIAN_SHORTCUT,
      version: app.getVersion(),
      brandName: BRAND.name,
    })),
  );
  ipcMain.handle(
    'setup:discover',
    setupOnly(async () => {
      const [local, found] = await Promise.all([findServerOnThisPc(), discoverNetwork()]);
      if (!local) return found;
      const thisPc: DiscoveredServer = { name: 'Este computador', url: local, host: 'localhost' };
      return [thisPc, ...found];
    }),
  );
  ipcMain.handle(
    'setup:check',
    setupOnly((url: string) => checkServer(String(url))),
  );
  ipcMain.handle(
    'setup:connect',
    setupOnly(async (url: string) => {
      const result = await checkServer(String(url));
      if (!result.ok) return result;
      config.useServer(normalizeServerUrl(result.url));
      void openServer(result.url);
      return result;
    }),
  );
  ipcMain.handle('setup:list-printers', setupOnly(() => listPrinters()));
  ipcMain.handle(
    'setup:set-printer',
    setupOnly((name: string) => {
      config.update({ printer: String(name ?? '') || undefined });
      return config.get();
    }),
  );
}

/**
 * Carrega o HTML numa janela escondida (URLs relativas, ex. o logótipo em
 * /uploads, resolvem-se no servidor) e imprime-a. Num talão, `receiptWidthMm`
 * acerta a altura do papel ao conteúdo para a térmica não avançar uma A4.
 */
async function printHtmlDocument(
  html: string,
  baseOrigin: string,
  options: { silent: boolean; deviceName?: string; receiptWidthMm?: number },
): Promise<void> {
  const printWindow = new BrowserWindow({
    show: false,
    parent: mainWindow ?? undefined,
    width: options.receiptWidthMm ? 400 : 900,
    height: 700,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const contents = printWindow.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, {
      baseURLForDataURL: `${baseOrigin}/`,
    });
    // Espera pelas imagens (logótipo) antes de imprimir.
    await contents.executeJavaScript(
      `Promise.all(Array.from(document.images).map((img) => img.complete ? null :
        new Promise((r) => { img.onload = img.onerror = r; })))`,
    );
    if (options.receiptWidthMm) {
      const width = options.receiptWidthMm;
      await contents.executeJavaScript(`(() => {
        const heightMm = Math.ceil(document.body.scrollHeight / (96 / 25.4)) + 4;
        const style = document.createElement('style');
        style.textContent = '@page { size: ${width}mm ' + heightMm + 'mm; margin: 0; }';
        document.head.appendChild(style);
      })()`);
    }
    await new Promise<void>((resolve, reject) => {
      contents.print(
        { silent: options.silent, printBackground: true, deviceName: options.deviceName },
        (success, reason) =>
          success || reason === 'cancelled' ? resolve() : reject(new Error(reason)),
      );
    });
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
}

async function listPrinters() {
  if (!mainWindow) return [];
  const printers = await mainWindow.webContents.getPrintersAsync();
  return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name }));
}

// ---------------------------------------------------------------- menu
type PrinterInfo = { name: string; displayName: string };

/** Lê as impressoras do Windows e refaz o menu (para o menu Impressora). */
async function refreshMenu(): Promise<void> {
  try {
    buildMenu(await listPrinters());
  } catch (error) {
    log(`Falha a listar impressoras: ${(error as Error).message}`);
  }
}

function printerMenu(printers: PrinterInfo[]): MenuItemConstructorOptions {
  const current = config.get().printer ?? '';
  const choose = (name: string) => {
    config.update({ printer: name || undefined });
    buildMenu(printers);
  };
  return {
    label: 'Impressora',
    submenu: [
      {
        label: 'Predefinida do Windows',
        type: 'radio',
        checked: !current,
        click: () => choose(''),
      },
      ...printers.map(
        (printer): MenuItemConstructorOptions => ({
          label: printer.displayName,
          type: 'radio',
          checked: printer.name === current,
          click: () => choose(printer.name),
        }),
      ),
      { type: 'separator' },
      { label: 'Atualizar lista de impressoras', click: () => void refreshMenu() },
    ],
  };
}

function buildMenu(printers: PrinterInfo[] = []): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: BRAND.name,
      submenu: [
        // Mudar de servidor: só o técnico, pelo atalho (ver TECHNICIAN_SHORTCUT).
        // Sem cache: depois de atualizar o servidor, mostra logo a versão nova.
        { label: 'Recarregar', role: 'forceReload' },
        { type: 'separator' },
        { label: 'Sair', role: 'quit' },
      ],
    },
    {
      label: 'Editar',
      submenu: [
        { label: 'Desfazer', role: 'undo' },
        { label: 'Refazer', role: 'redo' },
        { type: 'separator' },
        { label: 'Cortar', role: 'cut' },
        { label: 'Copiar', role: 'copy' },
        { label: 'Colar', role: 'paste' },
        { label: 'Selecionar tudo', role: 'selectAll' },
      ],
    },
    printerMenu(printers),
    {
      label: 'Ver',
      submenu: [
        { label: 'Aumentar', role: 'zoomIn' },
        { label: 'Diminuir', role: 'zoomOut' },
        { label: 'Tamanho normal', role: 'resetZoom' },
        { type: 'separator' },
        { label: 'Ecrã inteiro', role: 'togglefullscreen' },
        ...(!app.isPackaged
          ? [{ label: 'Ferramentas de programador', role: 'toggleDevTools' } as MenuItemConstructorOptions]
          : []),
      ],
    },
    {
      label: 'Ajuda',
      submenu: [
        {
          label: `Sobre o ${BRAND.name}`,
          click: () =>
            void dialog.showMessageBox({
              type: 'info',
              title: `Sobre o ${BRAND.name}`,
              message: `${BRAND.name} ${app.getVersion()}`,
              detail: `Servidor: ${configuredServer() ?? '(nenhum)'}\nElectron ${process.versions.electron}`,
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- atualizações
function setupAutoUpdate(): void {
  // Só na app instalada e com um servidor de atualizações no build (publish).
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (error) => log(`Atualização: ${error.message}`));
  autoUpdater.on('update-downloaded', (info) => log(`Atualização ${info.version} pronta`));
  const check = () => autoUpdater.checkForUpdatesAndNotify().catch(() => undefined);
  void check();
  setInterval(check, UPDATE_INTERVAL_MS).unref();
}

// ---------------------------------------------------------------- arranque
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    config = new ConfigStore(path.join(app.getPath('userData'), 'config.json'));
    machineConfig = readMachineConfig(
      (file) => fs.readFileSync(file, 'utf8'),
      process.env,
      process.platform,
      log,
    );
    // Câmara, microfone, localização, notificações…: nada é preciso.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(permission === 'clipboard-sanitized-write' || permission === 'fullscreen'),
    );
    // A web vem do servidor da escola: depois de o atualizar, a app tem de
    // mostrar a versão nova e não páginas guardadas em cache. Limpa só a cache
    // HTTP (a sessão, os cookies e o armazenamento local ficam).
    await session.defaultSession
      .clearCache()
      .catch((error: Error) => log(`Falha a limpar a cache: ${error.message}`));
    registerIpc();
    buildMenu();
    mainWindow = createWindow();
    void refreshMenu();
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
    await start();
    setupAutoUpdate();
  });

  app.on('window-all-closed', () => app.quit());
}
