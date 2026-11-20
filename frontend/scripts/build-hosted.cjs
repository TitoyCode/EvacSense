const { spawnSync } = require('node:child_process');
const { copyFileSync, rmSync } = require('node:fs');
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

const result = spawnSync(process.execPath, [require.resolve('react-scripts/scripts/build')], {
  stdio: 'inherit', env: { ...process.env, REACT_APP_HOSTED: 'true', GENERATE_SOURCEMAP: 'false' },
});
if (result.status !== 0) process.exit(result.status || 1);
rmSync(path.resolve(__dirname, '../build/EvacSense-Mobile.apk'), { force: true });
copyFileSync(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'), path.resolve(__dirname, '../build/pdf.worker.min.mjs'));
