// Marca do build (white-label). Escolhe-se no empacotamento com APP_BRAND
// (klasis | mensalgest; vazio = klasis), a mesma variável do web client: o
// nome do .exe, o ícone, os atalhos e o instalador ficam gravados no pacote.
//
// Cada marca: um item em brands.json e os ícones em brands/<id>/
// (gerados com `pnpm icons <id>`).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_BRAND = 'klasis';

export function loadBrands() {
  return JSON.parse(fs.readFileSync(path.join(root, 'brands.json'), 'utf8'));
}

export function loadBrand(id = process.env.APP_BRAND) {
  const brands = loadBrands();
  const key = id?.trim().toLowerCase() || DEFAULT_BRAND;
  if (!Object.hasOwn(brands, key))
    throw new Error(`Marca desconhecida: "${key}". Disponíveis: ${Object.keys(brands).join(', ')}`);
  return brands[key];
}

export const brandDir = (brand) => path.join(root, 'brands', brand.id);

/**
 * Grava em dist/ o que a app lê da marca em runtime: dist/brand.json (nome),
 * dist/brand-icon.png (ícone da janela no Linux), e no ecrã de configuração
 * logo.png e brand.css (cores).
 */
export function writeBrandFiles(brand) {
  const dist = path.join(root, 'dist');
  const renderer = path.join(dist, 'renderer');
  fs.mkdirSync(renderer, { recursive: true });
  const icons = brandDir(brand);
  for (const file of ['logo.png', 'window.png', 'icon.ico', 'icon.png'])
    if (!fs.existsSync(path.join(icons, file)))
      throw new Error(`Falta brands/${brand.id}/${file}: corra \`pnpm icons ${brand.id}\``);

  fs.writeFileSync(
    path.join(dist, 'brand.json'),
    JSON.stringify({ id: brand.id, name: brand.name }, null, 2),
  );
  fs.copyFileSync(path.join(icons, 'window.png'), path.join(dist, 'brand-icon.png'));
  fs.copyFileSync(path.join(icons, 'logo.png'), path.join(renderer, 'logo.png'));
  fs.writeFileSync(
    path.join(renderer, 'brand.css'),
    `/* Gerado por scripts/brand.mjs (marca ${brand.id}). */\n` +
      `:root {\n  --accent: ${brand.colors.accent};\n}\n` +
      `@media (prefers-color-scheme: dark) {\n  :root {\n    --accent: ${brand.colors.accentDark};\n  }\n}\n`,
  );
}

/** Copia os estáticos do ecrã de configuração (html/css/js) e os ficheiros da marca. */
export function copyStatic(brand = loadBrand()) {
  const from = path.join(root, 'src', 'renderer');
  const to = path.join(root, 'dist', 'renderer');
  fs.mkdirSync(to, { recursive: true });
  for (const file of fs.readdirSync(from))
    if (/\.(html|css|js|png|svg|ico)$/.test(file))
      fs.copyFileSync(path.join(from, file), path.join(to, file));
  writeBrandFiles(brand);
}
