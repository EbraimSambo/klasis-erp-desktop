// Marca desta app (white-label), gravada em dist/brand.json no build
// (scripts/brand.mjs, a partir de APP_BRAND). Só muda o que a pessoa vê:
// nome da janela, menus, ecrã de configuração e pasta de dados. Os nomes
// técnicos partilhados com o servidor (mDNS `_klasis._tcp`,
// %ProgramData%\Klasis, window.klasisDesktop) ficam iguais em todas as marcas.
import fs from 'node:fs';
import path from 'node:path';

export type Brand = { id: string; name: string };

export const DEFAULT_BRAND: Brand = { id: 'klasis', name: 'Klasis' };

export function parseBrand(raw: string | null): Brand {
  if (!raw) return DEFAULT_BRAND;
  try {
    const data = JSON.parse(raw) as Partial<Brand>;
    if (typeof data.id === 'string' && data.id && typeof data.name === 'string' && data.name)
      return { id: data.id, name: data.name };
  } catch {
    // ficheiro estragado: fica a marca por omissão
  }
  return DEFAULT_BRAND;
}

function readBrandFile(): string | null {
  try {
    return fs.readFileSync(path.join(__dirname, '..', 'brand.json'), 'utf8');
  } catch {
    return null;
  }
}

export const BRAND: Brand = parseBrand(readBrandFile());
