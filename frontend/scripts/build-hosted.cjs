const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const path = require('node:path');

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

const { REACT_APP_ANDROID_DOWNLOAD_URL: apk } = process.env;
if (apk && !httpsUrl(apk)) {
  console.error('Use an HTTPS Android download link.');
  process.exit(1);
}
const hostedApkPath = '/downloads/evacsense-android.apk';
const downloadUrl = apk || (existsSync(path.resolve(__dirname, `../public${hostedApkPath}`)) ? hostedApkPath : '');

const result = spawnSync(process.execPath, [require.resolve('react-scripts/scripts/build')], {
  stdio: 'inherit', env: {
    ...process.env, REACT_APP_HOSTED: 'true', GENERATE_SOURCEMAP: 'false', REACT_APP_ANDROID_DOWNLOAD_URL: downloadUrl,
  },
});
if (result.status !== 0) process.exit(result.status || 1);

const output = path.resolve(__dirname, '../build');
const landing = path.resolve(__dirname, '../landing');
renameSync(path.join(output, 'index.html'), path.join(output, 'workspace.html'));
const downloadHref = downloadUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const downloadLink = downloadHref ? `<a class="button button-primary" href="${downloadHref}">Download for Android</a>` : '';
const homepage = readFileSync(path.join(landing, 'index.html'), 'utf8').replace('<!-- android-download -->', () => downloadLink);
writeFileSync(path.join(output, 'index.html'), homepage);
mkdirSync(path.join(output, 'landing'), { recursive: true });
for (const file of ['home.css', 'registration.js', 'campus-courtyard.jpg']) {
  copyFileSync(path.join(landing, file), path.join(output, 'landing', file));
}

rmSync(path.join(output, 'EvacSense-Mobile.apk'), { force: true });
copyFileSync(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'), path.join(output, 'pdf.worker.min.mjs'));
