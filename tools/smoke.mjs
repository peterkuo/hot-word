import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream'
};

async function checkRemoteUrl(baseUrl) {
  const expected = readFileSync(new URL('../version.js', import.meta.url), 'utf8').match(/RELEASE\s*=\s*'([^']+)'/)?.[1] || '';
  const target = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const [home, ver, offline] = await Promise.all([
    fetch(target),
    fetch(target + 'version.js'),
    fetch(target + 'offline.html')
  ]);
  const issues = [];
  if (!home.ok) issues.push(`index HTTP ${home.status}`);
  if (!ver.ok) issues.push(`version.js HTTP ${ver.status}`);
  if (!offline.ok) issues.push(`offline.html HTTP ${offline.status}`);
  const verText = ver.ok ? await ver.text() : '';
  if (expected && !verText.includes(expected)) issues.push(`version mismatch: expected ${expected}`);
  if (issues.length) {
    console.error('FAIL pages-smoke:', issues.join('; '));
    process.exit(1);
  }
  console.log(`PASS pages-smoke: ${target} (${expected || 'ok'}, index/version/offline 200)`);
}

async function attachListenerTracker(page) {
  await page.addInitScript(() => {
    window.__smokeWired = new WeakSet();
    const orig = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (this instanceof Element && (type === 'click' || type === 'pointerdown' || type === 'pointerup' || type === 'change' || type === 'input')) {
        window.__smokeWired.add(this);
      }
      return orig.call(this, type, listener, options);
    };
  });
}

async function checkVisibleButtonsLiveness(page, failures, label = 'liveness') {
  const count = await page.locator('button:visible:not([disabled]):not([data-smoke-skip])').count();
  let checked = 0;
  for (let i = 0; i < count; i++) {
    const btn = page.locator('button:visible:not([disabled]):not([data-smoke-skip])').nth(i);
    if (!(await btn.isVisible().catch(() => false))) continue;
    const info = await btn.evaluate(el => ({
      id: el.id || '',
      text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
      hasHandler: Boolean(
        el.onclick ||
        el.getAttribute('onclick') ||
        el.closest('form[method="dialog"]') ||
        (window.__smokeWired && window.__smokeWired.has(el))
      )
    }));
    const before = await page.evaluate(() => ({
      htmlLen: document.body.innerHTML.length,
      text: document.body.innerText,
      dialogs: [...document.querySelectorAll('dialog')].map(d => d.open).join(','),
      storage: (() => { try { return JSON.stringify(localStorage); } catch { return ''; } })()
    }));
    try {
      await btn.click({ timeout: 2000 });
    } catch (err) {
      failures.push(`[${label}] UNCLICKABLE button #${info.id} ("${info.text}"): ${err.message.split('\n')[0]}`);
      continue;
    }
    const after = await page.evaluate(() => ({
      htmlLen: document.body.innerHTML.length,
      text: document.body.innerText,
      dialogs: [...document.querySelectorAll('dialog')].map(d => d.open).join(','),
      storage: (() => { try { return JSON.stringify(localStorage); } catch { return ''; } })()
    }));
    const changed =
      before.htmlLen !== after.htmlLen ||
      before.text !== after.text ||
      before.dialogs !== after.dialogs ||
      before.storage !== after.storage;
    if (!info.hasHandler && !changed) {
      failures.push(`[${label}] DEAD CONTROL: #${info.id || '(no-id)'} ("${info.text}") has no listener and produced no observable change`);
    }
    await page.evaluate(() => {
      for (const d of document.querySelectorAll('dialog[open]')) d.close();
    });
    checked++;
  }
  return checked;
}

