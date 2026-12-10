import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage();
const reqs = [];
page.on('request', r => {
  const u = r.url();
  if (u.includes('pinedrama')) reqs.push(r.method() + ' ' + u);
});
await page.goto('https://pinedrama.com/id', { waitUntil: 'networkidle', timeout: 90000 }).catch(e => console.error('nav err', e.message));
await page.waitForTimeout(5000);
console.log(reqs.join('\n'));
await browser.close();
