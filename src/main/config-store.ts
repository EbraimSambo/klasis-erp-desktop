import fs from 'node:fs';
import path from 'node:path';

export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

export interface DesktopConfig {
  /** Servidor em uso (origem, ex.: http://servidor-escola). */
  serverUrl?: string;
  /** Últimos servidores usados, o mais recente primeiro. */
  recentServers: string[];
  /** Impressora para a impressão direta; vazio = a predefinida do Windows. */
  printer?: string;
  window?: WindowState;
}

const MAX_RECENT = 5;

const defaults = (): DesktopConfig => ({ recentServers: [] });

/** Configuração da app em JSON (pasta de dados do utilizador), gravada de forma atómica. */
export class ConfigStore {
  private config: DesktopConfig;

  constructor(private readonly file: string) {
    this.config = this.read();
  }

  get(): DesktopConfig {
    return structuredClone(this.config);
  }

  update(patch: Partial<DesktopConfig>): DesktopConfig {
    this.config = { ...this.config, ...patch };
    this.write();
    return this.get();
  }

  /** Passa a usar `url` e põe-no no topo dos recentes. */
  useServer(url: string): DesktopConfig {
    const recentServers = [url, ...this.config.recentServers.filter((u) => u !== url)].slice(
      0,
      MAX_RECENT,
    );
    return this.update({ serverUrl: url, recentServers });
  }

  private read(): DesktopConfig {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<DesktopConfig>;
      return {
        ...defaults(),
        ...parsed,
        recentServers: Array.isArray(parsed.recentServers)
          ? parsed.recentServers.filter((u): u is string => typeof u === 'string')
          : [],
      };
    } catch {
      // Primeira execução, ou ficheiro estragado: recomeça sem perder a app.
      return defaults();
    }
  }

  private write(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.config, null, 2));
    fs.renameSync(temp, this.file);
  }
}
