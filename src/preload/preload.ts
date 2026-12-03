// Ponte entre as páginas e a app (sandbox: só pode importar "electron").
//
// - `window.klasisDesktop`: em todas as páginas (também as do servidor). Só
//   versão, impressão e abrir o ecrã de servidor.
// - `window.klasisSetup`: só no ecrã local de configuração (file:). Escolher e
//   testar o servidor. O processo principal confirma sempre quem pede.
import { contextBridge, ipcRenderer } from 'electron';

const version: string = ipcRenderer.sendSync('app:version');

contextBridge.exposeInMainWorld('klasisDesktop', {
  isDesktop: true,
  version,
  /** Cabeçalho X-Client para a auditoria da API. */
  clientId: `desktop/${version}`,
  listPrinters: () => ipcRenderer.invoke('app:list-printers'),
  /** Imprime a página atual; `silent` usa a impressora configurada sem diálogo. */
  print: (options?: { silent?: boolean; printer?: string }) =>
    ipcRenderer.invoke('app:print', options ?? {}),
  /** Imprime um documento HTML (factura, talão) sem passar por um iframe. */
  printHtml: (
    html: string,
    options?: { silent?: boolean; printer?: string; receiptWidthMm?: number },
  ) => ipcRenderer.invoke('app:print-html', String(html), options ?? {}),
  openServerSettings: () => ipcRenderer.send('app:open-settings'),
});

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('klasisSetup', {
    getState: () => ipcRenderer.invoke('setup:get-state'),
    /** Repete o arranque (servidor configurado, este PC, rede). */
    retry: () => ipcRenderer.send('setup:retry'),
    discover: () => ipcRenderer.invoke('setup:discover'),
    check: (url: string) => ipcRenderer.invoke('setup:check', url),
    connect: (url: string) => ipcRenderer.invoke('setup:connect', url),
    listPrinters: () => ipcRenderer.invoke('setup:list-printers'),
    setPrinter: (name: string) => ipcRenderer.invoke('setup:set-printer', name),
  });
}
