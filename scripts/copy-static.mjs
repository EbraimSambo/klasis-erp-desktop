// Copia os ficheiros estáticos do ecrã de configuração (html/css/js) e os da
// marca (APP_BRAND, ver scripts/brand.mjs) para dist/.
import { copyStatic, loadBrand } from './brand.mjs';

const brand = loadBrand();
copyStatic(brand);
console.log(`Marca: ${brand.name}`);
