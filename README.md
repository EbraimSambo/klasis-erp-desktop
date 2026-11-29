# Klasis desktop

> **White-label.** O mesmo código gera a app de cada marca (Klasis,
> Mensalgest): nome, ícone, atalhos, instalador, `appId` e pasta de dados.
> A marca escolhe-se no build com `APP_BRAND` / `--brand=` (ver
> [Marcas](#marcas)); a interface vem do servidor, que tem a sua própria marca.

App Electron dos PCs da escola. É um "browser dedicado": encontra o servidor
local da escola na rede e abre-o numa janela, sem barra de endereços. A
interface vem do próprio servidor, por isso atualizar a escola é atualizar o
servidor. A app só muda quando muda o invólucro (descoberta, impressão, menus).

```
PC (Klasis desktop) ──LAN──► servidor da escola (KlasisWeb :80 → KlasisAPI → PostgreSQL)
        ▲                              │
        └──── mDNS _klasis._tcp ───────┘  (a API anuncia-se em APP_MODE=local)
```

## O que faz

- **O utilizador nunca escolhe o servidor.** Ao arrancar, a app procura-o
  sozinha, por esta ordem:
  1. servidor configurado: escolhido pelo técnico nesta conta ou definido na
     instalação (`/SERVER=`, ver abaixo);
  2. **escola com um só PC**: o servidor instalado neste computador. Lê a porta
     de `%ProgramData%\Klasis\config\install.json` (gravado pelo instalador do
     servidor) e experimenta `http://127.0.0.1:<porta>` e depois
     `http://127.0.0.1`. Funciona sem rede;
  3. **um único servidor na rede** (mDNS `_klasis._tcp`, anunciado pela API em
     `APP_MODE=local`): liga-se a ele. Com vários, a escolha fica para o técnico.

  O endereço encontrado fica guardado. Cada endereço é validado em
  `GET /api/v1/system/health` antes de se usar.
- **Servidor em baixo**: o utilizador vê só uma mensagem e **Tentar de novo**
  (sem listas nem endereços).
  - Servidor neste PC (logo após ligar o computador): "A aguardar que o Klasis
    arranque neste computador…"; abre sozinho quando responder (até 3 min).
  - Servidor na rede: antes do erro, procura de novo na rede (o servidor pode
    ter mudado de IP); se houver um só, passa a usá-lo.
- **Ligação perdida** a meio do trabalho: volta ao ecrã com "Tentar de novo".
- **Segurança**: `contextIsolation`, `sandbox`, sem `nodeIntegration`. A janela
  só navega no servidor escolhido; links externos (email, WhatsApp) abrem no
  browser do sistema; `file:`/`javascript:` são bloqueados; nenhuma permissão
  (câmara, localização…) é concedida. As páginas do servidor não conseguem
  mudar de servidor: os canais de configuração só respondem ao ecrã local.
- **Impressão**: o `window.print()` do Klasis abre o diálogo nativo (as janelas
  `about:blank` de impressão abrem dentro da app). Para impressão direta, as
  páginas têm `window.klasisDesktop.print({ silent: true })` com a impressora
  configurada, e `listPrinters()`.
- **Auditoria**: o client envia `X-Client: desktop/<versão>` (de
  `window.klasisDesktop.clientId`), e o user-agent leva `KlasisDesktop/<versão>`.
- **Atualizações automáticas** (electron-updater, servidor HTTP genérico) na
  app instalada, quando o build tem `publish` configurado.
- Uma só instância; tamanho e posição da janela memorizados; menu em português.

## Configuração do servidor (técnico)

O ecrã completo (servidores na rede, endereço manual, recentes, impressora)
só aparece ao técnico:

- na **primeira execução**, quando a app não encontra o servidor sozinha
  (nenhum ou vários na rede);
- com o atalho **Ctrl+Alt+Shift+S**, em qualquer ecrã. Não está no menu.

**Definir o servidor na instalação** (todas as contas do Windows deste PC):

```bat
klasis-desktop-<versão>-setup.exe /SERVER=192.168.1.10
klasis-desktop-<versão>-setup.exe /S /SERVER=http://servidor-escola:8080   :: silencioso
```

Grava `%ProgramData%\Klasis\desktop.json` (`{ "serverUrl": "..." }`), que
só um administrador pode alterar. No Linux: `/etc/klasis/desktop.json`, à mão.
Uma atualização sem `/SERVER=` mantém o ficheiro; a desinstalação não o apaga.

Prioridade: servidor escolhido pelo técnico **nesta conta** (pelo atalho) →
`desktop.json` → deteção automática. Para voltar a usar o `desktop.json` numa
conta, apagar `serverUrl` de `%APPDATA%\Klasis\config.json`.

## Desenvolvimento

```bash
pnpm install          # descarrega o binário do Electron (~100 MB)
pnpm dev              # modo de desenvolvimento (watch + reinício automático)
pnpm start            # compila uma vez e abre a app
pnpm test             # testes da lógica (URL, health, navegação, config, mDNS)
pnpm typecheck
```

O `pnpm-workspace.yaml` tem de permitir o script de instalação do Electron
(`allowBuilds` → `electron: true`); com `false` o pnpm não descarrega o binário
e a app não abre. Se já instalou com `false`: `node node_modules/electron/install.js`.

### Modo dev (`pnpm dev`)

Antes, arrancar a API (`klasis-web-server`, `pnpm start:dev`, :5000) e o client
(`klasis-erp-web-client`, `pnpm dev`, :3001).

- `tsc --watch` em `src/`; cada compilação sem erros reinicia o Electron.
- Alterações em `src/renderer/` são copiadas para `dist/` e reiniciam o Electron.
- Fechar a janela ou Ctrl+C termina o modo dev.
- Configuração e registos à parte, em `~/.config/Klasis Dev/`
  (`%APPDATA%\Klasis Dev\`): não mexe na app instalada.
- Menu **Ver → Ferramentas de programador** disponível.

| Variável | Efeito (só fora da app instalada) |
|---|---|
| `KLASIS_SERVER_URL=http://localhost:3001` | abre logo esse servidor, ignorando o guardado |
| `KLASIS_DEVTOOLS=1` | abre as ferramentas de programador ao arrancar |
| `APP_BRAND=mensalgest` | marca da app (vazio = klasis) |

```bash
KLASIS_SERVER_URL=http://localhost:3001 KLASIS_DEVTOOLS=1 pnpm dev
```

Sem boa rede: `ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install` instala tudo menos o
binário; compila e testa, mas não abre a app. Para o binário depois:
`node node_modules/electron/install.js`.

Configuração da app: `%APPDATA%\<Marca>\config.json` (Windows) ou
`~/.config/<Marca>/config.json` (ex.: `Klasis`, `Mensalgest`); registo em
`logs/main.log` na mesma pasta.

## Estrutura

| Ficheiro | Papel |
|---|---|
| `src/main/main.ts` | ciclo de vida, janela, navegação, IPC, menu, atualizações |
| `src/main/server-url.ts` | normaliza o endereço escrito pela pessoa |
| `src/main/server-check.ts` | verifica o `/api/v1/system/health` |
| `src/main/navigation.ts` | decide: dentro da app, popup, browser externo ou bloquear |
| `src/main/discovery.ts` | procura servidores por mDNS |
| `src/main/local-server.ts` | deteta o servidor instalado neste PC (escola com um só PC) |
| `src/main/machine-config.ts` | servidor definido na instalação (`desktop.json`) |
| `build/installer.nsh` | parâmetro `/SERVER=` do instalador |
| `src/main/brand.ts` | marca desta app (lida de `dist/brand.json`) |
| `brands.json`, `brands/<id>/` | marcas: nome, appId, cores e ícones |
| `scripts/brand.mjs` | escolhe a marca e grava os seus ficheiros em `dist/` |
| `electron-builder.config.mjs` | empacotamento, por marca |
| `src/main/config-store.ts` | configuração em JSON, gravada de forma atómica |
| `src/preload/preload.ts` | `window.klasisDesktop` (sempre) e `window.klasisSetup` (só no ecrã local) |
| `src/renderer/setup.*` | ecrã de configuração do servidor |

## Marcas

Cada marca é um item em `brands.json` (nome, `appId`, prefixo dos ficheiros,
cores do ecrã de configuração, ícone de origem) e os ícones em `brands/<id>/`.

| Fica com a marca | Fica igual em todas (técnico, partilhado com o servidor) |
|---|---|
| nome da janela, menus, "Sobre", ecrã de configuração e as suas cores | mDNS `_klasis._tcp`, `/api/v1/system/health` |
| `.exe`, atalhos, instalador, ícones, `appId` (instalam-se lado a lado) | `%ProgramData%\Klasis\` (`desktop.json`, `install.json`) |
| pasta de dados `%APPDATA%\<Marca>` | `window.klasisDesktop`, user-agent `KlasisDesktop/<versão>` |

Nova marca: item em `brands.json` → `pnpm icons <id>` → `pnpm dist:win --brand=<id>`.

### Ícones

Gerados a partir do ícone da marca no client (`iconSource` em `brands.json`):

```bash
pnpm icons                       # klasis (ou APP_BRAND)
pnpm icons mensalgest
node scripts/make-icons.mjs mensalgest <outro.png>
```

| Ficheiro em `brands/<id>/` | Uso |
|---|---|
| `icon.ico` (16–256 px) | `.exe`, atalhos, instalador e desinstalador (Windows) |
| `icon.png` (512 px) | AppImage e .deb (Linux) |
| `window.png` (256 px) | ícone da janela em execução (Linux) |
| `logo.png` | logótipo do ecrã de configuração |

## Empacotar

Um instalador por marca, em `release/<marca>/`:

```bash
pnpm dist:win                          # release/klasis/klasis-desktop-<versão>-setup.exe
pnpm dist:win --brand=mensalgest       # release/mensalgest/mensalgest-desktop-<versão>-setup.exe
pnpm dist:linux --brand=mensalgest     # AppImage (e .deb, se a marca tiver "homepage")
pnpm dist:linux --dir                  # só a pasta, sem instalador (para testar)
```

O `.deb` exige a página do projeto: preencher `homepage` da marca em
`brands.json`; vazio, o Linux gera só a AppImage.

Com atualizações automáticas, uma pasta HTTP **por marca** (cada uma tem o
seu `latest.yml`):

```bash
pnpm dist:win --brand=mensalgest -- \
  -c.publish.provider=generic -c.publish.url=https://updates.exemplo.ao/mensalgest
```

## Pendente

- Binário do Electron por descarregar nesta máquina: a app ainda não foi
  aberta nem empacotada; só a lógica tem testes (16) e o mDNS foi testado contra
  o anunciador real da API.
- Assinatura de código do instalador (aviso do SmartScreen).
- Usar `klasisDesktop.print({ silent: true })` nos ecrãs de recibos do client
  (hoje usam `window.print()`, que funciona com diálogo).
