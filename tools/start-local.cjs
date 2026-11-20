const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { manageCampuses } = require('./campuses.cjs');

const root = path.resolve(__dirname, '..');
const hosted = process.argv.includes('--hosted');
const webRoot = path.join(root, 'frontend', 'build');
const jarOptions = [path.join(root, 'backend', 'evacsense.jar'), path.join(root, 'backend', 'target', 'evacsense-backend-1.0.0.jar')];
const jar = jarOptions.find(file => fs.existsSync(file));
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
const allowLan = process.argv.includes('--lan');
const demoAuth = process.argv.includes('--demo-auth');
if ((allowLan && demoAuth) || (hosted && (allowLan || demoAuth))) {
  console.error('Use --hosted on its own. Demo passwords require a loopback-only launcher.');
  process.exit(1);
}
const { SUPABASE_DB_URL: dbUrl, SUPABASE_DB_USERNAME: dbUser, SUPABASE_DB_PASSWORD: dbPassword,
  EVACSENSE_PLATFORM_KEY: hostedPlatformKey, JWT_SECRET: hostedJwtKey, EVACSENSE_DATA_DIR: dataDirectory,
  EVACSENSE_WEB_ORIGINS: webOrigins, EVACSENSE_CAMPUS_NAME: campusName, EVACSENSE_CAMPUS_DOMAINS: campusDomains,
  EVACSENSE_GOOGLE_CLIENT_ID: googleId, EVACSENSE_SETUP_ADMINS: setupAdmins } = process.env;
const webPort = hosted ? Number(process.env.PORT || 8080) : 3000;
const hostedBindAddress = process.env.EVACSENSE_BIND_ADDRESS || '0.0.0.0';
const centralPort = 5000;
const campusLimit = hosted ? Number(process.env.EVACSENSE_CAMPUS_LIMIT || 4) : 30;
function httpsOrigin(value) {
  try { return new URL(value).protocol === 'https:' && new URL(value).origin === value; }
  catch { return false; }
}
if (hosted && (!dbUrl?.startsWith('jdbc:postgresql://') || !dbUser || !dbPassword || !dataDirectory
    || !webOrigins?.split(',').every(httpsOrigin) || !campusName?.trim() || !campusDomains?.trim()
    || !googleId?.trim() || !setupAdmins?.trim() || Buffer.byteLength(hostedPlatformKey || '') < 32
    || Buffer.byteLength(hostedJwtKey || '') < 32 || hostedJwtKey === hostedPlatformKey
    || !['127.0.0.1', '0.0.0.0'].includes(hostedBindAddress)
    || !Number.isInteger(webPort) || webPort < 1024 || webPort > 65535 || (webPort >= 5000 && webPort < 5130)
    || !Number.isInteger(campusLimit) || campusLimit < 1 || campusLimit > 30)) {
  console.error('Hosted mode requires valid database credentials, data volume, HTTPS origins, Google setup, campus settings, and two distinct signing keys. See DEPLOYMENT.md.');
  process.exit(1);
}
const platformKey = hosted ? hostedPlatformKey : crypto.randomBytes(48).toString('base64');
const jwtKey = hosted ? hostedJwtKey : process.env.JWT_SECRET || crypto.randomBytes(48).toString('base64');
const demoSetupPassword = demoAuth ? crypto.randomBytes(18).toString('base64url') : '';
const backendAddress = allowLan ? '0.0.0.0' : '127.0.0.1';
const dbEnv = { EVACSENSE_HOSTED: String(hosted), SUPABASE_DB_URL: hosted ? dbUrl : '',
  SUPABASE_DB_USERNAME: hosted ? dbUser : '', SUPABASE_DB_PASSWORD: hosted ? dbPassword : '' };
