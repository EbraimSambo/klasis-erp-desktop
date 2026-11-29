// Gera os ícones de uma marca a partir do seu ícone (PNG quadrado ≥ 512 px).
//
//   node scripts/make-icons.mjs [marca] [origem.png]
//
// marca: klasis | mensalgest (vazio = APP_BRAND ou klasis). Origem por omissão:
// `iconSource` da marca em brands.json (os ícones do web client).
//
// Saída em brands/<marca>/:
//   icon.png   512×512  electron-builder (Linux: AppImage/deb)
//   icon.ico   16–256   electron-builder (Windows: .exe, atalhos, instalador)
//   window.png 256×256  ícone da janela em execução (Linux)
//   logo.png   112×112  logótipo do ecrã de configuração (56 px, ecrãs 2x)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { brandDir, loadBrand, root } from './brand.mjs';

const brand = loadBrand(process.argv[2]);
const source = path.resolve(root, process.argv[3] ?? brand.iconSource);
const out = brandDir(brand);
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

const { width, height } = await sharp(source).metadata();
if (width !== height || width < 512)
  throw new Error(`O ícone tem de ser quadrado e ter pelo menos 512 px (tem ${width}×${height})`);

const resize = (size) =>
  sharp(source)
    .resize(size, size, { kernel: 'lanczos3', fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();

/** ICO com as imagens em PNG (aceite desde o Windows Vista). */
function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reservado
  header.writeUInt16LE(1, 2); // 1 = ícone
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // 0 = 256
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // sem paleta
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4); // planos
    entry.writeUInt16LE(32, 6); // bits por pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

fs.mkdirSync(out, { recursive: true });

fs.writeFileSync(path.join(out, 'icon.png'), await resize(512));
fs.writeFileSync(path.join(out, 'window.png'), await resize(256));
fs.writeFileSync(path.join(out, 'logo.png'), await resize(112));
const images = [];
for (const size of ICO_SIZES) images.push({ size, data: await resize(size) });
fs.writeFileSync(path.join(out, 'icon.ico'), buildIco(images));

console.log(`Ícones de ${brand.name} gerados a partir de ${path.relative(root, source)}:`);
for (const file of ['icon.png', 'icon.ico', 'window.png', 'logo.png'])
  console.log(`  brands/${brand.id}/${file}  ${(fs.statSync(path.join(out, file)).size / 1024).toFixed(1)} KB`);
