// Empacotamento da app desktop (electron-builder), por marca (APP_BRAND).
//
//   pnpm dist:win                       # Klasis
//   pnpm dist:win --brand=mensalgest    # Mensalgest (instalador próprio)
//
// Release com atualizações automáticas (pasta servida por HTTP com os ficheiros
// gerados em release/<marca>/: *.exe, latest.yml, ...), uma pasta por marca:
//   pnpm dist:win --brand=mensalgest -- \
//     -c.publish.provider=generic -c.publish.url=https://updates.exemplo.ao/mensalgest
// Sem publish, a app instala-se e funciona; só não se atualiza sozinha.
import { loadBrand } from './scripts/brand.mjs';

const brand = loadBrand();
const icons = `brands/${brand.id}`;
// O .deb exige a página do projeto: sem `homepage` em brands.json, só AppImage.
const linuxTargets = brand.homepage ? ['AppImage', 'deb'] : ['AppImage'];
if (!brand.homepage)
  console.warn(`[${brand.id}] sem "homepage" em brands.json: o .deb não é gerado (só AppImage).`);

/** @type {import('electron-builder').Configuration} */
export default {
  appId: brand.appId,
  productName: brand.name,
  copyright: brand.name,
  // A app instalada usa productName para o nome e para a pasta de dados
  // (%APPDATA%\<marca>).
  extraMetadata: {
    productName: brand.name,
    description: brand.description,
    author: brand.name,
    ...(brand.homepage ? { homepage: brand.homepage } : {}),
    // Linux: associa a janela em execução ao atalho .desktop desta marca.
    desktopName: `${brand.artifactPrefix}.desktop`,
  },
  directories: {
    output: `release/${brand.id}`,
    buildResources: 'build',
  },
  files: ['package.json', 'dist/**', '!dist/test/**', '!**/*.map'],
  asar: true,

  win: {
    target: 'nsis',
    icon: `${icons}/icon.ico`,
    artifactName: `${brand.artifactPrefix}-\${version}-setup.\${ext}`,
    // Gravar o ícone e os metadados no .exe (rcedit) precisa de Windows (ou
    // Wine). Fora do Windows salta-se: o instalador funciona igual, mas o .exe
    // da app fica com o ícone do Electron.
    signAndEditExecutable: process.platform === 'win32',
  },
  nsis: {
    oneClick: false,
    perMachine: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: 'always',
    createStartMenuShortcut: true,
    shortcutName: brand.name,
    installerIcon: `${icons}/icon.ico`,
    uninstallerIcon: `${icons}/icon.ico`,
    language: '2070', // Português (Portugal)
    installerLanguages: ['pt_PT'],
    deleteAppDataOnUninstall: false,
    // /SERVER=<endereço>: servidor da escola para todas as contas (ver build/installer.nsh).
    include: 'build/installer.nsh',
  },

  linux: {
    target: linuxTargets,
    syncDesktopName: true,
    category: 'Office',
    icon: `${icons}/icon.png`,
    artifactName: `${brand.artifactPrefix}-\${version}.\${ext}`,
    maintainer: brand.name,
    executableName: brand.artifactPrefix,
  },

  publish: null,
};
