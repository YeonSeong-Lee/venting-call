// public/icons/icon.svg에서 PNG 아이콘들을 만든다. (설치된 Chrome 사용)
// 실행: node scripts/make-icons.js
// toss/assets/logo-600.png는 앱인토스 콘솔에 올리는 앱 로고(600×600 PNG, 정사각형, 투명 배경 불가)다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.join(here, '..', 'public', 'icons');
const tossAssetsDir = path.join(here, '..', 'toss', 'assets');
const svg = await readFile(path.join(iconsDir, 'icon.svg'), 'utf8');
const fullBleed = svg.replace('rx="112"', 'rx="0"'); // 마스크·iOS용: 모서리는 OS가 깎는다.

const targets = [
  { file: 'icon-192.png', size: 192, src: svg },
  { file: 'icon-512.png', size: 512, src: svg },
  { file: 'icon-maskable-512.png', size: 512, src: fullBleed },
  { file: 'icon-180.png', size: 180, src: fullBleed },
  { file: 'logo-600.png', size: 600, src: fullBleed, dir: tossAssetsDir, opaque: true },
];

const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true });
try {
  const page = await browser.newPage();
  for (const { file, size, src, dir = iconsDir, opaque = false } of targets) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(src).toString('base64')}`;
    await page.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="${dataUrl}" width="${size}" height="${size}">`);
    await page.waitForSelector('img');
    const png = await page.screenshot({ omitBackground: !opaque, clip: { x: 0, y: 0, width: size, height: size } });
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, file), png);
    console.log('wrote', file);
  }
} finally {
  await browser.close();
}
