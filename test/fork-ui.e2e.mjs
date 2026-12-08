// Fork (Dan-Lay): collapsible right panel, full-screen + desktop/mobile preview, version history.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const shots = process.env.GRILL_EVIDENCE_DIR; if (shots) mkdirSync(shots, { recursive: true });
const server = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const env = { ...process.env, GRILL_HOME: mkdtempSync(join(tmpdir(), "grill-fork-")) };
const { session } = JSON.parse(execFileSync(process.execPath, [server, "new", "--topic", "Fork UI"], { env, encoding: "utf8" }));
const patch = (obj) => execFileSync(process.execPath, [server, "patch", "--session", session], { env, input: JSON.stringify(obj), encoding: "utf8" });
const html = (t, bg) => `<!doctype html><title>v</title><style>body{margin:0;font:24px system-ui;background:${bg}}main{padding:40px}</style><main><h1 id="content">${t}</h1><p>Responsive test page</p></main>`;
patch({ questions: [{ id: "q1", round: 1, deps: [], title: "Question", body: "Pick.", options: [{ k: "A", text: "First" }, { k: "B", text: "Second" }], rec: { option: "A", why: "fits" }, status: "open", thread: [] }], agent: { status: "waiting", since: new Date().toISOString(), handled: 0 } });
writeFileSync(join(session, "visual.html"), html("Version one", "#e8f0ff"));
patch({ visual: { kind: "prototype", version: 1, note: "first layout" } });
assert.ok(existsSync(join(session, "visuals", "v1.html")), "patch snapshots v1");

