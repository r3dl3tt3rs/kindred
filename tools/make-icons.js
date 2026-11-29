#!/usr/bin/env node
/* Renders icons/icon.svg to the PNG sizes the manifest and iOS need.
 *   node tools/make-icons.js     (needs Playwright with Chromium) */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'icons/icon.svg'), 'utf8');
const plain = svg.replace(/rx="\d+"/, 'rx="0"');

const jobs = [
  { file: 'icon-192.png', size: 192, svg },
  { file: 'icon-512.png', size: 512, svg },
  { file: 'apple-touch-icon.png', size: 180, svg: plain },     // iOS rounds corners itself
  { file: 'icon-maskable-512.png', size: 512, svg: plain, pad: true } // full bleed, art in the safe zone
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const j of jobs) {
    await page.setViewportSize({ width: j.size, height: j.size });
    const inner = j.pad
      ? `<div style="width:100%;height:100%;background:#ff6a3d;display:flex;align-items:center;justify-content:center"><div style="width:80%;height:80%">${j.svg}</div></div>`
      : j.svg;
    await page.setContent(`<style>html,body{margin:0;width:100%;height:100%;background:transparent}svg{display:block;width:100%;height:100%}</style>${inner}`);
    await page.screenshot({ path: path.join(root, 'icons', j.file), omitBackground: true });
    console.log('wrote icons/' + j.file);
  }
  await browser.close();
})();
