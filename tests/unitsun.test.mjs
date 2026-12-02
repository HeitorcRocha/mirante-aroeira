// O sol de uma unidade de verdade (tour/unitsun.js): planta orientada e
// espelhada como na torre, brises e divisórias da fachada e o horizonte de
// prédios, árvores e morros visto de cada andar. Só Node, sem navegador.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { plans } from "../data/plans.js";
import { tower } from "../data/tower.js";
import { buildModel, checkModel, DIM } from "../tour/geometry.js";
import { planBalcony, planAzimuth, unitAzimuth, facadeSunHours, unitSunHours, balconyEye, buildSite } from "../tour/tower.js";
import { sunPosition } from "../tour/sun.js";
import {
  mirrorPlan, unitPlan, facadeShades, horizonProfile, horizonAt, sunHidden, unitHorizon, cityOf,
} from "../tour/unitsun.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const byId = (id) => tower.units.find((u) => u.id === id);
const angDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const area = (p) => p.rooms.reduce((s, r) => s + r.r.reduce((t, [, , w, h]) => t + w * h, 0), 0);

/* ------------------------------------------------------------- pureza -- */

test("tour/unitsun.js é puro: sem three.js, sem node:, sem require", () => {
  const src = fs.readFileSync(path.join(ROOT, "tour/unitsun.js"), "utf8");
  assert.doesNotMatch(src, /from\s+["']three/);
  // só imports: o comentário do módulo cita "node:" de propósito
  assert.doesNotMatch(src, /(from\s+|import\s*\(\s*)["']node:/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
});

/* --------------------------------------------------- planta da unidade -- */

test("unitPlan: em toda unidade a varanda aponta para a fachada dela", () => {
  for (const u of tower.units) {
    const p = unitPlan(tower, u, plans);
    assert.ok(p, `unidade ${u.id} sem planta`);
    assert.ok(angDiff(planAzimuth(p), unitAzimuth(tower, u)) < 1e-6,
      `unidade ${u.id}: varanda a ${planAzimuth(p)}°, fachada a ${unitAzimuth(tower, u)}°`);
    assert.equal(p.unit, u.id);
    assert.equal(p.flip, !!u.flip);
    assert.equal(p.id, u.plan);
  }
});

test("unitPlan: frente e fundos da mesma planta têm o norte oposto", () => {
  // 1601 (frente, varanda a norte) e 1602 (fundos, varanda a sul): três suítes, sem espelho
  const a = unitPlan(tower, byId(1601), plans), b = unitPlan(tower, byId(1602), plans);
  assert.equal(angDiff(a.north, b.north), 180);
  // a planta-tipo do tour (north 0) já é a da 1601
  assert.equal(a.north, 0);
  assert.equal(b.north, 180);
});

test("unitPlan: unidade espelhada usa a planta espelhada; sem flip, a planta é a mesma", () => {
  const sem = unitPlan(tower, byId(701), plans), com = unitPlan(tower, byId(702), plans);
  const base = plans.find((p) => p.id === "dois-quartos");
  assert.deepEqual(sem.rooms, base.rooms);
  assert.notDeepEqual(com.rooms, base.rooms);
  // a varanda do dois-quartos fica no canto esquerdo (0 a 5 m de 9 m); espelhada, no direito
  const b0 = planBalcony(base), b1 = planBalcony(com);
  assert.equal(b1.side, b0.side);
  assert.ok(Math.abs(b1.from - (b0.frontage - b0.to)) < 1e-9 && Math.abs(b1.to - (b0.frontage - b0.from)) < 1e-9,
    `varanda espelhada em ${b1.from}..${b1.to}`);
});

test("unitPlan: a planta de toda combinação usada na torre passa em checkModel", () => {
  const seen = new Set();
  for (const u of tower.units) {
    const key = `${u.plan}|${u.facade}|${!!u.flip}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const problems = checkModel(buildModel(unitPlan(tower, u, plans)));
    assert.deepEqual(problems, [], `${key}: ${problems.join("; ")}`);
  }
  assert.ok(seen.size >= 5, `poucas combinações conferidas: ${[...seen]}`);
});

test("unitPlan: unidade sem planta ou nula devolve null", () => {
  assert.equal(unitPlan(tower, null, plans), null);
  assert.equal(unitPlan(tower, { ...byId(1601), plan: "nao-existe" }, plans), null);
});

/* ------------------------------------------------------------ espelhar -- */

test("mirrorPlan: espelhar duas vezes volta à planta original", () => {
  for (const p of plans) for (const axis of ["x", "y"]) {
    const back = mirrorPlan(mirrorPlan(p, axis), axis);
    for (const k of ["rooms", "outer", "inner", "glass", "rail", "doors", "fits"]) {
      assert.deepEqual(back[k], p[k], `${p.id} em ${axis}: ${k} mudou`);
    }
    // rot ausente vale 0: na volta ele pode voltar escrito como 0
    const norm = (fs) => fs.map((f) => ({ ...f, rot: f.rot || 0 }));
    assert.deepEqual(norm(back.furniture), norm(p.furniture), `${p.id} em ${axis}: móveis mudaram`);
    assert.equal(back.north, (p.north || 0) % 360);
  }
});

test("mirrorPlan: a área e as medidas externas não mudam", () => {
  for (const p of plans) for (const axis of ["x", "y"]) {
    const m = mirrorPlan(p, axis);
    assert.equal(m.w, p.w);
    assert.equal(m.h, p.h);
    assert.ok(Math.abs(area(m) - area(p)) < 1e-9, `${p.id} em ${axis}: área ${area(m)} != ${area(p)}`);
  }
});

test("mirrorPlan: espelhar em x leva o que estava à esquerda para a direita", () => {
  const p = plans.find((q) => q.id === "dois-quartos");
  const m = mirrorPlan(p, "x");
  // a varanda (0..5 em x) vai para 4..9
  const v = m.rooms.find((r) => r.floor === "deck").r[0];
  assert.deepEqual(v, [4, 0, 5, 1.5]);
  // porta de vão horizontal: a dobradiça troca de ponta, o lado de abertura fica
  const d0 = p.doors[1], d1 = m.doors[1];
  assert.equal(d1.hinge, d0.hinge ? 0 : 1);
  assert.equal(d1.side, d0.side);
  assert.ok(Math.abs(d1.at[0] - (p.w - d0.at[0] - d0.w)) < 1e-9);
  // norte refletido
  assert.equal(m.north, (360 - p.north) % 360);
});

test("mirrorPlan: eixo inválido é recusado", () => {
  assert.throws(() => mirrorPlan(plans[0], "z"), /eixo/);
});

/* ------------------------------------------------------ sombras da fachada -- */

test("facadeShades: brises na frente dos quartos, do lado de fora da parede", () => {
  for (const u of [byId(1601), byId(701), byId(702), byId(302)]) {
    const p = unitPlan(tower, u, plans);
    const bal = planBalcony(p);
    const brises = facadeShades(p).filter((s) => s.part === "brise");
    const wing = (bal.from > 1e-6 ? bal.from : 0) + (bal.to < bal.frontage - 1e-6 ? bal.frontage - bal.to : 0);
    // uma lâmina a cada 0,5 m de fachada sem varanda
    assert.ok(Math.abs(brises.length - Math.round(wing / 0.5)) <= 1, `${u.id}: ${brises.length} brises para ${wing} m`);
    for (const b of brises) {
      const fora = b.y1 <= -DIM.outer / 2 + 1e-9 || b.y0 >= p.h + DIM.outer / 2 - 1e-9
        || b.x1 <= -DIM.outer / 2 + 1e-9 || b.x0 >= p.w + DIM.outer / 2 - 1e-9;
      assert.ok(fora, `${u.id}: brise dentro da planta ${JSON.stringify(b)}`);
      assert.ok(b.x0 < b.x1 && b.y0 < b.y1 && b.z0 < b.z1);
      assert.equal(b.z1, DIM.ceiling);
    }
  }
});

test("facadeShades: varanda que encosta na divisa ganha divisória; o studio, nas duas pontas", () => {
  const studio = facadeShades(unitPlan(tower, byId(302), plans)).filter((s) => s.part === "divisoria");
  assert.equal(studio.length, 2, "a varanda do studio ocupa a largura toda");
  const suites = facadeShades(unitPlan(tower, byId(1601), plans)).filter((s) => s.part === "divisoria");
  assert.equal(suites.length, 1, "a varanda gourmet começa na divisa e acaba no quarto");
  for (const d of [...studio, ...suites]) assert.ok(d.x0 < d.x1 && d.y0 < d.y1);
});

/* ------------------------------------------------------------ horizonte -- */

const vazio = { boxes: [], hills: [], trees: [] };
const torreSemEntorno = { ...tower, north: 0 };

// Olho a 20 m: acima de todos os vizinhos baixos e árvores de buildSite (até
// 14 m), que horizonProfile sempre inclui. Assim só o prédio do teste conta.
const ALTO = 20;
const predioNorte = { ...vazio, boxes: [{ x0: -20, x1: 20, y0: -130, y1: -100, z0: 0, z1: 50 }] };

test("horizonProfile: um prédio a norte aparece na altura angular certa", () => {
  // prédio de 50 m a 100 m ao norte (y negativo), visto a 20 m de altura
  const q = horizonProfile(torreSemEntorno, predioNorte, { x: 0, y: 0, z: ALTO });
  const esperado = Math.atan2(50 - ALTO, 100) * 180 / Math.PI;
  assert.ok(Math.abs(horizonAt(q, 0) - esperado) < 0.05, `norte: ${horizonAt(q, 0)} != ${esperado}`);
  assert.ok(horizonAt(q, 180) < 1e-9, "ao sul não há nada");
  // os vizinhos de buildSite são todos mais baixos que o olho
  assert.ok(buildSite(tower).neighbors.every((n) => n.z1 < ALTO));
});

test("horizonProfile: o norte da torre gira o perfil", () => {
  const eye = { x: 0, y: 0, z: ALTO };
  const city = predioNorte;
  // com north = 90 a frente da torre (y negativo) olha para oeste (270°)
  const q = horizonProfile({ ...tower, north: 90 }, city, eye);
  assert.ok(horizonAt(q, 270) > 15, `oeste: ${horizonAt(q, 270)}`);
});

test("horizonProfile: o que fica abaixo dos olhos não tapa nada", () => {
  const q = horizonProfile(torreSemEntorno, predioNorte, { x: 0, y: 0, z: 100 });
  assert.ok(Math.abs(horizonAt(q, 0)) < 1e-9, `norte: ${horizonAt(q, 0)}`);
});

test("horizonProfile: valores finitos, entre 0 e 90 graus, em todas as direções", () => {
  const u = byId(302);
  const p = horizonProfile(tower, cityOf(tower), balconyEye(tower, u, plans));
  assert.equal(p.elev.length, 360);
  for (const e of p.elev) assert.ok(Number.isFinite(e) && e >= 0 && e < 90, `elevação ${e}`);
});

test("horizonProfile: quanto mais alto o andar, mais baixo o horizonte", () => {
  // a mesma coluna de três suítes, 13º e 16º andar
  const baixo = unitHorizon(tower, plans, byId(1301)), alto = unitHorizon(tower, plans, byId(1601));
  let maior = 0;
  for (let i = 0; i < 360; i++) {
    assert.ok(alto.elev[i] <= baixo.elev[i] + 1e-6, `azimute ${i}: ${alto.elev[i]} > ${baixo.elev[i]}`);
    if (baixo.elev[i] > alto.elev[i] + 0.05) maior++;
  }
  assert.ok(maior > 30, "a diferença entre os andares aparece em várias direções");
});

test("horizonAt: interpola entre as fatias e aceita azimute fora de 0 a 360", () => {
  const elev = new Float32Array(360);
  elev[10] = 2; elev[11] = 4;
  const p = { step: 1, elev };
  assert.equal(horizonAt(p, 10), 2);
  assert.equal(horizonAt(p, 10.5), 3);
  assert.equal(horizonAt(p, 370), 2);
  assert.equal(horizonAt(p, -350), 2);
  assert.equal(horizonAt(null, 10), 0);
  assert.equal(horizonAt(p, NaN), 0);
});

test("sunHidden: só com o sol acima do horizonte do céu e abaixo dos prédios", () => {
  const elev = new Float32Array(360).fill(5);
  const p = { step: 1, elev };
  assert.equal(sunHidden(p, { azimuth: 90, elevation: 3 }), true);
  assert.equal(sunHidden(p, { azimuth: 90, elevation: 8 }), false);
  assert.equal(sunHidden(p, { azimuth: 90, elevation: -2 }), false, "à noite não é 'escondido'");
});

test("unitHorizon: guarda em cache e a cidade é sorteada uma vez", () => {
  assert.equal(unitHorizon(tower, plans, byId(1601)), unitHorizon(tower, plans, byId(1601)));
  assert.equal(cityOf(tower), cityOf(tower));
});

test("buildCity uma vez e o perfil de uma unidade cabem num toque (< 1 s)", () => {
  const t0 = performance.now();
  horizonProfile(tower, cityOf(tower), balconyEye(tower, byId(1001), plans));
  assert.ok(performance.now() - t0 < 1000);
});

/* ------------------------------------------------------- horas de sol -- */

test("facadeSunHours: com horizonte nunca dá mais sol; horizonte a 90° zera", () => {
  for (const az of [0, 90, 180, 270]) for (let m = 1; m <= 12; m++) {
    const livre = facadeSunHours(az, m);
    assert.ok(facadeSunHours(az, m, undefined, () => 4) <= livre);
    assert.equal(facadeSunHours(az, m, undefined, () => 90), 0);
    assert.equal(facadeSunHours(az, m, undefined, () => 0), livre);
  }
});

test("unitSunHours: no andar baixo os vizinhos tiram sol em algum mês", () => {
  const u = byId(302), p = unitHorizon(tower, plans, u);
  const hz = (a) => horizonAt(p, a);
  let tirou = false;
  for (let m = 1; m <= 12; m++) {
    const com = unitSunHours(tower, u, m, hz), sem = unitSunHours(tower, u, m);
    assert.ok(com <= sem, `mês ${m}: ${com} > ${sem}`);
    if (com < sem) tirou = true;
  }
  assert.ok(tirou, "o 3º andar perde sol baixo para os vizinhos em pelo menos um mês");
  // o caso usado no teste de navegador: abril, 6h30, sol a leste baixo
  const s = sunPosition({ month: 4, hour: 6.5 });
  assert.ok(s.elevation > 0 && sunHidden(p, s), `abril 6h30: sol a ${s.elevation}°, horizonte ${horizonAt(p, s.azimuth)}°`);
});

/* ---------------------------------------- espelho: casos escritos à mão -- */
// A ida e volta não pega erro simétrico (esquecer de trocar side ou rot passa
// nas duas viagens). Aqui cada regra tem o valor esperado escrito.

test("mirrorPlan em x: móvel com costas à direita passa a ter costas à esquerda", () => {
  const p = plans.find((q) => q.id === "dois-quartos");
  const i = p.furniture.findIndex((f) => f.rot === 90);
  assert.ok(i >= 0, "a planta tem móvel com rot 90");
  const f = p.furniture[i], m = mirrorPlan(p, "x").furniture[i];
  assert.equal(m.rot, 270);
  assert.ok(Math.abs(m.x - (p.w - f.x - f.w)) < 1e-9);
  assert.equal(m.y, f.y);
});

test("mirrorPlan em x: porta em parede vertical muda de lado e abre para o lado oposto", () => {
  const p = { ...plans[0], w: 10, h: 6, doors: [{ wall: "v", at: [2, 1], w: 0.8, hinge: 0, side: 1 }] };
  const d = mirrorPlan(p, "x").doors[0];
  assert.deepEqual(d.at, [8, 1]);
  assert.equal(d.side, -1);
  assert.equal(d.hinge, 0, "a dobradiça fica na mesma ponta do vão (o vão não muda de sentido)");
});

test("mirrorPlan em y: móveis 0/180 trocam, rot ausente vira 180, porta horizontal abre para o outro lado", () => {
  const p = {
    ...plans[0], w: 10, h: 6,
    furniture: [{ type: "sofa", x: 1, y: 1, w: 2, h: 0.9, rot: 0 }, { type: "mesa", x: 4, y: 2, w: 1, h: 1 }],
    doors: [{ wall: "h", at: [3, 2], w: 0.8, hinge: 1, side: 1 }, { wall: "v", at: [5, 1], w: 0.9, hinge: 0, side: 1 }],
    north: 30,
  };
  const m = mirrorPlan(p, "y");
  assert.equal(m.furniture[0].rot, 180);
  assert.equal(m.furniture[0].y, 6 - 1 - 0.9);
  assert.equal(m.furniture[1].rot, 180, "sem rot (0) também gira");
  // porta em parede horizontal: muda de linha e abre para o outro lado
  assert.deepEqual(m.doors[0].at, [3, 4]);
  assert.equal(m.doors[0].side, -1);
  assert.equal(m.doors[0].hinge, 1);
  // porta em parede vertical: o vão é espelhado ao longo de y e a dobradiça troca de ponta
  assert.deepEqual(m.doors[1].at, [5, 6 - 1 - 0.9]);
  assert.equal(m.doors[1].hinge, 1);
  assert.equal(m.doors[1].side, 1);
  assert.equal(m.north, 150);
});
