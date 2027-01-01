import { chromium } from "playwright-core";
import fs from "node:fs";

const [modelUrl, tag] = process.argv.slice(2);
const lines = [
  "Welcome to Whose Word! I'm Barry, and I will be your host tonight.",
  "Oh no, that is the worst clue I have ever heard in my entire life.",
  "Everyone, put your phones down and look at the big screen.",
];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("[console]", m.text().slice(0, 300)); });
page.on("pageerror", (e) => console.log("[pageerror]", e.message.slice(0, 300)));
await page.goto("http://127.0.0.1:8931/index.html");
await page.waitForFunction(() => window.ready === true);
const out = { tag, modelUrl };
out.cold = await page.evaluate((m) => window.spike.init(m), modelUrl);
out.online = [];
for (const l of lines.slice(0, 2)) {
  const r = await page.evaluate((t) => window.spike.say(t), l);
  fs.writeFileSync(`C:/tmp/pp-spike/out-${tag}-online-${out.online.length}.wav`, Buffer.from(r.wavB64, "base64"));
  delete r.wavB64; out.online.push({ text: l, ...r });
}
// Offline: drop the network, then synthesize a line never seen before.
await ctx.setOffline(true);
const r = await page.evaluate((t) => window.spike.say(t), lines[2]);
fs.writeFileSync(`C:/tmp/pp-spike/out-${tag}-offline.wav`, Buffer.from(r.wavB64, "base64"));
delete r.wavB64; out.offline = { text: lines[2], ...r };
out.heapMB = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);
console.log(JSON.stringify(out, null, 1));
await browser.close();
