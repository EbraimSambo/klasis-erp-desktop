// Servidor Klasis instalado neste mesmo computador (escolas com um só PC).
//
// O instalador do servidor (klasis-web-server/installer) grava
// %ProgramData%\Klasis\config\install.json com a porta pública (publicPort). Usa-se sempre
// 127.0.0.1: funciona sem rede e sem depender do nome do computador.
import path from 'node:path';
import { checkServer, type ServerCheck } from './server-check';

export const LOCAL_HOST = '127.0.0.1';

type ReadFile = (file: string) => string;

/** Caminho do install.json do servidor (só Windows; noutros sistemas não há instalador). */
export function installInfoPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  if (platform !== 'win32') return null;
  const programData = env.ProgramData || env.PROGRAMDATA || 'C:\\ProgramData';
  return path.win32.join(programData, 'Klasis', 'config', 'install.json');
}

function urlForPort(port: number): string {
  return port === 80 ? `http://${LOCAL_HOST}` : `http://${LOCAL_HOST}:${port}`;
}

/** Endereços a experimentar, por ordem: a porta do install.json e depois a 80. */
export function localServerCandidates(
  readFile: ReadFile,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const candidates: string[] = [];
  const file = installInfoPath(env, platform);
  if (file) {
    try {
      const info = JSON.parse(readFile(file).replace(/^\uFEFF/, '')) as {
        publicPort?: unknown;
        webPort?: unknown;
      };
      // publicPort: porta exposta pelo instalador atual (web, ou API sem web).
      // webPort: nome usado por vers\u00F5es anteriores do instalador.
      const port = Number(info.publicPort ?? info.webPort);
      if (Number.isInteger(port) && port >= 1 && port <= 65535) candidates.push(urlForPort(port));
    } catch {
      // sem servidor instalado (ou ficheiro ilegível): só a porta 80
    }
  }
  const fallback = urlForPort(80);
  if (!candidates.includes(fallback)) candidates.push(fallback);
  return candidates;
}

/** O servidor deste computador, se estiver instalado e a responder. */
export async function findLocalServer(
  candidates: string[],
  check: (url: string) => Promise<ServerCheck> = (url) => checkServer(url, { timeoutMs: 1500 }),
): Promise<string | null> {
  for (const url of candidates) {
    const result = await check(url);
    if (result.ok) return result.url;
  }
  return null;
}

/** O endereço aponta para este computador? */
export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '[::1]' || /^127\./.test(host);
  } catch {
    return false;
  }
}
