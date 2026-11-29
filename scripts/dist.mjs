// Compila e empacota a app para uma marca.
//
//   node scripts/dist.mjs --win   [--brand=mensalgest] [-- <opções do electron-builder>]
//   node scripts/dist.mjs --linux [--brand=mensalgest]
//   node scripts/dist.mjs --linux --dir [--brand=...]   # só a pasta, sem instalador (testes)
//
// --brand tem prioridade sobre APP_BRAND; sem nenhum, klasis. Funciona igual no
// Windows (cmd/PowerShell), onde `APP_BRAND=x pnpm ...` não existe.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { loadBrand, root } from './brand.mjs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const sep = args.indexOf('--');
const own = sep === -1 ? args : args.slice(0, sep);
const extra = sep === -1 ? [] : args.slice(sep + 1);

const brandArg = own.find((a) => a.startsWith('--brand='))?.slice('--brand='.length);
const brand = loadBrand(brandArg ?? process.env.APP_BRAND);
const env = { ...process.env, APP_BRAND: brand.id };

// Sem alvos explícitos no Linux: os da config (AppImage, e .deb com homepage).
const dir = own.includes('--dir');
let targets;
if (own.includes('--win')) targets = dir ? ['--win', 'dir'] : ['--win', 'nsis'];
else if (own.includes('--linux')) targets = dir ? ['--linux', 'dir'] : ['--linux'];
else {
  console.error('Indique --win ou --linux.');
  process.exit(1);
}

const run = (file, argv) => {
  const result = spawnSync(process.execPath, [file, ...argv], { cwd: root, env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

console.log(`A empacotar ${brand.name}…`);
run(require.resolve('typescript/bin/tsc'), ['-p', 'tsconfig.json']);
run('scripts/copy-static.mjs', []);
run(require.resolve('electron-builder/cli.js'), [
  '--config',
  'electron-builder.config.mjs',
  ...targets,
  ...extra,
]);
