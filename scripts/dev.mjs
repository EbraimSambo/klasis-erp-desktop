// Modo de desenvolvimento: compila em watch e reinicia o Electron a cada alteração.
//
//   pnpm dev                                        → ecrã de configuração / servidor guardado
//   KLASIS_SERVER_URL=http://localhost:3001 pnpm dev → abre logo esse servidor
//   KLASIS_DEVTOOLS=1 pnpm dev                       → abre as ferramentas de programador
//   APP_BRAND=mensalgest pnpm dev                     → app com a marca Mensalgest
//
// - src/main e src/preload: `tsc --watch`; após cada compilação sem erros, reinicia o Electron.
// - src/renderer: copia para dist/renderer e reinicia o Electron.
// - Fechar a janela termina o modo dev; Ctrl+C também.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyStatic, loadBrand } from './brand.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const rendererSrc = path.join(root, 'src', 'renderer');

let electronBin;
try {
  electronBin = require('electron'); // caminho do executável
} catch (error) {
  console.error(
    '\n[dev] O binário do Electron não está instalado.\n' +
      '      1. Em pnpm-workspace.yaml, allowBuilds → electron: true\n' +
      '      2. node node_modules/electron/install.js   (ou pnpm install --force)\n',
  );
  console.error(String(error?.message ?? error));
  process.exit(1);
}

const log = (msg) => console.log(`[dev] ${msg}`);

// ---------------------------------------------------------------- estáticos
// Marca: APP_BRAND=mensalgest pnpm dev (vazio = klasis).
const brand = loadBrand();
log(`marca: ${brand.name}`);

// ---------------------------------------------------------------- electron
let electron = null;
let restarting = false;
let restartTimer = null;

function startElectron() {
  log('a arrancar o Electron');
  electron = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, KLASIS_DEV: '1', ELECTRON_ENABLE_LOGGING: '1' },
  });
  electron.on('exit', (code) => {
    electron = null;
    if (restarting) {
      restarting = false;
      startElectron();
      return;
    }
    log(`Electron terminou (${code ?? 'sinal'}); a sair do modo dev`);
    shutdown(code ?? 0);
  });
}

/** Reinicia (com debounce: várias alterações seguidas → um só reinício). */
function scheduleRestart(reason) {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (!electron) return startElectron();
    log(`${reason}: a reiniciar o Electron`);
    restarting = true;
    electron.kill('SIGTERM');
  }, 300);
}

// ---------------------------------------------------------------- tsc --watch
const tsc = spawn(
  process.execPath,
  [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.json', '--watch', '--preserveWatchOutput'],
  { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] },
);
tsc.stdout.setEncoding('utf8');
tsc.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  const match = /Found (\d+) errors?\. Watching for file changes/.exec(chunk);
  if (!match) return;
  if (match[1] === '0') scheduleRestart('código compilado');
  else log('erros de compilação: o Electron não é reiniciado');
});

// ---------------------------------------------------------------- renderer
copyStatic(brand);
fs.watch(rendererSrc, () => {
  try {
    copyStatic(brand);
    scheduleRestart('ecrã de configuração alterado');
  } catch (error) {
    log(`falha a copiar estáticos: ${error.message}`);
  }
});

// ---------------------------------------------------------------- saída
let exiting = false;
function shutdown(code = 0) {
  if (exiting) return;
  exiting = true;
  clearTimeout(restartTimer);
  tsc.kill();
  if (electron) {
    restarting = false;
    electron.kill('SIGTERM');
  }
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
