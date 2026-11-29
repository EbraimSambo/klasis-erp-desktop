import { isIPv4 } from 'node:net';

/** Tipo mDNS anunciado pela API do servidor local (`_klasis._tcp`). */
export const MDNS_TYPE = 'klasis';

export interface DiscoveredServer {
  name: string;
  url: string;
  host: string;
  version?: string;
}

/** O mínimo do bonjour-service que se usa (permite testar sem rede). */
export interface MdnsService {
  name: string;
  host: string;
  port: number;
  addresses?: string[];
  txt?: Record<string, unknown>;
}
export interface MdnsBrowser {
  stop(): void;
}
export interface MdnsClient {
  find(options: { type: string }, onUp: (service: MdnsService) => void): MdnsBrowser;
  destroy(): void;
}

export function serviceToServer(service: MdnsService): DiscoveredServer | null {
  // IPv4 primeiro: os nomes .local nem sempre resolvem no Windows.
  const address = service.addresses?.find((a) => isIPv4(a)) ?? service.host;
  if (!address || !service.port) return null;
  const port = service.port === 80 ? '' : `:${service.port}`;
  const version = service.txt?.version;
  return {
    name: service.name,
    url: `http://${address}${port}`,
    host: service.host,
    ...(typeof version === 'string' ? { version } : {}),
  };
}

/** Procura servidores Klasis na rede local durante `timeoutMs`. */
export function discoverServers(
  createClient: () => MdnsClient,
  timeoutMs = 3000,
): Promise<DiscoveredServer[]> {
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredServer>();
    let client: MdnsClient;
    let browser: MdnsBrowser | undefined;
    try {
      client = createClient();
      browser = client.find({ type: MDNS_TYPE }, (service) => {
        const server = serviceToServer(service);
        if (server) found.set(server.url, server);
      });
    } catch {
      resolve([]);
      return;
    }
    setTimeout(() => {
      try {
        browser?.stop();
        client.destroy();
      } finally {
        resolve([...found.values()].sort((a, b) => a.name.localeCompare(b.name)));
      }
    }, timeoutMs);
  });
}
