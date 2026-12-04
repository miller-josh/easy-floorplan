// End to end check of routing, named layers, finishes and outlets. Needs the local test Postgres (see test/helpers.js).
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

  /* layers and finishes */
  await click("Layers and finishes");
  await p.getByLabel("New layer name").fill("Electrical"); await p.getByRole("button", { name: "Add layer" }).click();
  await p.getByLabel("New layer name").fill("Finishes"); await p.getByRole("button", { name: "Add layer" }).click();
  await p.getByLabel("New finish name").fill("Oak plank"); await p.getByLabel("New finish surface").selectOption("floor"); await p.getByLabel("New finish color").fill("#b5651d");
  await p.getByRole("button", { name: "Add finish" }).click();
  await p.getByLabel("New finish name").fill("White paint"); await p.getByLabel("New finish surface").selectOption("ceiling");
  await p.getByRole("button", { name: "Add finish" }).click();
  await p.getByLabel("New finish name").fill("Brick"); await p.getByLabel("New finish surface").selectOption("wall"); await p.getByLabel("New finish color").fill("#a0452a");
  await p.getByRole("button", { name: "Add finish" }).click();
  check("two layers and three finishes listed", (await p.getByLabel("Layer name", { exact: true }).count()) === 2 && (await p.getByLabel("Finish name", { exact: true }).count()) === 3);
  await click("Close");
  check("layer chips appear", (await p.locator(".layerbar .chip").count()) === 2);
  await p.getByLabel("Working layer").selectOption({ label: "Electrical" });

  /* outlets with amps */
  const sheet = await p.locator("svg#plan").boundingBox();
  await click("Add outlet");
  await p.getByLabel("Outlet amps").selectOption("30");
  await p.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 2);
  await p.waitForSelector('g[data-layer="outlets"] g.it');
  check("outlet placed with 30A label", /30A/.test(await p.locator('g[data-layer="outlets"]').textContent()));
  await p.keyboard.press("Escape");
  check("inspector shows amps field", (await p.getByLabel("Amps", { exact: true }).inputValue()) === "30");
  await p.getByLabel("Amps", { exact: true }).fill("50"); await p.getByLabel("Amps", { exact: true }).blur();
  check("changing amps updates the label", /50A/.test(await p.locator('g[data-layer="outlets"]').textContent()));
  await p.getByLabel("Volts", { exact: true }).selectOption("240");
  check("240V shown on the outlet", /50A 240V/.test(await p.locator('g[data-layer="outlets"]').textContent()));
  await p.keyboard.press("Control+d");
  check("duplicate makes a second outlet", (await p.locator('g[data-layer="outlets"] g.it').count()) === 2);

  /* floor area with a finish */
  await click("Add floor");
  await p.mouse.move(sheet.x + 200, sheet.y + 200); await p.mouse.down(); await p.mouse.move(sheet.x + 330, sheet.y + 300, { steps: 4 }); await p.mouse.up();
  await p.waitForSelector('g[data-layer="areas"] g.it');
  check("floor area drawn", (await p.locator('g[data-layer="areas"] g.it').count()) === 1);
  await p.getByLabel("Finish", { exact: true }).selectOption({ label: "Oak plank" });
  const fill = await p.locator('g[data-layer="areas"] path[fill]').first().getAttribute("fill");
  check("floor finish colors the area", fill === "#b5651d", fill);
  check("floor area is on the working layer", (await p.getByLabel("Layer", { exact: true }).inputValue()) !== "");

  /* wall finish */
  await p.getByLabel("Find an item").fill("Wall piece");
  await p.locator(".lsel").first().click();
  await p.getByLabel("Finish", { exact: true }).selectOption({ label: "Brick" });
  check("wall finish applied", (await p.locator('g[data-layer="walls"] path[fill="#a0452a"]').count()) >= 1);
  await p.getByLabel("Find an item").fill("");

  /* layer visibility */
  await p.locator(".layerbar .chip", { hasText: "Electrical" }).click();
  check("hiding Electrical hides outlets and floor area", (await p.locator('g[data-layer="outlets"] g.it').count()) === 0 && (await p.locator('g[data-layer="areas"] g.it').count()) === 0);
  await p.locator(".layerbar .chip", { hasText: "Electrical" }).click();

  await p.screenshot({ path: "/tmp/claude-0/s/489139402655/scratchpad/layers.png" });
  /* save, reload, still there */
  await p.getByRole("button", { name: "Save for everyone" }).click();
  await p.waitForFunction(() => /Saved for everyone/.test(document.querySelector(".savestate").textContent));
  const saved = await (await fetch(`http://localhost:4010/api/board?p=plans/${api.planId}/layout`, { headers: { Authorization: "Bearer tok:user_josh" } })).json();
  check("saved layout carries outlets, areas, layers, finishes", saved.state.outlets?.length === 2 && saved.state.areas?.length === 1 && saved.state.layers?.length === 2 && saved.state.finishes?.length === 3 && Object.keys(saved.state.fin || {}).length === 2, JSON.stringify(Object.keys(saved.state)));
  const again = await open("#" + api.planId);
  await again.waitForSelector("g.it");
  check("reload shows the outlets", (await again.locator('g[data-layer="outlets"] g.it').count()) === 2);

  /* DXF layers */
  const [dl] = await Promise.all([again.waitForEvent("download"), again.getByRole("button", { name: "Export DXF" }).click()]);
  const txt = await (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
  check("DXF uses the named layer", /\nELECTRICAL\n/.test(txt));
} catch (e) { console.log("ERROR", e); fails++; }
await browser.close(); await vite.close(); await api.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
