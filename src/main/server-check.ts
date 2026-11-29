import { normalizeServerUrl } from './server-url';
import { BRAND } from './brand';

/** Estado devolvido por `GET /api/v1/system/health` do servidor Klasis. */
export type ServerCheck =
  | { ok: true; url: string; mode: string; version: string }
  | {
      ok: false;
      url: string;
      reason: 'invalid-url' | 'unreachable' | 'timeout' | 'not-klasis' | 'unhealthy';
      message: string;
    };

type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const HEALTH_PATH = '/api/v1/system/health';

/** Verifica se o endereço é um servidor Klasis disponível. */
export async function checkServer(
  input: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<ServerCheck> {
  let url: string;
  try {
    url = normalizeServerUrl(input);
  } catch {
    return {
      ok: false,
      url: input,
      reason: 'invalid-url',
      message: 'O endereço não é válido. Exemplos: servidor-escola, 192.168.1.10',
    };
  }

  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4000);
  try {
    const response = await fetchImpl(`${url}${HEALTH_PATH}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    const body = (await response.json().catch(() => null)) as {
      status?: unknown;
      mode?: unknown;
      version?: unknown;
      message?: unknown;
    } | null;
    if (response.ok && body?.status === 'ok')
      return {
        ok: true,
        url,
        mode: String(body.mode ?? 'desconhecido'),
        version: String(body.version ?? '?'),
      };
    if (response.status === 503)
      return {
        ok: false,
        url,
        reason: 'unhealthy',
        message: 'O servidor respondeu, mas a base de dados está indisponível.',
      };
    return {
      ok: false,
      url,
      reason: 'not-klasis',
      message: `Este endereço responde, mas não é um servidor ${BRAND.name}.`,
    };
  } catch (error) {
    const aborted = (error as { name?: string })?.name === 'AbortError';
    return {
      ok: false,
      url,
      reason: aborted ? 'timeout' : 'unreachable',
      message: aborted
        ? 'O servidor não respondeu a tempo.'
        : 'Não foi possível contactar o servidor. Confirme que está ligado e na mesma rede.',
    };
  } finally {
    clearTimeout(timer);
  }
}
