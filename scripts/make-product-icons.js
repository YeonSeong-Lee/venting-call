// 앱인토스 상품 등록용 1024×1024 PNG. 외부 이미지 없이 벡터 도형으로 만든다.
// 실행: node scripts/make-product-icons.js
import { mkdir, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { findChrome } from './chrome.js';

const output = new URL('../toss/assets/', import.meta.url);
const frame = (background, drawing) => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024" fill="${background}"/>
  ${drawing}
</svg>`;
const icons = {
  'product-memory-1024.png': frame('#f7eee7', `
    <circle cx="512" cy="512" r="352" fill="#edddd1"/>
    <path d="M286 260h452a58 58 0 0 1 58 58v326a58 58 0 0 1-58 58H448L292 802V702h-6a58 58 0 0 1-58-58V318a58 58 0 0 1 58-58Z" fill="#fffaf4"/>
    <path d="M334 374h256M334 458h202M334 542h152" stroke="#9a765f" stroke-width="28" stroke-linecap="round"/>
    <path d="M596 470h142v292l-71-47-71 47Z" fill="#d88870"/>
    <path d="m632 567 28 28 45-54" fill="none" stroke="#fffaf4" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>
  `),
  'product-keypad-1024.png': frame('#f1eef8', `
    <circle cx="512" cy="512" r="352" fill="#e3dcef"/>
    <rect x="290" y="172" width="444" height="680" rx="88" fill="#fffdf9"/>
    <rect x="426" y="220" width="172" height="18" rx="9" fill="#d8cedf"/>
    ${[354, 468, 582].flatMap((cy, row) => [398, 512, 626].map((cx, col) => `<circle cx="${cx}" cy="${cy}" r="43" fill="${['#c9b4e7', '#b6d8c9', '#efc6ae'][(row + col) % 3]}"/>`)).join('')}
    <rect x="426" y="692" width="172" height="78" rx="39" fill="#739d87"/>
    <path d="M481 714c6 16 18 28 34 34l13-13 15 8" fill="none" stroke="#fffdf9" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
  `),
};

await mkdir(output, { recursive: true });
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1024, height: 1024, deviceScaleFactor: 1 });
  for (const [name, svg] of Object.entries(icons)) {
    await page.setContent(`<style>html,body{margin:0}</style>${svg}`);
    const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1024, height: 1024 } });
    await writeFile(new URL(name, output), png);
    console.log(`wrote toss/assets/${name}`);
  }
} finally {
  await browser.close();
}
