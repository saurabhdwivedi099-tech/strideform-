import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from './lib/api.mjs';
import { createStore } from './lib/store.mjs';

const appDirectory = dirname(fileURLToPath(import.meta.url));
const dataPath = process.env.STRIDEFORM_DB || join(appDirectory, 'storage', 'strideform.sqlite');
const databaseFile = dataPath === ':memory:' ? dataPath : resolve(dataPath);
const instance = createHash('sha256').update(appDirectory + '\n' + databaseFile).digest('hex').slice(0, 24);
const portPreference = Number(process.env.PORT || 4173);
const openAtLaunch = process.argv.includes('--open');
const host = '127.0.0.1';
const maxBodySize = 64 * 1024;

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/data.js', ['data.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/data.css', ['data.css', 'text/css; charset=utf-8']]
]);

function createAdapter(database) {
  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      function bound(args) {
        return {
          bind: (...values) => bound(values),
          all: async () => ({ results: statement.all(...args) }),
          run: async () => ({ meta: { changes: Number(statement.run(...args).changes) } })
        };
      }
      return bound([]);
    }
  };
}

function fail(status, message) {
  return Response.json({ error: message }, { status });
}

async function requestBody(incoming) {
  if (Number(incoming.headers['content-length']) > maxBodySize) {
    incoming.resume();
    return null;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodySize) {
      incoming.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function route(incoming, store) {
  const port = incoming.socket.localPort;
  const authority = incoming.headers.host;
  const method = incoming.method;
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(authority)) return fail(403, 'Use the local app address.');
  const origin = 'http://' + authority;
  if (!incoming.url.startsWith('/') || incoming.url.startsWith('//')) return fail(400, 'Invalid request address.');
  const url = new URL(incoming.url, origin);
  if (url.origin !== origin) return fail(400, 'Invalid request address.');
  const readOnly = method === 'GET' || method === 'HEAD';
  if (!readOnly && ((incoming.headers.origin && incoming.headers.origin !== origin) || incoming.headers['sec-fetch-site'] === 'cross-site')) {
    return fail(403, 'Open the app locally to update measurements.');
  }
  if (url.pathname === '/_strideform/status' && readOnly) return Response.json({ instance });
  if (url.pathname.startsWith('/api/')) {
    let body;
    if (!readOnly) {
      if (!['POST', 'PATCH'].includes(method)) return fail(405, 'Unsupported request method.');
      if (incoming.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return fail(415, 'Send measurements as JSON.');
      }
      body = await requestBody(incoming);
      if (body === null) return fail(413, 'The request is too large.');
    }
    const request = new Request(url, { method, headers: incoming.headers, body });
    const response = await handleApi(request, store);
    if (response.status >= 500) return fail(500, 'The local app could not complete this request.');
    return response;
  }
  if (!readOnly) return fail(405, 'Unsupported request method.');
  const file = staticFiles.get(url.pathname);
  if (!file) return fail(404, 'Page not found.');
  return new Response(await readFile(join(appDirectory, 'ui', file[0])), { headers: { 'content-type': file[1] } });
}

function startHttpServer(store) {
  return createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (incoming, outgoing) => {
    try {
      const response = await route(incoming, store).catch(() => fail(500, 'The local app could not complete this request.'));
      outgoing.writeHead(response.status, {
        ...Object.fromEntries(response.headers),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin'
      });
      outgoing.end(incoming.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.destroy();
    }
  });
}

function listen(server, port) {
  return new Promise((accept, reject) => {
    const onError = error => {
      server.off('listening', onReady);
      reject(error);
    };
    const onReady = () => {
      server.off('error', onError);
      accept(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onReady);
    server.listen(port, host);
  });
}

async function existingApp(port) {
  try {
    const response = await fetch(`http://${host}:${port}/_strideform/status`, {
      redirect: 'error', signal: AbortSignal.timeout(900)
    });
    return response.ok && (await response.json()).instance === instance;
  } catch {
    return false;
  }
}

function openBrowser(address) {
  const opener = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [address], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.log('Open the address above in your browser.'));
  child.unref();
}

async function main() {
  if (!Number.isInteger(portPreference) || portPreference < 0 || portPreference > 65535) {
    throw new Error('PORT must be an integer from 0 through 65535.');
  }
  if (databaseFile !== ':memory:') await mkdir(dirname(databaseFile), { recursive: true });
  const database = new DatabaseSync(databaseFile);
  database.exec('PRAGMA busy_timeout = 5000;');
  const schema = await readFile(join(appDirectory, 'drizzle', '0000_strideform.sql'), 'utf8');
  database.exec('BEGIN IMMEDIATE;');
  try {
    if (database.prepare('PRAGMA user_version').get().user_version === 0) {
      database.exec(schema.replace(/\bCREATE TABLE (?!IF NOT EXISTS\b)/gi, 'CREATE TABLE IF NOT EXISTS '));
      database.exec('PRAGMA user_version = 1;');
    }
    database.exec('COMMIT;');
  } catch (error) {
    database.exec('ROLLBACK;');
    database.close();
    throw error;
  }
  const server = startHttpServer(createStore(createAdapter(database)));
  let port;
  try {
    port = await listen(server, portPreference);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    if (openAtLaunch && databaseFile !== ':memory:' && await existingApp(portPreference)) {
      const address = `http://${host}:${portPreference}/`;
      database.close();
      console.log('Opening the running Strideform app at ' + address);
      openBrowser(address);
      return;
    }
    port = await listen(server, 0);
  }
  const address = `http://${host}:${port}/`;
  console.log('Strideform is running at ' + address);
  console.log('Keep this window open while using the app. Press Ctrl+C to stop.');
  if (openAtLaunch) openBrowser(address);
  const stop = () => {
    server.close(() => { database.close(); });
    server.closeIdleConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch(error => {
  console.error('Strideform could not start. ' + error.message);
  process.exitCode = 1;
});