const javaOptions = hosted ? ['-Xmx256m'] : [];
const javaCheck = spawnSync(java, ['-version'], { encoding: 'utf8' });
const version = `${javaCheck.stderr || ''} ${javaCheck.stdout || ''}`.match(/version\s+"(\d+)/);
if (javaCheck.error || javaCheck.status !== 0 || !version || Number(version[1]) < 17) {
  console.error('Install Java 17 or newer and add Java to PATH, or set JAVA_HOME.'); process.exit(1);
}
if (!jar || (!hosted && !fs.existsSync(path.join(webRoot, 'index.html')))) {
  console.error('The prebuilt backend or web app is missing. Extract the complete transfer ZIP first.'); process.exit(1);
}
if (process.argv.includes('--check')) {
  console.log('Ready: Java 17+, prebuilt backend, and prebuilt web app found.'); process.exit(0);
}
const available = (port, address) => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', () => reject(new Error(`Port ${port} is already in use. Close the previous EvacSense instance or the app using that port.`)));
  probe.listen(port, address, () => probe.close(resolve));
});
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.apk': 'application/vnd.android.package-archive', '.txt': 'text/plain', '.map': 'application/json' };
let backend, web;
let campuses;
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  process.exitCode = code;
  stopping = true;
  campuses?.stop();
  web?.close(); if (backend && backend.exitCode === null) backend.kill();
  setTimeout(() => process.exit(code), 500).unref();
}
process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
(async () => {
  const webAddress = hosted ? hostedBindAddress : '127.0.0.1';
  await available(centralPort, backendAddress);
  await available(webPort, webAddress);
  campuses = manageCampuses({ root, java, jar, javaOptions, backendAddress, available, centralPort, platformKey,
    jwtKey, demoAuth, demoSetupPassword, hosted, dbEnv, dataDirectory, campusLimit });
  backend = spawn(java, [...javaOptions, '-jar', jar, `--server.address=${backendAddress}`, `--server.port=${centralPort}`], {
    cwd: path.join(root, 'backend'), stdio: 'inherit', windowsHide: true,
    env: { ...process.env, ...dbEnv, SUPABASE_DB_SCHEMA: 'evac_main', JWT_SECRET: jwtKey,
      EVACSENSE_CAMPUS_MANAGED: 'false', EVACSENSE_PLATFORM_KEY: platformKey, EVACSENSE_DEMO_AUTH: String(demoAuth),
      EVACSENSE_SETUP_DEMO_PASSWORD: demoSetupPassword },
  });
  backend.on('error', e => { console.error(e.message); stop(1); });
  backend.on('exit', code => { if (!stopping) { console.error(`Backend exited (${code}).`); stop(code || 1); } });
  web = http.createServer((req, res) => {
    let pathname, url;
    try { url = new URL(req.url, 'http://localhost'); pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }
    if (campuses.route(req, res, url)) return;
    if (hosted) { res.writeHead(404); res.end(); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
    let file = path.resolve(webRoot, '.' + pathname);
    if (file !== webRoot && !file.startsWith(webRoot + path.sep)) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (path.extname(pathname) && pathname !== '/') { res.writeHead(404); res.end('Not found'); return; }
      file = path.join(webRoot, 'index.html');
    }
    const stat = fs.statSync(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Content-Length': stat.size });
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
  });
  web.listen(webPort, webAddress, () => {
    if (hosted) { console.log(`EvacSense API gateway listening on port ${webPort}`); return; }
    console.log('\nEvacSense web app: http://127.0.0.1:3000');
    if (demoAuth) {
      console.log('Local System Admin demo email: setup@evacsense.local');
      console.log(`Local System Admin demo password: ${demoSetupPassword}`);
    }
    console.log('Backend: http://127.0.0.1:5000 (allow a few seconds to start)');
    if (allowLan) {
      for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
        for (const address of addresses || []) {
          if (address.family === 'IPv4' && !address.internal) console.log(`Phone API (${name}): http://${address.address}:5000/`);
        }
      }
    }
    console.log('Android emulator API: http://10.0.2.2:5000/');
    console.log('Keep this window open. Press Ctrl+C to stop both services.\n');
  });
  web.on('error', e => { console.error(e.message); stop(1); });
  await campuses.start();
})().catch(e => { console.error(e.message); stop(1); });
