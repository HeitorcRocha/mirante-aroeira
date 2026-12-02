// O tour aberto a partir de uma unidade do espelho (?unidade=): planta
// orientada e espelhada como na torre, sol e sombra dos vizinhos daquela
// unidade, e a faixa que diz de qual apartamento é o sol. Navegador real;
// sem navegador (ou sem WebGL) os testes se pulam.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { plans } from "../data/plans.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".mp4": "video/mp4", ".json": "application/json",
};

let chromium = null, browser = null, server = null, base = "", motivoSkip = "";

before(async () => {
  try { ({ chromium } = await import("playwright-core")); } catch { motivoSkip = "playwright-core não instalado"; return; }
  for (const channel of ["msedge", "chrome"]) {
    try {
      browser = await chromium.launch({ channel, headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
      break;
    } catch { /* tenta o próximo */ }
  }
  if (!browser) { motivoSkip = "nenhum navegador do sistema (Edge/Chrome) disponível"; return; }
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end("404"); return; }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
});

// Abre uma página já pronta. `motion: true` liga as animações (sem reduced-motion).
async function abrir(t, url, { viewport = { width: 1280, height: 800 }, motion = false, tour = true } = {}) {
  if (!browser) { t.skip(motivoSkip); return null; }
  const ctx = await browser.newContext({ viewport, reducedMotion: motion ? "no-preference" : "reduce" });
  const page = await ctx.newPage();
  const problemas = [];
  page.on("pageerror", (e) => problemas.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    // o aviso de GPU do swiftshader não é do site
    if ((m.type() === "error" || m.type() === "warning") && !/GPU stall|swiftshader|GL Driver Message/i.test(m.text())) problemas.push(`console.${m.type()}: ${m.text()}`);
  });
  page.on("requestfailed", (r) => problemas.push(`requestfailed: ${r.url()}`));
  page.on("response", (r) => { if (r.status() >= 400) problemas.push(`HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(`${base}/${url}`, { waitUntil: "load" });
  if (tour) {
    await page.waitForFunction(() => window.MiranteTour || !document.querySelector("#t-fallback").hidden, null, { timeout: 15000 });
    if (await page.locator("#t-fallback").isVisible()) { await ctx.close(); t.skip("este navegador não tem WebGL"); return null; }
  }
  return { ctx, page, problemas };
}
const ocioso = (page) => page.waitForFunction(() => window.MiranteTour.busy === false, null, { timeout: 20000 });

const tour = (page) => page.evaluate(() => ({
  unit: window.MiranteTour.unit, plan: window.MiranteTour.plan, north: window.MiranteTour.north, sun: window.MiranteTour.sun,
}));
async function luz(page, mes, hora) {
  await page.selectOption("#t-month", String(mes));
  await page.evaluate((h) => { const el = document.querySelector("#t-hour"); el.value = String(h); el.dispatchEvent(new Event("input", { bubbles: true })); }, hora);
}

test("navegador: ?unidade=1602 abre a planta da unidade, com a varanda a sul e a faixa da unidade", { timeout: 60000 }, async (t) => {
  const s = await abrir(t, "tour.html?unidade=1602");
  if (!s) return;
  const { page, ctx, problemas } = s;
  try {
    const e = await tour(page);
    assert.equal(e.unit, 1602);
    assert.equal(e.plan, "tres-suites");
    assert.equal(e.north, 180, "a fachada dos fundos olha para o sul");
    const faixa = page.locator("#t-unit");
    assert.equal(await faixa.isVisible(), true);
    const texto = await faixa.innerText();
    assert.match(texto, /Apartamento 1602/);
    assert.match(texto, /16º andar/);
    assert.match(texto, /varanda a sul/);
    assert.match(texto, /ilustrativa/);
    assert.equal(await page.locator("#t-espelho").getAttribute("href"), "espelho.html?unidade=1602");
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("unidade"), "1602");
    assert.equal(url.searchParams.get("planta"), "tres-suites");
    assert.match(await page.title(), /1602/);
  } finally { await ctx.close(); }
  assert.deepEqual(problemas, []);
});

test("navegador: na mesma hora, o sol da 1602 (fundos) vem do lado oposto ao da 1601 (frente); a 1601 é a planta-tipo", { timeout: 90000 }, async (t) => {
  const dirDe = async (url) => {
    const s = await abrir(t, url);
    if (!s) return null;
    try { await luz(s.page, 6, 10); return (await tour(s.page)).sun.dir; } finally { await s.ctx.close(); }
  };
  const frente = await dirDe("tour.html?unidade=1601");
  if (!frente) return;
  const fundos = await dirDe("tour.html?unidade=1602");
  const tipo = await dirDe("tour.html?planta=tres-suites");
  // north 0 -> 180: o sol gira 180° em volta da vertical (x e z trocam de sinal, a altura fica)
  assert.ok(Math.abs(fundos[0] + frente[0]) < 0.01 && Math.abs(fundos[2] + frente[2]) < 0.01, `${frente} x ${fundos}`);
  assert.ok(Math.abs(fundos[1] - frente[1]) < 0.01);
  assert.deepEqual(tipo, frente, "a planta-tipo das três suítes já tem a varanda a norte, como a 1601");
});

test("navegador: unidade espelhada (702) abre sem erro e com o norte da fachada", { timeout: 60000 }, async (t) => {
  const s = await abrir(t, "tour.html?unidade=702");
  if (!s) return;
  const { page, ctx, problemas } = s;
  try {
    const e = await tour(page);
    assert.equal(e.unit, 702);
    assert.equal(e.plan, "dois-quartos");
    assert.equal(e.north, 0);
    // modo caminhar também funciona na planta espelhada
    await page.click("#t-mode-caminhar");
    await ocioso(page);
    assert.equal(await page.evaluate(() => window.MiranteTour.mode), "caminhar");
  } finally { await ctx.close(); }
  assert.deepEqual(problemas, []);
});

test("navegador: no 3º andar, em abril às 6h30, o sol está atrás dos vizinhos; na planta-tipo não", { timeout: 90000 }, async (t) => {
  const s = await abrir(t, "tour.html?unidade=302");
  if (!s) return;
  try {
    await luz(s.page, 4, 6.5);
    const e = await tour(s.page);
    assert.equal(e.sun.hidden, true);
    assert.equal(e.sun.visible, false);
    assert.equal(e.sun.intensity, 0);
    assert.match(await s.page.locator("#t-sun-out").innerText(), /atrás dos prédios vizinhos/);
    assert.match(await s.page.locator("#t-hour").getAttribute("aria-valuetext"), /prédios vizinhos/);
    // mais tarde o sol sobe acima deles
    await luz(s.page, 4, 9);
    const depois = await tour(s.page);
    assert.equal(depois.sun.hidden, false);
    assert.ok(depois.sun.intensity > 0);
  } finally { await s.ctx.close(); }
  const tipo = await abrir(t, "tour.html?planta=studio");
  if (!tipo) return;
  try {
    await luz(tipo.page, 4, 6.5);
    const e = await tour(tipo.page);
    assert.equal(e.sun.hidden, false, "sem unidade não há vizinhos");
    assert.equal(e.sun.visible, true);
    assert.doesNotMatch(await tipo.page.locator("#t-sun-out").innerText(), /vizinhos/);
  } finally { await tipo.ctx.close(); }
});

test("navegador: ?unidade= inválido é ignorado: planta-tipo, sem faixa e sem erro", { timeout: 90000 }, async (t) => {
  for (const q of ["unidade=abc", "unidade=99999", "unidade=0x516", "unidade=1302.0", "unidade=", "planta=studio&unidade=9999"]) {
    const s = await abrir(t, `tour.html?${q}`);
    if (!s) return;
    try {
      const e = await tour(s.page);
      assert.equal(e.unit, null, q);
      assert.equal(await s.page.locator("#t-unit").isHidden(), true, q);
    } finally { await s.ctx.close(); }
    assert.deepEqual(s.problemas, [], q);
  }
});

test("navegador: com ?planta e ?unidade de tipologias diferentes, vale a unidade", { timeout: 60000 }, async (t) => {
  const s = await abrir(t, "tour.html?planta=studio&unidade=1602");
  if (!s) return;
  try {
    const e = await tour(s.page);
    assert.equal(e.unit, 1602);
    assert.equal(e.plan, "tres-suites");
    assert.equal(new URL(s.page.url()).searchParams.get("planta"), "tres-suites", "o endereço é corrigido");
  } finally { await s.ctx.close(); }
});

test("navegador: trocar de planta no seletor sai da unidade (faixa some, endereço sem ?unidade)", { timeout: 60000 }, async (t) => {
  const s = await abrir(t, "tour.html?unidade=1602");
  if (!s) return;
  const { page, ctx, problemas } = s;
  try {
    await page.selectOption("#t-planta", "studio");
    await page.waitForFunction(() => window.MiranteTour.plan === "studio");
    const e = await tour(page);
    assert.equal(e.unit, null);
    assert.equal(e.north, plans.find((p) => p.id === "studio").north, "volta ao norte da planta-tipo");
    assert.equal(await page.locator("#t-unit").isHidden(), true);
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("unidade"), null);
    assert.equal(url.searchParams.get("planta"), "studio");
    assert.equal(await page.locator("#t-espelho").getAttribute("href"), "espelho.html?planta=studio");
  } finally { await ctx.close(); }
  assert.deepEqual(problemas, []);
});

test("navegador (375x812): a faixa da unidade não estoura a tela", { timeout: 60000 }, async (t) => {
  const s = await abrir(t, "tour.html?unidade=1602", { viewport: { width: 375, height: 812 } });
  if (!s) return;
  try {
    const o = await s.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert.ok(o.sw <= o.cw, `rolagem horizontal: ${o.sw} > ${o.cw}`);
    // a faixa fica no cabeçalho do painel, à vista sem abrir a gaveta
    assert.equal(await s.page.locator("#t-unit").isVisible(), true);
  } finally { await s.ctx.close(); }
  assert.deepEqual(s.problemas, []);
});

test("navegador: ?unidade= inválido também sai do endereço", { timeout: 60000 }, async (t) => {
  const s = await abrir(t, "tour.html?planta=dois-quartos&unidade=abc");
  if (!s) return;
  try {
    const url = new URL(s.page.url());
    assert.equal(url.searchParams.get("unidade"), null);
    assert.equal(url.searchParams.get("planta"), "dois-quartos");
  } finally { await s.ctx.close(); }
});

test("navegador: sem WebGL, ?unidade= mostra a planta da unidade na mensagem de alternativa", { timeout: 60000 }, async (t) => {
  if (!browser) return t.skip(motivoSkip);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await ctx.newPage();
    // sem contexto WebGL o three não cria o renderizador e a página cai na alternativa
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return /webgl/i.test(String(kind)) ? null : real.call(this, kind, ...rest);
      };
    });
    await page.goto(`${base}/tour.html?unidade=1602`, { waitUntil: "load" });
    await page.waitForFunction(() => !document.querySelector("#t-fallback").hidden, null, { timeout: 10000 });
    assert.equal(await page.locator("#t-planta").inputValue(), "tres-suites");
    assert.match(await page.title(), /Três suítes/);
  } finally { await ctx.close(); }
});
