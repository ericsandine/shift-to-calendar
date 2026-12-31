// Renders design/*.svg to the PNG sizes Chrome needs. Run after changing the artwork: node scripts/icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [size, file] of [[16, 'icon-small'], [32, 'icon-small'], [48, 'icon'], [128, 'icon']]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${readFileSync(`design/${file}.svg`, 'utf8')}`);
  await page.screenshot({ path: `src/ui/icons/icon${size}.png`, omitBackground: true });
}
await browser.close();
