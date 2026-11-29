// Ecrã de configuração do servidor (página local; fala com a app por window.klasisSetup).
'use strict';

const setup = window.klasisSetup;
const $ = (id) => document.getElementById(id);

function showStatus(kind, text) {
  const box = $('status');
  box.className = `status ${kind}`;
  box.textContent = text;
  box.hidden = !text;
}

function setBusy(busy) {
  for (const button of document.querySelectorAll('button')) button.disabled = busy;
}

async function connect(url) {
  setBusy(true);
  showStatus('info', `A ligar a ${url}…`);
  try {
    const result = await setup.connect(url);
    if (result.ok) showStatus('ok', `Ligado a ${result.url}`);
    else showStatus('error', result.message);
  } catch {
    showStatus('error', 'Não foi possível ligar. Tente de novo.');
  } finally {
    setBusy(false);
  }
}

function serverButton(label, detail, url) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  const name = document.createElement('span');
  name.textContent = label;
  const small = document.createElement('small');
  small.textContent = detail;
  button.append(name, small);
  button.addEventListener('click', () => connect(url));
  item.append(button);
  return item;
}

async function discover() {
  const list = $('found');
  list.replaceChildren();
  $('found-empty').hidden = true;
  $('discover').disabled = true;
  $('discover').textContent = 'A procurar…';
  try {
    const servers = await setup.discover();
    for (const server of servers)
      list.append(
        serverButton(server.name, `${server.url}${server.version ? ` · v${server.version}` : ''}`, server.url),
      );
    $('found-empty').hidden = servers.length > 0;
  } finally {
    $('discover').disabled = false;
    $('discover').textContent = 'Procurar de novo';
  }
}

async function loadPrinters(selected) {
  const select = $('printer');
  try {
    const printers = await setup.listPrinters();
    for (const printer of printers) {
      const option = document.createElement('option');
      option.value = printer.name;
      option.textContent = printer.displayName;
      select.append(option);
    }
  } catch {
    // sem impressoras: fica só a predefinida
  }
  select.value = selected || '';
  select.addEventListener('change', () => setup.setPrinter(select.value));
}

/** Utilizador comum: só a mensagem e "Tentar de novo" (nada de servidores nem endereços). */
function initUserView(state) {
  $('lead').hidden = true;
  $('user-view').hidden = false;
  const waiting = state.reason === 'waiting-local';
  $('spinner').hidden = !waiting;
  $('user-retry').hidden = waiting; // a espera continua sozinha
  showStatus(waiting ? 'info' : 'error', state.message || 'Não foi possível ligar ao servidor da escola.');
  $('user-retry').addEventListener('click', () => {
    $('user-retry').disabled = true;
    $('user-retry').hidden = true;
    $('spinner').hidden = false;
    showStatus('info', 'A ligar ao servidor da escola…');
    setup.retry(); // a app abre o servidor ou volta a mostrar este ecrã
  });
}

async function init() {
  const state = await setup.getState();
  const brand = state.brandName || 'Klasis';
  document.title = `${brand} — Servidor`;
  $('brand-name').textContent = brand;
  $('version').textContent = `${brand} desktop ${state.version}`;

  if (!state.technician) {
    initUserView(state);
    return;
  }

  // ---------------------------------------------------------------- técnico
  $('tech-view').hidden = false;
  if (state.reason === 'first-run') {
    showStatus('info', 'Escolha o servidor da escola para começar.');
  }

  const current = state.currentServer;
  if (state.machineServer) {
    $('machine-server-line').hidden = false;
    $('machine-server').textContent = state.machineServer;
  }
  if (current) {
    $('retry-section').hidden = false;
    $('current-server').textContent = current;
    $('retry').textContent = state.reason === 'settings' ? `Voltar ao ${brand}` : 'Tentar de novo';
    $('retry').addEventListener('click', () => connect(current));
  }

  const recent = state.config.recentServers.filter((url) => url !== current);
  if (recent.length) {
    $('recent-section').hidden = false;
    for (const url of recent) $('recent').append(serverButton(url, 'Ligar', url));
  }

  $('manual-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const url = $('manual-url').value.trim();
    if (url) connect(url);
  });
  $('discover').addEventListener('click', discover);

  await Promise.all([discover(), loadPrinters(state.config.printer)]);
}

init();
