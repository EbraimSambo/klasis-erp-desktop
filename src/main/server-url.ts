/**
 * Endereço do servidor da escola, como a pessoa o escreve ("servidor",
 * "192.168.1.10:8080", "http://servidor/") → origem normalizada
 * ("http://servidor", "http://192.168.1.10:8080").
 */
export class InvalidServerUrlError extends Error {
  constructor(input: string) {
    super(`Endereço inválido: "${input}"`);
    this.name = 'InvalidServerUrlError';
  }
}

export function normalizeServerUrl(input: string): string {
  const text = input.trim();
  if (!text) throw new InvalidServerUrlError(input);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new InvalidServerUrlError(input);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new InvalidServerUrlError(input);
  if (!url.hostname || url.username || url.password)
    throw new InvalidServerUrlError(input);
  // Só a origem: a app abre sempre a raiz do servidor.
  return url.origin;
}

export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.origin === 'null' ? null : parsed.origin;
  } catch {
    return null;
  }
}
