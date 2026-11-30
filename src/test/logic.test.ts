import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULT_BRAND, parseBrand } from '../main/brand';
import { ConfigStore } from '../main/config-store';
import { discoverServers, serviceToServer, type MdnsClient } from '../main/discovery';
import {
  findLocalServer,
  installInfoPath,
  isLoopback,
  localServerCandidates,
} from '../main/local-server';
import { machineConfigPath, readMachineConfig } from '../main/machine-config';
import { decideNavigation } from '../main/navigation';
import { checkServer } from '../main/server-check';
import { InvalidServerUrlError, normalizeServerUrl } from '../main/server-url';

describe('normalizeServerUrl', () => {
  it('accepts what people type', () => {
    assert.equal(normalizeServerUrl('servidor-escola'), 'http://servidor-escola');
    assert.equal(normalizeServerUrl(' 192.168.1.10:8080/ '), 'http://192.168.1.10:8080');
    assert.equal(normalizeServerUrl('http://servidor/auth?x=1'), 'http://servidor');
    assert.equal(normalizeServerUrl('https://klasis.escola.ao'), 'https://klasis.escola.ao');
    assert.equal(normalizeServerUrl('http://servidor:80'), 'http://servidor');
  });

  it('rejects anything that is not a plain http(s) server', () => {
    for (const bad of ['', '   ', 'file:///etc/passwd', 'javascript:alert(1)', 'http://user:pw@servidor', 'ftp://x'])
      assert.throws(() => normalizeServerUrl(bad), InvalidServerUrlError, bad);
  });
});

describe('decideNavigation', () => {
  const server = 'http://192.168.1.10';
  it('keeps the school server inside the app', () => {
    assert.equal(decideNavigation('http://192.168.1.10/students?page=2', server), 'allow');
  });
  it('allows blank print windows', () => {
    assert.equal(decideNavigation('about:blank', server), 'popup');
    assert.equal(decideNavigation('', server), 'popup');
  });
  it('sends other sites and mail links to the system browser', () => {
    assert.equal(decideNavigation('https://wa.me/244900000000', server), 'external');
    assert.equal(decideNavigation('mailto:suporte@klasis.ao', server), 'external');
    assert.equal(decideNavigation('http://192.168.1.10:8080/', server), 'external');
  });
  it('blocks dangerous schemes', () => {
    assert.equal(decideNavigation('file:///C:/Windows/system.ini', server), 'deny');
    assert.equal(decideNavigation('javascript:alert(1)', server), 'deny');
    assert.equal(decideNavigation('not a url', server), 'deny');
  });
  it('without a server nothing remote is allowed in the app', () => {
    assert.equal(decideNavigation('http://192.168.1.10/', null), 'external');
  });
});

describe('checkServer', () => {
  const respond = (status: number, body: unknown) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });

  it('recognises a healthy Klasis server', async () => {
    let called = '';
    const result = await checkServer('servidor', {
      fetchImpl: async (url) => {
        called = url;
        return respond(200, { status: 'ok', mode: 'local', version: '0.0.1' })();
      },
    });
    assert.equal(called, 'http://servidor/api/v1/system/health');
    assert.deepEqual(result, { ok: true, url: 'http://servidor', mode: 'local', version: '0.0.1' });
  });

  it('explains each failure', async () => {
    const reasonFor = async (fetchImpl: Parameters<typeof checkServer>[1] extends infer O
      ? O extends { fetchImpl?: infer F } ? F : never : never) => {
      const result = await checkServer('servidor', { fetchImpl });
      assert.equal(result.ok, false);
      return result.ok ? null : result.reason;
    };
    assert.equal(await reasonFor(respond(503, { message: 'Base de dados indisponível' })), 'unhealthy');
    assert.equal(await reasonFor(respond(404, { message: 'Not Found' })), 'not-klasis');
    assert.equal(await reasonFor(respond(200, '<html>')), 'not-klasis');
    assert.equal(
      await reasonFor(async () => {
        throw new TypeError('fetch failed');
      }),
      'unreachable',
    );
    const invalid = await checkServer('file:///x');
    assert.equal(invalid.ok ? null : invalid.reason, 'invalid-url');
  });

  it('gives up after the timeout', async () => {
    const result = await checkServer('servidor', {
      timeoutMs: 20,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          ),
        ),
    });
    assert.equal(result.ok ? null : result.reason, 'timeout');
  });
});

