import { originOf } from './server-url';

/**
 * O que fazer quando a página tenta ir para `target`:
 * - `allow`: página do próprio servidor;
 * - `popup`: janela em branco (about:blank) aberta pelo Klasis para imprimir;
 * - `external`: link para fora (email, WhatsApp, sites) → browser do sistema;
 * - `deny`: tudo o resto (file:, javascript:, protocolos desconhecidos).
 */
export type NavigationDecision = 'allow' | 'popup' | 'external' | 'deny';

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

export function decideNavigation(
  target: string,
  serverOrigin: string | null,
): NavigationDecision {
  if (target === 'about:blank' || target === '') return 'popup';
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return 'deny';
  }
  if (serverOrigin && originOf(target) === serverOrigin) return 'allow';
  return EXTERNAL_PROTOCOLS.has(url.protocol) ? 'external' : 'deny';
}
