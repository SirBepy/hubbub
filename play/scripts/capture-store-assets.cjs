#!/usr/bin/env node
// Regenerates the Play Store listing images from the running app: four phone screenshots, the
// 1024x500 feature graphic (built around a real TV lobby shot) and the 512x512 store icon.
//
// Needs the dev stack up (`pnpm dev:all`, via /supervised-run): apps/web on 5175 and the relay on
// 7787. Run from the repo root:
//   node play/scripts/capture-store-assets.cjs [--base-url http://localhost:5175]
//
// The join flow is the capture skill's (.claude/skills/capture), imported rather than re-derived;
// this script only adds what the plan driver cannot express: a device scale factor, so the phone
// shots come out at a real phone's 1080x1920 instead of 360x640 CSS pixels.
const fs = require('fs');
const path = require('path');
const {
  resolvePlaywright,
  getRoomCode,
  doIdentity,
  settleAfterStart,
  pressStart,
  settle,
  shot,
} = require('../../.claude/skills/capture/scripts/capture.cjs');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const baseUrl = flag('--base-url', 'http://localhost:5175');
const repoRoot = path.resolve(__dirname, '..', '..');
const imagesDir = path.join(repoRoot, 'play', 'listing', 'en-US', 'images');
const phoneDir = path.join(imagesDir, 'phoneScreenshots');

// Play accepts phone screenshots up to a 2:1 aspect; 9:16 at 3x is a common 1080x1920 phone.
const PHONE = { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const TV = { viewport: { width: 1920, height: 1080 } };

const BRAND_BG = '#0a0a0e';
const BRAND_LIME = '#a8e639';

// The launcher mark from apps/web/public/favicon.svg with its corner radius removed: Play rounds
// the store icon itself and asks for a full-bleed square.
function storeIconSvg() {
  const svg = fs.readFileSync(path.join(repoRoot, 'apps', 'web', 'public', 'favicon.svg'), 'utf8');
  return svg.replace(/<rect([^>]*?)\srx="[^"]*"/, '<rect$1');
}

async function renderHtml(browser, html, size, outPath, fontsFrom) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  // Loading the app first keeps its @font-face rules (Archivo, bundled, no CDN) in the document,
  // so the graphic uses the product's own type instead of a system fallback.
  await page.goto(fontsFrom, { waitUntil: 'networkidle' });
  await page.evaluate((markup) => {
    document.body.innerHTML = markup;
  }, html);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await page.screenshot({ path: outPath, omitBackground: false });
  console.log('Saved:', outPath);
  await ctx.close();
}

function featureGraphicHtml(tvShotBase64) {
  return `
<style>
  html, body { margin: 0; background: ${BRAND_BG}; }
  #fg { position: fixed; inset: 0; width: 1024px; height: 500px; overflow: hidden; background:
        radial-gradient(circle at 18% 30%, rgba(168,230,57,0.18), transparent 55%), ${BRAND_BG};
        font-family: "Archivo", system-ui, sans-serif; color: #fff; z-index: 2147483647; }
  #copy { position: absolute; left: 64px; top: 0; bottom: 0; width: 400px; display: flex;
          flex-direction: column; justify-content: center; gap: 18px; }
  #brand { display: flex; align-items: center; gap: 18px; }
  #brand svg { width: 84px; height: 84px; }
  #name { font-family: "Archivo Black", "Archivo", sans-serif; font-size: 64px; line-height: 1; letter-spacing: -1px; }
  #tag { font-size: 30px; line-height: 1.2; font-weight: 700; }
  #tag b { color: ${BRAND_LIME}; }
  #tv { position: absolute; right: 48px; top: 112px; width: 488px; border-radius: 14px;
        border: 6px solid #1d1d26; box-shadow: 0 0 0 2px ${BRAND_LIME}33, 0 30px 80px rgba(0,0,0,0.6); }
</style>
<div id="fg">
  <div id="copy">
    <div id="brand">${fs.readFileSync(path.join(repoRoot, 'apps', 'web', 'public', 'favicon.svg'), 'utf8')}<span id="name">Hubbub</span></div>
    <div id="tag">Party games on the big screen. <b>Your phone is the controller.</b></div>
  </div>
  <img id="tv" src="data:image/png;base64,${tvShotBase64}" alt="">
</div>`;
}

function iconHtml() {
  return `
<style>
  html, body { margin: 0; background: transparent; }
  #icon { position: fixed; inset: 0; width: 512px; height: 512px; z-index: 2147483647; }
  #icon svg { width: 512px; height: 512px; display: block; }
</style>
<div id="icon">${storeIconSvg()}</div>`;
}

(async () => {
  const { chromium } = resolvePlaywright();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome' });
  } catch {
    browser = await chromium.launch();
  }
  try {
    const tvCtx = await browser.newContext(TV);
    const tv = await tvCtx.newPage();
    await tv.goto(baseUrl, { waitUntil: 'networkidle' });
    const code = await getRoomCode(tv);
    console.log('Room code:', code);

    const hostCtx = await browser.newContext(PHONE);
    const host = await hostCtx.newPage();
    await host.goto(baseUrl, { waitUntil: 'networkidle' });
    // The welcome screen is skipped on purpose: its "Continue with Google" button is a
    // placeholder today (docs/android-play.md, before the first upload).
    await doIdentity(host, 'Mira', 'fox head', path.join(phoneDir, '1_en-US.png'));
    await host.getByPlaceholder('CODE').waitFor({ timeout: 15000 });
    await host.getByPlaceholder('CODE').fill(code);
    await shot(host, path.join(phoneDir, '2_en-US.png'));
    await host.getByRole('button', { name: 'Join room', exact: true }).click();
    await host.getByRole('button', { name: 'Search games' }).waitFor({ timeout: 15000 });

    // A second player makes the TV lobby look like a game night and lets a two-player game start.
    const guestCtx = await browser.newContext(PHONE);
    const guest = await guestCtx.newPage();
    await guest.goto(baseUrl, { waitUntil: 'networkidle' });
    await doIdentity(guest, 'Bepy', 'octopus');
    await guest.getByPlaceholder('CODE').fill(code);
    await guest.getByRole('button', { name: 'Join room', exact: true }).click();
    await guest.getByRole('button', { name: 'Search games' }).waitFor({ timeout: 15000 });
    await tv.getByText('Bepy').first().waitFor({ timeout: 15000 });
    await settle(tv);
    const tvShot = (await tv.screenshot()).toString('base64');

    // The game list, then the same vote-and-start startGame does, split so the list can be shot.
    await host.getByRole('button', { name: 'Search games' }).click();
    await host.getByText('All games', { exact: true }).waitFor({ timeout: 10000 });
    await shot(host, path.join(phoneDir, '3_en-US.png'));
    await host.locator('button', { hasText: 'Tic-Tac-Toe' }).first().click();
    await host.getByText('All games', { exact: true }).waitFor({ state: 'detached', timeout: 10000 });
    await host.locator('button', { hasText: 'Tic-Tac-Toe' }).first().click();
    if ((await settleAfterStart(host)) === 'configuring') await pressStart(host);
    await host.waitForTimeout(1500);
    await shot(host, path.join(phoneDir, '4_en-US.png'));

    await renderHtml(browser, featureGraphicHtml(tvShot), { width: 1024, height: 500 }, path.join(imagesDir, 'featureGraphic.png'), baseUrl);
    await renderHtml(browser, iconHtml(), { width: 512, height: 512 }, path.join(imagesDir, 'icon.png'), baseUrl);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