async function checkExtremeLocales(page, failures) {
  const select = page.locator('#language');
  if (!(await select.count())) return 0;
  let tested = 0;
  for (const lang of ['de', 'ar']) {
    const hasOpt = await select.evaluate((el, code) => [...el.options].some(o => o.value === code), lang);
    if (!hasOpt) continue;
    const needDialog = !(await select.isVisible().catch(() => false));
    if (needDialog) {
      const helpBtn = page.locator('#help');
      if (await helpBtn.count()) await helpBtn.click();
    }
    await select.selectOption(lang);
    if (needDialog) {
      await page.evaluate(() => {
        for (const d of document.querySelectorAll('dialog[open]')) d.close();
      });
    }
    const { overflow, dir } = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      dir: document.documentElement.dir
    }));
    if (overflow) failures.push(`[locale:${lang}] horizontal overflow detected`);
    if (lang === 'ar' && dir !== 'rtl') failures.push(`[locale:ar] expected dir="rtl", got "${dir}"`);
    tested++;
  }
  return tested;
}

async function checkCorruptStorageResilience(page, failures) {
  await page.evaluate(() => {
    try {
      const keys = Object.keys(localStorage);
      for (const k of keys) localStorage.setItem(k, '{corrupt');
      localStorage.setItem('__smoke_corrupt__', '{corrupt');
    } catch { /* ignore restricted storage */ }
  });
  await page.reload({ waitUntil: 'networkidle' });
  const hasVisibleBody = await page.evaluate(() => document.body && document.body.innerText.trim().length > 0);
  if (!hasVisibleBody) failures.push('[storage] blank screen after corrupt localStorage reload');
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });
}

async function runBrowserSmoke() {
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('FAIL smoke: playwright not installed. Run inside GitHub Actions or install playwright.');
    process.exit(1);
  }

  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = path === '/' ? 'index.html' : path.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(new URL('../' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': types[extname(file)] || 'text/plain; charset=utf-8' });
        res.end(data);
        return;
      } catch { /* fallthrough 404 */ }
    }
    res.writeHead(404).end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  const browser = await playwright.chromium.launch();
  const failures = [];
  let checkedButtons = 0;
  let checkedLocales = 0;
  let checkedOffline = false;
  const viewports = [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'mobile', width: 390, height: 844 }
  ];

  try {
    for (const vp of viewports) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await attachListenerTracker(page);
      page.on('console', msg => { if (msg.type() === 'error') failures.push(`[${vp.name}] console.error: ${msg.text()}`); });
      page.on('pageerror', err => failures.push(`[${vp.name}] pageerror: ${err.message}`));
      page.on('response', res => { if (res.status() >= 400) failures.push(`[${vp.name}] HTTP ${res.status()}: ${res.url()}`); });
      await page.goto(url, { waitUntil: 'networkidle' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (overflow) failures.push(`[${vp.name}] horizontal overflow detected`);
      if (vp.name === 'desktop') {
        checkedButtons = await checkVisibleButtonsLiveness(page, failures, 'liveness');
        await checkCorruptStorageResilience(page, failures);
      } else if (vp.name === 'mobile') {
        checkedLocales = await checkExtremeLocales(page, failures);
      }
      await page.close();
    }

    const offlinePath = new URL('../offline.html', import.meta.url);
    if (existsSync(offlinePath)) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await attachListenerTracker(page);
      page.on('console', msg => { if (msg.type() === 'error') failures.push(`[offline] console.error: ${msg.text()}`); });
      page.on('pageerror', err => failures.push(`[offline] pageerror: ${err.message}`));
      await page.goto(pathToFileURL(offlinePath).href, { waitUntil: 'load' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (overflow) failures.push('[offline] horizontal overflow detected');
      await checkVisibleButtonsLiveness(page, failures, 'offline-liveness');
      await page.close();
      checkedOffline = true;
    }
  } finally {
    await browser.close();
    server.close();
  }

  if (failures.length) {
    console.error(`FAIL smoke (${failures.length} issues):\n` + failures.join('\n'));
    process.exit(1);
  }
  console.log(`PASS smoke: desktop+mobile, ${checkedButtons} live buttons, corrupt-storage ok, ${checkedLocales} extreme locales(de/ar), file://offline=${checkedOffline}, 0 errors/overflow`);
}

const urlFlag = process.argv.indexOf('--url');
if (urlFlag !== -1 && process.argv[urlFlag + 1]) {
  await checkRemoteUrl(process.argv[urlFlag + 1]);
} else {
  await runBrowserSmoke();
}