describe('ConfigStore', () => {
  const tempFile = () =>
    path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klasis-desktop-')), 'config.json');

  it('remembers the server and the recent ones', () => {
    const file = tempFile();
    const store = new ConfigStore(file);
    assert.deepEqual(store.get(), { recentServers: [] });
    store.useServer('http://a');
    store.useServer('http://b');
    store.useServer('http://a');
    const again = new ConfigStore(file).get();
    assert.equal(again.serverUrl, 'http://a');
    assert.deepEqual(again.recentServers, ['http://a', 'http://b']);
  });

  it('keeps at most five recent servers', () => {
    const store = new ConfigStore(tempFile());
    for (let i = 0; i < 8; i++) store.useServer(`http://s${i}`);
    assert.equal(store.get().recentServers.length, 5);
    assert.equal(store.get().recentServers[0], 'http://s7');
  });

  it('survives a corrupted file', () => {
    const file = tempFile();
    fs.writeFileSync(file, '{ estragado');
    assert.deepEqual(new ConfigStore(file).get(), { recentServers: [] });
  });
});

describe('discovery', () => {
  it('prefers IPv4 and omits port 80', () => {
    assert.deepEqual(
      serviceToServer({
        name: 'Klasis SERVIDOR',
        host: 'SERVIDOR.local',
        port: 80,
        addresses: ['fe80::1', '192.168.1.10'],
        txt: { version: '0.0.1' },
      }),
      { name: 'Klasis SERVIDOR', url: 'http://192.168.1.10', host: 'SERVIDOR.local', version: '0.0.1' },
    );
    assert.equal(
      serviceToServer({ name: 'x', host: 'pc.local', port: 8080, addresses: [] })?.url,
      'http://pc.local:8080',
    );
  });

  it('collects unique servers and cleans up', async () => {
    let stopped = false;
    let destroyed = false;
    let requestedType = '';
    const client: MdnsClient = {
      find(options, onUp) {
        requestedType = options.type;
        onUp({ name: 'B', host: 'b.local', port: 80, addresses: ['10.0.0.2'] });
        onUp({ name: 'A', host: 'a.local', port: 80, addresses: ['10.0.0.1'] });
        onUp({ name: 'A', host: 'a.local', port: 80, addresses: ['10.0.0.1'] });
        return { stop: () => (stopped = true) };
      },
      destroy: () => (destroyed = true),
    };
    const servers = await discoverServers(() => client, 10);
    assert.equal(requestedType, 'klasis');
    assert.deepEqual(servers.map((s) => s.name), ['A', 'B']);
    assert.ok(stopped && destroyed);
  });

  it('returns nothing when mDNS is unavailable', async () => {
    const servers = await discoverServers(() => {
      throw new Error('sem multicast');
    }, 10);
    assert.deepEqual(servers, []);
  });
});

