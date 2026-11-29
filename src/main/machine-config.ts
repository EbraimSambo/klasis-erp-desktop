// Configuração do computador (todas as contas do Windows), definida pelo técnico.
//
// O instalador grava-a com `klasis-desktop-setup.exe /SERVER=192.168.1.10`
// (ver build/installer.nsh). Fica numa pasta do sistema, só alterável por um
// administrador: o utilizador comum não a muda.
//
//   Windows: %ProgramData%\Klasis\desktop.json
//   Linux:   /etc/klasis/desktop.json
//
//   { "serverUrl": "http://192.168.1.10" }
import path from 'node:path';
import { normalizeServerUrl } from './server-url';

export interface MachineConfig {
  /** Servidor por omissão deste computador (origem normalizada). */
  serverUrl?: string;
}

type ReadFile = (file: string) => string;

export function machineConfigPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const programData = env.ProgramData || env.PROGRAMDATA || 'C:\\ProgramData';
    return path.win32.join(programData, 'Klasis', 'desktop.json');
  }
  return '/etc/klasis/desktop.json';
}

/** Lê a configuração do computador; ausente ou inválida → {} (a app segue sem ela). */
export function readMachineConfig(
  readFile: ReadFile,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  onError: (message: string) => void = () => undefined,
): MachineConfig {
  const file = machineConfigPath(env, platform);
  let text: string;
  try {
    text = readFile(file);
  } catch {
    return {}; // não instalada com /SERVER=: normal
  }
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, '')) as { serverUrl?: unknown };
    if (typeof parsed.serverUrl !== 'string' || !parsed.serverUrl.trim()) return {};
    return { serverUrl: normalizeServerUrl(parsed.serverUrl) };
  } catch (error) {
    onError(`Configuração do computador inválida (${file}): ${(error as Error).message}`);
    return {};
  }
}
