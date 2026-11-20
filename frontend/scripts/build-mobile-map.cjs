const path = require('node:path');
const fs = require('node:fs');
const webpack = require('webpack');
const output = path.resolve(__dirname, '../../mobile_android/app/src/main/assets/map');
fs.mkdirSync(output, { recursive: true });
webpack({ mode: 'production', entry: path.resolve(__dirname, '../src/mobile/index.jsx'), output: { path: output, filename: 'map.js' }, resolve: { extensions: ['.js', '.jsx'] }, module: { rules: [
  { test: /\.jsx?$/, exclude: /node_modules/, use: { loader: require.resolve('babel-loader'), options: { presets: [[require.resolve('@babel/preset-react'), { runtime: 'automatic' }]] } } },
  { test: /\.css$/, use: [require.resolve('style-loader'), require.resolve('css-loader')] }
] }, performance: { hints: false } }, (error, stats) => {
  if (error || stats.hasErrors()) { console.error(error || stats.toString({ all: false, errors: true })); process.exitCode = 1; return; }
  fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'unsafe-inline\'; img-src \'self\' data:; font-src \'none\'; connect-src \'self\'"><title>EvacSense building navigation</title></head><body><div id="root"></div><script src="map.js"></script></body></html>');
  console.log(stats.toString({ all: false, assets: true, timings: true }));
});
