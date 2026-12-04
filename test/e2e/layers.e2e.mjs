// End to end check of routing, named layers and arrow callouts. Needs the local test Postgres (see test/helpers.js).
//   node test/e2e/layers.e2e.mjs
import { createRequire } from "node:module";
import { createServer } from "vite";
import { startApi } from "./server.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const api = await startApi(4010);
const vite = await createServer({ configFile: false, root: process.cwd(), server: { port: 5199 }, logLevel: "error",
  plugins: [(await import("@vitejs/plugin-react")).default()] });
await vite.listen();
const browser = await chromium.launch();
let fails = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : "")); if (!ok) fails++; };
const open = async (hash) => {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })).newPage();
  page.on("pageerror", (e) => { console.log("PAGEERROR", e.message); fails++; });
  await page.goto(`http://localhost:5199/test/e2e/harness.html?user=user_josh${hash}`); return page;
};
try {
  /* routes: the bare URL lists plans; #board is gone */
  const home = await open("");
  await home.getByRole("button", { name: /Disco Pizza/ }).waitFor();
  check("bare URL lists plans with a link to the simple version", (await home.getByRole("button", { name: "Open the simple floor plan version" }).count()) === 1);
  await home.getByRole("button", { name: /Disco Pizza/ }).click();
  await home.waitForSelector("g.it");
  check("picking a plan opens it", home.url().endsWith("#" + api.planId));
  const old = await open("#board");
  await old.waitForSelector("#home");
  check("#board is no longer a route", true);

  const p = await open("#" + api.planId);
  await p.waitForSelector("g.it");
  const click = async (name) => p.getByRole("button", { name, exact: true }).click();

  /* default layers, plus one added by hand */
  const chips = async () => (await p.locator(".layerbar .chip").allTextContents()).join(",");
  check("plan starts with the five default layers", (await chips()) === "Floor,Ceiling,Walls,Electrical,Plumbing", await chips());
  check("no finish, outlet or floor/ceiling tools left", (await p.getByRole("button", { name: /Add outlet|Add floor|Add ceiling|finishes/i }).count()) === 0);
  await click("Layers");
  await p.getByLabel("New layer name").fill("Appliances"); await p.getByRole("button", { name: "Add layer" }).click();
  await click("Close");
  check("new layer appears as a chip", (await chips()).endsWith("Appliances"));

  /* arrows with freeform labels */
  const sheet = await p.locator("svg#plan").boundingBox();
  const drag = async (x0, y0, x1, y1) => { await p.mouse.move(sheet.x + x0, sheet.y + y0); await p.mouse.down(); await p.mouse.move(sheet.x + x1, sheet.y + y1, { steps: 5 }); await p.mouse.up(); };
  await p.getByLabel("Working layer").selectOption({ label: "Electrical" });
  await click("Add arrow");
  await p.mouse.click(sheet.x + 600, sheet.y + 200);
  await p.waitForSelector('g[data-layer="callouts"] g.it');
  check("a plain click drops a ready-made arrow and leaves the tool", (await p.locator("g[data-i] circle.vh").count()) === 2 && (await p.getByRole("button", { name: "Add arrow", exact: true }).count()) === 1);
  const tipDot = p.locator("g[data-i] circle.vh").nth(1), before = await tipDot.boundingBox();
  await p.mouse.move(before.x + before.width / 2, before.y + before.height / 2); await p.mouse.down();
  await p.mouse.move(before.x + 80, before.y + 90, { steps: 6 }); await p.mouse.up();
  const after = await p.locator("g[data-i] circle.vh").nth(1).boundingBox();
  check("dragging the end dot moves the tip", Math.abs(after.x - before.x) > 40 && Math.abs(after.y - before.y) > 40);
  await p.getByLabel("Arrow label").fill("dropped"); await p.getByLabel("Arrow label").blur();
  await click("Add arrow");
  await drag(300, 250, 420, 330);
  await p.waitForFunction(() => document.querySelectorAll('g[data-layer="callouts"] g.it').length === 2);
  check("arrow drawn", (await p.locator('g[data-layer="callouts"] g.it').count()) === 2);
  await p.getByLabel("Arrow label").waitFor();
  check("label box is focused for typing", await p.getByLabel("Arrow label").evaluate((e) => e === document.activeElement));
  await p.keyboard.type("30 amp outlet");
  await p.getByLabel("Arrow label").blur();
  check("freeform label shows beside the arrow", /30 amp outlet/.test(await p.locator('g[data-layer="callouts"]').textContent()));
  await click("Add arrow");
  await drag(300, 500, 200, 450);
  await p.getByLabel("Arrow label").fill("stainless steel"); await p.getByLabel("Arrow label").blur();
  await p.getByLabel("Layer", { exact: true }).selectOption({ label: "Walls" });
  check("second arrow drawn and moved to Walls", (await p.locator('g[data-layer="callouts"] g.it').count()) === 3);
  await p.getByLabel("Color #2563eb").click();
  check("color swatch recolors the arrow", (await p.locator('g[data-layer="callouts"] path[fill="#2563eb"]').count()) === 1);
  await p.getByRole("button", { name: "Layer color" }).click();
  check("Layer color goes back to the layer's color", (await p.locator('g[data-layer="callouts"] path[fill="#2563eb"]').count()) === 0);
  await p.getByLabel("Color #dc2626").click();
  await p.keyboard.press("Escape");

  /* layer visibility hides only that layer's arrows */
  await p.locator(".layerbar .chip", { hasText: "Electrical" }).click();
  check("hiding Electrical hides its arrows only", (await p.locator('g[data-layer="callouts"] g.it').count()) === 1 && !/30 amp/.test(await p.locator('g[data-layer="callouts"]').textContent()));
  await p.locator(".layerbar .chip", { hasText: "Electrical" }).click();
  check("showing it brings the arrows back", (await p.locator('g[data-layer="callouts"] g.it').count()) === 3);

  /* duplicate copies the arrow with its label */
  await p.locator('g[data-layer="callouts"] g.it').first().locator("path.shit").first().click({ force: true });
  await p.keyboard.press("Control+d");
  check("duplicate makes another arrow", (await p.locator('g[data-layer="callouts"] g.it').count()) === 4);
  await p.screenshot({ path: process.env.SHOT || "/tmp/layers.png" });

  /* save, reload, still there */
  await p.getByRole("button", { name: "Save for everyone" }).click();
  await p.waitForFunction(() => /Saved for everyone/.test(document.querySelector(".savestate").textContent));
  const saved = await (await fetch(`http://localhost:4010/api/board?p=plans/${api.planId}/layout`, { headers: { Authorization: "Bearer tok:user_josh" } })).json();
  check("saved layout carries arrows and layers", saved.state.callouts?.length === 4 && saved.state.layers?.length === 6 && !saved.state.outlets && !saved.state.finishes);
  check("labels are saved as typed", saved.state.callouts.some((c) => c.text === "30 amp outlet") && saved.state.callouts.some((c) => c.text === "stainless steel") && saved.state.callouts.some((c) => c.color === "#dc2626"));
  const again = await open("#" + api.planId);
  await again.waitForSelector("g.it");
  check("reload shows the arrows", (await again.locator('g[data-layer="callouts"] g.it').count()) === 4);

  /* DXF layers */
  const [dl] = await Promise.all([again.waitForEvent("download"), again.getByRole("button", { name: "Export DXF" }).click()]);
  const txt = await (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
  check("DXF uses the named layer", /\nELECTRICAL\n/.test(txt) && /\nWALLS\n/.test(txt));
} catch (e) { console.log("ERROR", e); fails++; }
await browser.close(); await vite.close(); await api.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