const child = spawn(process.execPath, [server, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
let browser;
const frameText = (page) => page.frameLocator("#visual-frame").locator("#content").textContent();
try {
  const url = await new Promise((ok, no) => { let out = ""; const t = setTimeout(() => no(new Error("no ready")), 5000);
    child.stdout.on("data", (c) => { out += c; const l = out.split("\n").find((s) => s.includes('"type":"ready"')); if (l) { clearTimeout(t); ok(JSON.parse(l).url); } }); });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.locator("#visualize").click();
  await page.waitForFunction(() => document.body.classList.contains("visualize"));
  await page.frameLocator("#visual-frame").locator("#content").waitFor();
  assert.equal(await frameText(page), "Version one");

  writeFileSync(join(session, "visual.html"), html("Version two", "#fff3e0"));
  patch({ visual: { version: 2, note: "sidebar collapsible" } });
  writeFileSync(join(session, "visual.html"), html("Version three", "#e8f5e9"));
  patch({ visual: { version: 3, note: "mobile nav" } });
  await page.waitForFunction(() => document.querySelectorAll("#visual-hist .vh-item").length === 3);
  await page.waitForFunction(() => document.querySelector("#visual-frame").contentDocument === null || true);
  await page.frameLocator("#visual-frame").locator("#content", { hasText: "Version three" }).waitFor();
  const idx = JSON.parse(readFileSync(join(session, "visuals", "index.json"), "utf8"));
  assert.deepEqual(idx.map((e) => e.version), [1, 2, 3]);
  if (shots) await page.screenshot({ path: join(shots, "1-history.png") });

  // wheel down over the list steps to older versions
  const rail = page.locator("#visual-hist");
  await rail.hover(); await page.mouse.wheel(0, 120);
  await page.frameLocator("#visual-frame").locator("#content", { hasText: "Version two" }).waitFor();
  await page.mouse.wheel(0, 300); await page.waitForTimeout(300); await page.mouse.wheel(0, 120);
  await page.frameLocator("#visual-frame").locator("#content", { hasText: "Version one" }).waitFor();
  assert.match(await page.locator("#visual-strip .viewing").textContent(), /Viewing v1/);
  if (shots) await page.screenshot({ path: join(shots, "2-viewing-v1.png") });
  // wheel up goes newer; clicking an item jumps
  await page.mouse.wheel(0, -120);
  await page.frameLocator("#visual-frame").locator("#content", { hasText: "Version two" }).waitFor();
  await page.locator('.vh-item[data-v="3"]').click();
  await page.frameLocator("#visual-frame").locator("#content", { hasText: "Version three" }).waitFor();
  assert.equal(await page.locator("#visual-strip .viewing").count(), 0);

  // restore stages feedback
  await page.locator('.vh-item[data-v="1"]').click();
  await page.locator("#vh-restore").click();
  await page.waitForFunction(() => /visual \+1 msg/.test(document.querySelector("#staged-list").textContent));
  assert.match(await page.locator("aside .msg.staged").textContent(), /Restore v1/);
  await page.locator("#vh-current").click();

  // aside collapse
  const w0 = (await page.locator("#visual").boundingBox()).width;
  await page.locator("#aside-toggle").click();
  assert.equal(await page.locator("aside").isVisible(), false);
  const w1 = (await page.locator("#visual").boundingBox()).width;
  assert.ok(w1 > w0 + 300, `visual grows when the panel hides (${w0} -> ${w1})`);
  if (shots) await page.screenshot({ path: join(shots, "3-panel-hidden.png") });
  await page.keyboard.press("Alt+p");
  assert.equal(await page.locator("aside").isVisible(), true);

  // mobile viewport
  await page.locator("#vp-mobile").click();
  assert.equal(Math.round((await page.locator("#visual-frame").boundingBox()).width), 390);
  // full screen
  await page.locator("#vis-full").click();
  const box = await page.locator("#visual").boundingBox();
  assert.ok(box.width >= 1390 && box.height >= 850, `full screen fills the window (${box.width}x${box.height})`);
  if (shots) await page.screenshot({ path: join(shots, "4-fullscreen-mobile.png") });
  await page.locator("#vp-desktop").click();
  assert.ok((await page.locator("#visual-frame").boundingBox()).width > 1000);
  if (shots) await page.screenshot({ path: join(shots, "5-fullscreen-desktop.png") });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.body.classList.contains("visual-full"));

  // prefs survive reload
  await page.locator("#vp-mobile").click(); await page.locator("#aside-toggle").click();
  await page.reload(); await page.frameLocator("#visual-frame").locator("#content").waitFor();
  assert.ok(await page.evaluate(() => document.body.classList.contains("aside-off") && document.body.classList.contains("vp-mobile")));
  await page.locator("#aside-toggle").click(); await page.locator("#vp-desktop").click();

  // older server (no /visuals, no snapshots): history comes from the browser's own copies
  rmSync(join(session, "visuals"), { recursive: true });
  await page.reload(); await page.frameLocator("#visual-frame").locator("#content").waitFor();
  await page.waitForFunction(() => document.querySelectorAll("#visual-hist .vh-item").length >= 3);
  await page.locator('.vh-item[data-v="2"]').click();
  await page.frameLocator("#visual-frame").locator("#content", { hasText: "Version two" }).waitFor();

  // progress tracker: automatic stages + agent steps + stall warning
  await page.locator("#tracker .stage").first().waitFor();
  assert.match(await page.locator("#tracker").textContent(), /Interview · round 1 · 0\/1/);
  assert.match(await page.locator("#tracker").textContent(), /Visual · v3/);
  const old = new Date(Date.now() - 4 * 60 * 1000).toISOString();
  patch({ visual: { drawing: { seq: 1 } }, steps: { title: "Drawing v4", items: [{ label: "Read state", status: "done" }, { label: "Layout", status: "active" }, { label: "Components", status: "todo" }] } });
  await page.waitForFunction(() => /1\/3/.test(document.querySelector("#tracker").textContent) && /Layout/.test(document.querySelector("#tracker").textContent));
  assert.match(await page.locator("#visual-strip .right").textContent(), /step 2\/3 Layout/);
  if (shots) await page.screenshot({ path: join(shots, "6-tracker-drawing.png") });
  // backdate both the draw and the steps: the page should call it out
  const st = JSON.parse(readFileSync(join(session, "state.json"), "utf8")); st.visual.drawing.since = old; st.steps.at = old; writeFileSync(join(session, "state.json"), JSON.stringify(st));
  await page.waitForTimeout(6000);
  await page.waitForFunction(() => /may be stuck/.test(document.querySelector("#tracker").textContent), null, { timeout: 15000 });
  if (shots) await page.screenshot({ path: join(shots, "7-tracker-stalled.png") });
  // file activity clears it
  writeFileSync(join(session, "visual.html"), html("Version four (drawing)", "#fff"));
  await page.waitForFunction(() => !/may be stuck/.test(document.querySelector("#tracker").textContent) && /Last activity/.test(document.querySelector("#tracker").textContent), null, { timeout: 15000 });
  await page.keyboard.press("Alt+t"); assert.equal(await page.locator("#tracker").isVisible(), false); await page.keyboard.press("Alt+t");

  assert.deepEqual(errors, []);
  console.log("fork ui e2e: passed (history+wheel, restore, panel toggle, mobile, full screen, prefs, local fallback)");
} finally { await browser?.close(); child.kill(); }