describe('servidor neste computador', () => {
  const env = { ProgramData: 'C:\\ProgramData' };
  const noFile = () => {
    throw new Error('ENOENT');
  };

  it('procura o install.json só no Windows', () => {
    assert.equal(installInfoPath(env, 'win32'), 'C:\\ProgramData\\Klasis\\config\\install.json');
    assert.equal(installInfoPath(env, 'linux'), null);
  });

  it('usa a porta do install.json e depois a 80', () => {
    const read = () => '\uFEFF{ "webPort": 8080, "url": "http://ESCOLA:8080" }';
    assert.deepEqual(localServerCandidates(read, env, 'win32'), [
      'http://127.0.0.1:8080',
      'http://127.0.0.1',
    ]);
    assert.deepEqual(localServerCandidates(() => '{"webPort":80}', env, 'win32'), ['http://127.0.0.1']);
  });

  it('lê publicPort do instalador atual (antes de webPort)', () => {
    const read = () => '{ "publicPort": 5000, "apiPort": 5000, "dbPort": 5433 }';
    assert.deepEqual(localServerCandidates(read, env, 'win32'), [
      'http://127.0.0.1:5000',
      'http://127.0.0.1',
    ]);
    const both = () => '{ "publicPort": 80, "webPort": 8080 }';
    assert.deepEqual(localServerCandidates(both, env, 'win32'), ['http://127.0.0.1']);
  });

  it('sem servidor instalado (ou ficheiro inválido) só experimenta a 80', () => {
    assert.deepEqual(localServerCandidates(noFile, env, 'win32'), ['http://127.0.0.1']);
    assert.deepEqual(localServerCandidates(() => 'lixo', env, 'win32'), ['http://127.0.0.1']);
    assert.deepEqual(localServerCandidates(() => '{"webPort":99999}', env, 'win32'), ['http://127.0.0.1']);
    assert.deepEqual(localServerCandidates(noFile, {}, 'linux'), ['http://127.0.0.1']);
  });

  it('devolve o primeiro que responde', async () => {
    const tried: string[] = [];
    const found = await findLocalServer(['http://127.0.0.1:8080', 'http://127.0.0.1'], async (url) => {
      tried.push(url);
      return url.endsWith(':8080')
        ? { ok: false, url, reason: 'unreachable', message: '' }
        : { ok: true, url, mode: 'local', version: '1' };
    });
    assert.equal(found, 'http://127.0.0.1');
    assert.deepEqual(tried, ['http://127.0.0.1:8080', 'http://127.0.0.1']);
  });

  it('nenhum responde → null', async () => {
    const found = await findLocalServer(['http://127.0.0.1'], async (url) => ({
      ok: false,
      url,
      reason: 'unreachable',
      message: '',
    }));
    assert.equal(found, null);
  });

  it('isLoopback', () => {
    assert.equal(isLoopback('http://127.0.0.1'), true);
    assert.equal(isLoopback('http://localhost:3001'), true);
    assert.equal(isLoopback('http://[::1]:80'), true);
    assert.equal(isLoopback('http://192.168.1.10'), false);
    assert.equal(isLoopback('http://servidor-escola'), false);
    assert.equal(isLoopback('lixo'), false);
  });
});

describe('configuração do computador (técnico)', () => {
  const env = { ProgramData: 'C:\\ProgramData' };

  it('caminho por sistema', () => {
    assert.equal(machineConfigPath(env, 'win32'), 'C:\\ProgramData\\Klasis\\desktop.json');
    assert.equal(machineConfigPath({}, 'linux'), '/etc/klasis/desktop.json');
  });

  it('lê e normaliza o servidor (com BOM, como o PowerShell/NSIS podem gravar)', () => {
    const read = () => '\uFEFF{ "serverUrl": "192.168.1.10" }';
    assert.deepEqual(readMachineConfig(read, env, 'win32'), { serverUrl: 'http://192.168.1.10' });
  });

  it('sem ficheiro → {} sem erro', () => {
    const errors: string[] = [];
    const config = readMachineConfig(
      () => {
        throw new Error('ENOENT');
      },
      env,
      'win32',
      (m) => errors.push(m),
    );
    assert.deepEqual(config, {});
    assert.deepEqual(errors, []);
  });

  it('inválido → {} e regista o erro', () => {
    for (const text of ['lixo', '{"serverUrl":"ftp://x"}']) {
      const errors: string[] = [];
      assert.deepEqual(readMachineConfig(() => text, env, 'win32', (m) => errors.push(m)), {});
      assert.equal(errors.length, 1);
    }
    assert.deepEqual(readMachineConfig(() => '{"serverUrl":""}', env, 'win32'), {});
  });
});

describe('parseBrand', () => {
  it('reads the brand written by the build', () => {
    assert.deepEqual(parseBrand('{"id":"mensalgest","name":"Mensalgest"}'), {
      id: 'mensalgest',
      name: 'Mensalgest',
    });
  });

  it('falls back to Klasis when the file is missing or broken', () => {
    assert.deepEqual(parseBrand(null), DEFAULT_BRAND);
    assert.deepEqual(parseBrand('{oops'), DEFAULT_BRAND);
    assert.deepEqual(parseBrand('{"id":"x"}'), DEFAULT_BRAND);
  });
});
