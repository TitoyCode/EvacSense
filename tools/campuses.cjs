const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createHmac, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const firstPort = 5100;

function respond(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readForm(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 8192) return null;
  }
  try { return JSON.parse(body); } catch { return null; }
}

function campusForm(form, demoAuth) {
  if (!form || ['id', 'name', 'domains', 'adminName', 'email'].some(key => typeof form[key] !== 'string')) return null;
  const id = form.id.trim().toLowerCase();
  const name = form.name.trim();
  const domains = [...new Set(form.domains.split(',').map(value => value.trim().toLowerCase()).filter(Boolean))];
  const email = form.email.trim().toLowerCase();
  const adminName = form.adminName.trim();
  const password = demoAuth && typeof form.password === 'string' ? form.password : '';
  if (id === 'main' || id.length > 40 || !slugPattern.test(id) || !name || name.length > 100 || !adminName || adminName.length > 100
      || !domains.length || domains.length > 8 || domains.some(domain => domain.length > 100 || !domainPattern.test(domain))
      || !/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 150 || !domains.includes(email.split('@')[1])
      || (demoAuth && (password.length < 12 || Buffer.byteLength(password) > 72 || password.includes('\0')))) return null;
  return { id, name, domains, email, adminName, password };
}

function manageCampuses({ root, java, jar, javaOptions, backendAddress, available, centralPort, platformKey,
  jwtKey, demoAuth, demoSetupPassword, hosted, dbEnv, dataDirectory, campusLimit }) {
  const store = hosted ? path.resolve(dataDirectory, 'campuses') : path.join(root, 'campus-data');
  if (hosted) fs.mkdirSync(store, { recursive: true });
  const registry = new Map();
  const pending = new Set();
  const children = new Set();
  const ports = new Set();
  let stopping = false;

  if (fs.existsSync(store)) {
    for (const entry of fs.readdirSync(store, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(store, entry.name);
      const manifest = path.join(directory, 'campus.json');
      if (!fs.existsSync(manifest)) continue;
      const config = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (!slugPattern.test(config.id) || config.id.length > 40 || config.id === 'main'
          || !Number.isInteger(config.port) || config.port < firstPort || config.port >= firstPort + 30
          || registry.has(config.id) || ports.has(config.port)) throw new Error('Invalid or duplicate campus registry entry.');
      registry.set(config.id, { config, directory });
      ports.add(config.port);
    }
  }

  function launch(workspace, bootstrap) {
    const { config, directory } = workspace;
    const campusKey = hosted ? createHmac('sha256', jwtKey).update(`evacsense/campus/${config.id}`).digest('base64')
      : randomBytes(48).toString('base64');
    const child = spawn(java, [...javaOptions, '-jar', jar, `--server.address=${backendAddress}`, `--server.port=${config.port}`], {
      cwd: directory, stdio: 'inherit', windowsHide: true,
      env: {
        ...process.env, ...dbEnv, SUPABASE_DB_SCHEMA: `evac_${config.id.replaceAll('-', '_')}`, JWT_SECRET: campusKey,
        EVACSENSE_PLATFORM_KEY: platformKey, EVACSENSE_DEMO_AUTH: String(demoAuth), EVACSENSE_SETUP_DEMO_PASSWORD: demoSetupPassword,
        EVACSENSE_CAMPUS_MANAGED: 'true', EVACSENSE_CAMPUS_NAME: config.name, EVACSENSE_CAMPUS_DOMAINS: config.domains.join(','),
        EVACSENSE_BOOTSTRAP_NAME: bootstrap?.adminName || '', EVACSENSE_BOOTSTRAP_EMAIL: bootstrap?.email || '',
        EVACSENSE_BOOTSTRAP_PASSWORD: bootstrap?.password || '',
      },
    });
    workspace.child = child;
    children.add(child);
    child.on('error', error => console.error(`Could not start ${config.id}: ${error.message}`));
    child.on('close', code => {
      children.delete(child);
      workspace.child = null;
      if (!stopping && registry.has(config.id)) console.error(`Campus ${config.id} stopped (${code}).`);
    });
    return child;
  }

  async function start() {
    for (const workspace of registry.values()) {
      try {
        await available(workspace.config.port, backendAddress);
        if (!stopping) launch(workspace);
      } catch (error) { console.error(`${workspace.config.id}: ${error.message}`); }
    }
  }

  function summarize(workspace) {
    const { id, name, domains, port } = workspace.config;
    return { id, name, domains, ...(hosted ? {} : { port }), running: Boolean(workspace.child), url: `/campus/${id}/` };
  }

  async function create(form, authorization) {
    if (registry.has(form.id) || pending.has(form.id)) return { code: 409, message: 'This workspace address is already in use.' };
    if (registry.size + pending.size >= campusLimit) return { code: 409, message: 'The configured campus capacity is full.' };
    pending.add(form.id);
    let port;
    let workspace;
    try {
      for (let candidate = firstPort; candidate < firstPort + 30; candidate++) {
        if (ports.has(candidate)) continue;
        ports.add(candidate);
        try { await available(candidate, backendAddress); port = candidate; break; }
        catch { ports.delete(candidate); }
      }
      if (!port) return { code: 409, message: 'No local campus ports are available.' };
      if (stopping) throw new Error('Launcher is stopping.');
      fs.mkdirSync(store, { recursive: true });
      const directory = fs.mkdtempSync(path.join(store, `${form.id}-`));
      const config = { id: form.id, name: form.name, domains: form.domains, port };
      workspace = { config, directory };
      const child = launch(workspace, form);
      const api = `http://127.0.0.1:${port}/api`;
      const deadline = Date.now() + 45000;
      while (!stopping && workspace.child && Date.now() < deadline) {
        let response;
        try {
          response = await fetch(`${api}/setup/enrollments?email=${encodeURIComponent(form.email)}`, {
            headers: { Authorization: authorization }, signal: AbortSignal.timeout(2000),
          });
        } catch { /* The backend may still be starting. */ }
        if (response?.ok && (await response.json()).user?.role === 'Admin') {
          const manifest = path.join(directory, 'campus.json');
          fs.writeFileSync(manifest + '.tmp', JSON.stringify(config, null, 2));
          fs.renameSync(manifest + '.tmp', manifest);
          registry.set(form.id, workspace);
          return { code: 201, campus: summarize(workspace) };
        }
        if (child.exitCode !== null) break;
        await delay(700);
      }
      throw new Error('Campus startup could not be verified.');
    } catch (error) {
      console.error(`Campus ${form.id}: ${error.message}`);
      workspace?.child?.kill();
      if (port) ports.delete(port);
      return { code: 503, message: 'The campus could not start. Check the launcher output, then retry.' };
    } finally {
      pending.delete(form.id);
    }
  }

  async function central(req, res) {
    const token = req.headers.authorization;
    if (!token) return respond(res, 401, { status: 'error', message: 'Sign in to the central workspace.' });
    const response = await fetch(`http://127.0.0.1:${centralPort}/api/setup/session`, {
      headers: { Authorization: token }, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || (await response.json()).user?.role !== 'System Admin') {
      return respond(res, 403, { status: 'error', message: 'Central administrator access is required.' });
    }
    if (req.method === 'GET') {
      const info = await fetch(`http://127.0.0.1:${centralPort}/api/campus`, { signal: AbortSignal.timeout(5000) }).then(result => result.json());
      const main = { id: 'main', name: info.name, domains: info.domains, ...(hosted ? {} : { port: centralPort }), running: true, url: '/' };
      const campuses = await Promise.all([main, ...[...registry.values()].map(summarize)].map(async campus => {
        if (!campus.running) return campus;
        try {
          const port = campus.id === 'main' ? centralPort : registry.get(campus.id).config.port;
          const reply = await fetch(`http://127.0.0.1:${port}/api/plan-submissions/pending`, {
            headers: { Authorization: token }, signal: AbortSignal.timeout(2000),
          });
          if (reply.ok) campus.pendingPlans = (await reply.json()).count;
        } catch { /* A campus may be finishing startup. */ }
        return campus;
      }));
      return respond(res, 200, { status: 'success', campuses });
    }
    if (req.method !== 'POST') return respond(res, 405, { status: 'error', message: 'Method unavailable.' });
    const form = campusForm(await readForm(req), demoAuth);
    if (!form) return respond(res, 400, { status: 'error', message: 'Enter a unique workspace address, approved domains, and an Admin email on one of those domains.' + (demoAuth ? ' Demo passwords must contain 12 to 72 bytes.' : '') });
    const result = await create(form, token);
    return respond(res, result.code, result.campus ? { status: 'success', campus: result.campus } : { status: 'error', message: result.message });
  }

  function proxy(req, res, url, port, rewrite) {
    const headers = { ...req.headers, host: `127.0.0.1:${port}` };
    delete headers.connection;
    const upstream = http.request({ hostname: '127.0.0.1', port, path: rewrite + url.search, method: req.method, headers }, response => {
      res.writeHead(response.statusCode, { ...response.headers, 'Cache-Control': 'no-store' });
      response.pipe(res);
    });
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else respond(res, 503, { status: 'error', message: 'This campus server is starting or unavailable.' });
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  }

  function route(req, res, url) {
    const pathname = url.pathname;
    if (pathname === '/platform/campuses') {
      const origin = req.headers.origin;
      const allowed = (process.env.EVACSENSE_WEB_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000').split(',');
      if (origin) {
        if (!allowed.includes(origin)) {
          respond(res, 403, { status: 'error', message: 'This web origin is not authorized.' });
          return true;
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        });
        res.end();
        return true;
      }
      central(req, res).catch(() => {
        if (!res.headersSent) respond(res, 503, { status: 'error', message: 'Central services are temporarily unavailable.' });
      });
      return true;
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      proxy(req, res, url, centralPort, pathname);
      return true;
    }
    const match = pathname.match(/^\/campus\/([a-z0-9-]+)(\/api(?:\/.*)?)$/);
    if (!match) return false;
    const workspace = registry.get(match[1]);
    if (!workspace) respond(res, 404, { status: 'error', message: 'Campus workspace not found.' });
    else if (!workspace.child) respond(res, 503, { status: 'error', message: 'Campus server is offline. Restart the launcher.' });
    else proxy(req, res, url, workspace.config.port, match[2]);
    return true;
  }

  function stop() {
    stopping = true;
    for (const child of children) child.kill();
  }

  return { start, route, stop };
}

module.exports = { manageCampuses };
