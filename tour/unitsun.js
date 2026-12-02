/**
 * O sol de uma unidade de verdade, não da planta-tipo.
 *
 * O tour 3D (tour.js) desenha a planta como está em data/plans.js. Quando o
 * visitante chega pelo espelho de vendas, com ?unidade=, o sol tem de bater
 * como bate naquele apartamento: com a varanda virada para a fachada dele,
 * com a planta espelhada se a unidade é espelhada, com os brises e as
 * divisórias da fachada fazendo sombra e com os prédios ao redor tapando o
 * sol baixo, conforme o andar.
 *
 * Módulo puro, como tour/tower.js e tour/city.js: não importa three.js nem
 * nada de "node:". Roda no navegador e no Node (testes).
 *
 *   unitPlan(tower, unit, plans)   a planta como ela fica na unidade: espelhada
 *                                  se preciso e com o "north" que põe a varanda
 *                                  na direção real da fachada
 *   mirrorPlan(plan, axis)         a planta espelhada em x ou em y
 *   facadeShades(plan)             brises e divisórias da fachada, no sistema
 *                                  da planta, para fazerem sombra no tour
 *   horizonProfile(tower, city, eye)  altura angular dos prédios, árvores e
 *                                  morros vistos de um ponto, por azimute
 *   horizonAt(profile, azimuth)    a altura do horizonte numa direção
 *   unitHorizon(tower, plans, unit)   o perfil visto da varanda da unidade,
 *                                  guardado em cache
 *
 * A cidade é a mesma da vista da varanda (tour/city.js): FICTÍCIA. A sombra
 * dos vizinhos é ilustrativa, coerente com a vista, e não um estudo de
 * insolação do terreno real.
 */
import { planOf, planBalcony, unitAzimuth, balconyEye, buildSite, DIM as TOWER_DIM } from "./tower.js";
import { DIM } from "./geometry.js";
import { cityOf, terrainHeight } from "./city.js";

export { cityOf };

const RAD = Math.PI / 180;
const EPS = 1e-6;
const mod360 = (a) => ((a % 360) + 360) % 360;
// arredonda o resíduo de ponto flutuante e troca -0 por 0
const round = (v) => Math.round(v * 1e6) / 1e6 + 0;

/* ------------------------------------------------------------ espelhar -- */

/**
 * A planta espelhada. axis "x" troca esquerda e direita (x -> w - x); axis
 * "y" troca o alto e o baixo (y -> h - y). Portas, móveis e o norte são
 * espelhados junto, para a planta continuar coerente (checkModel passa).
 */
export function mirrorPlan(plan, axis) {
  if (axis !== "x" && axis !== "y") throw new Error(`eixo de espelho inválido: ${axis}`);
  const W = plan.w, H = plan.h, mx = axis === "x";
  const P = ([x, y]) => (mx ? [round(W - x), y] : [x, round(H - y)]);
  const R = ([x, y, w, h]) => (mx ? [round(W - x - w), y, w, h] : [x, round(H - y - h), w, h]);
  const S = ([x1, y1, x2, y2]) => [...P([x1, y1]), ...P([x2, y2])];
  const door = (d) => {
    const along = (d.wall === "h") === mx;          // o eixo da porta é o espelhado?
    if (along) {
      // o vão continua na mesma parede, com o início do outro lado; a dobradiça troca de ponta
      const at = mx ? [round(W - d.at[0] - d.w), d.at[1]] : [d.at[0], round(H - d.at[1] - d.w)];
      return { ...d, at, hinge: d.hinge ? 0 : 1 };
    }
    // a parede da porta é cortada pelo espelho: muda de lugar e a folha abre para o outro lado
    return { ...d, at: P(d.at), side: -d.side };
  };
  const ROT = mx ? { 90: 270, 270: 90 } : { 0: 180, 180: 0 };
  return {
    ...plan,
    rooms: plan.rooms.map((room) => ({ ...room, r: room.r.map(R), ...(room.at ? { at: P(room.at) } : {}) })),
    outer: plan.outer.map((pts) => pts.map(P)),
    inner: plan.inner.map(S),
    glass: plan.glass.map(S),
    rail: plan.rail.map((pts) => pts.map(P)),
    doors: plan.doors.map(door),
    fits: (plan.fits || []).map(R),
    furniture: (plan.furniture || []).map((f) => {
      const [x, y, w, h] = R([f.x, f.y, f.w, f.h]);
      const rot = f.rot || 0;                       // ausente = 0 (costas para cima)
      const turned = ROT[rot] ?? rot;
      // só grava rot quando ele existe ou muda, para a ida e volta devolver o original
      return { ...f, x, y, w, h, ...(f.rot !== undefined || turned !== rot ? { rot: turned } : {}) };
    }),
    // reflexo vertical: o ângulo horário vira o oposto; horizontal: 180 menos ele
    north: mod360(mx ? -(plan.north || 0) : 180 - (plan.north || 0)),
  };
}

/** Eixo da planta que corre ao longo da fachada, pelo lado da varanda. */
const alongAxis = (side) => (side === "cima" || side === "baixo" ? "x" : "y");

/**
 * A planta como ela fica nesta unidade da torre: espelhada ao longo da
 * fachada se a unidade tem flip, e com o "north" calculado para a varanda
 * apontar exatamente para a fachada da unidade (planAzimuth = unitAzimuth).
 * A geometria não gira: o tour continua desenhando a planta de pé e só o
 * norte (sol e bússola) muda.
 * @returns {object | null} uma planta no formato de data/plans.js, com
 *          `unit` (o número) e `flip`; null se a unidade ou a planta faltam
 */
export function unitPlan(tower, unit, plans) {
  const base = unit && planOf(unit, plans);
  const bal = base && planBalcony(base);
  if (!bal) return null;
  const plan = unit.flip ? mirrorPlan(base, alongAxis(bal.side)) : base;
  const b = planBalcony(plan);
  return { ...plan, north: mod360(b.angle - unitAzimuth(tower, unit)), unit: unit.id, flip: !!unit.flip };
}

/* ------------------------------------------------------ sombras da fachada -- */

/**
 * Brises e divisórias da fachada, como em tour/tower.js (buildTower), no
 * sistema da planta e com a altura do pé-direito do tour.
 *   brise      lâminas verticais na frente dos quartos (os trechos da
 *              fachada sem varanda), a cada 0,5 m, do lado de fora
 *   divisoria  parede cheia na ponta da varanda que encosta na divisa da
 *              unidade (a varanda do vizinho ou a lateral da torre)
 * @returns {{ x0, y0, x1, y1, z0, z1, part: "brise" | "divisoria" }[]}
 */
export function facadeShades(plan) {
  const bal = planBalcony(plan);
  if (!bal) return [];
  const W = plan.w, H = plan.h, F = bal.frontage;
  const z = { z0: 0, z1: DIM.ceiling };
  // trecho [u0, u1] ao longo da fachada (sentido horário, como planBalcony) e
  // [v0, v1] para fora dela (v negativo = para dentro da planta)
  const at = (u0, u1, v0, v1) => {
    switch (bal.side) {
      case "direita": return { x0: W + v0, x1: W + v1, y0: u0, y1: u1, ...z };
      case "baixo": return { x0: W - u1, x1: W - u0, y0: H + v0, y1: H + v1, ...z };
      case "esquerda": return { x0: -v1, x1: -v0, y0: H - u1, y1: H - u0, ...z };
      default: return { x0: u0, x1: u1, y0: -v1, y1: -v0, ...z };
    }
  };
  const out = [];
  const half = DIM.outer / 2;
  const v0 = half + 0.05, v1 = half + TOWER_DIM.wing - 0.08;     // fora da parede, como o recuo da torre
  const wings = [];
  if (bal.from > EPS) wings.push([0, bal.from]);
  if (bal.to < F - EPS) wings.push([bal.to, F]);
  for (const [a, b] of wings) {
    for (let s = a + TOWER_DIM.fin / 2; s < b - 0.05; s += TOWER_DIM.fin) {
      out.push({ ...at(s - 0.03, s + 0.03, v0, v1), part: "brise" });
    }
  }
  // divisórias logo depois da borda da planta, para não cobrir o guarda-corpo
  if (bal.from <= EPS) out.push({ ...at(-half - 0.08, -half, -bal.depth, v1), part: "divisoria" });
  if (bal.to >= F - EPS) out.push({ ...at(F + half, F + half + 0.08, -bal.depth, v1), part: "divisoria" });
  return out;
}

/* ------------------------------------------------------------ horizonte -- */

/**
 * Altura angular (graus acima do horizonte) do que tapa a vista em cada
 * direção, vista do ponto eye: prédios da cidade, vizinhos e árvores de
 * buildSite, e os morros. Só conta o que fica acima dos olhos, porque só isso
 * pode tapar um sol acima do horizonte.
 * @param {object} tower  data/tower.js (usa slab e north)
 * @param {object} city   buildCity(tower)
 * @param {{ x: number, y: number, z: number }} eye  no sistema da laje
 * @param {{ step?: number }} [opts]  largura de cada fatia, em graus
 * @returns {{ step: number, elev: Float32Array }}  elev[i] vale para o azimute i * step
 */
export function horizonProfile(tower, city, eye, { step = 1 } = {}) {
  const n = Math.round(360 / step);
  const elev = new Float32Array(n);
  const north = tower.north || 0;
  const bin = (raw) => Math.round(mod360(raw - north) / step) % n;
  const put = (raw, e) => { const i = bin(raw); if (e > elev[i]) elev[i] = e; };

  const site = buildSite(tower);
  const solids = [
    ...city.boxes,
    ...site.neighbors,
    // copa das árvores como uma caixa um pouco menor que o círculo
    ...site.trees.map((t) => ({ x0: t.x - t.r * 0.8, x1: t.x + t.r * 0.8, y0: t.y - t.r * 0.8, y1: t.y + t.r * 0.8, z1: t.h })),
    ...(city.trees || []).map((t) => ({ x0: t.x - t.r * 0.8, x1: t.x + t.r * 0.8, y0: t.y - t.r * 0.8, y1: t.y + t.r * 0.8, z1: t.h })),
  ];

  for (const b of solids) {
    if (!(b.z1 > eye.z)) continue;
    if (eye.x > b.x0 && eye.x < b.x1 && eye.y > b.y0 && eye.y < b.y1) continue;
    // faixa de direções (ângulo cru, 0 = -y da laje, horário) que a caixa ocupa
    const ang = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]
      .map(([x, y]) => Math.atan2(x - eye.x, -(y - eye.y)) / RAD);
    const ref = ang[0];
    let lo = 0, hi = 0;
    for (const a of ang) {
      const d = ((a - ref + 540) % 360) - 180;       // diferença em (-180, 180]
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    const k0 = Math.floor((ref + lo) / step), k1 = Math.ceil((ref + hi) / step);
    for (let k = k0; k <= k1; k++) {
      const raw = k * step;
      const t = rayRect(eye.x, eye.y, Math.sin(raw * RAD), -Math.cos(raw * RAD), b);
      if (t === null) continue;
      put(raw, Math.atan2(b.z1 - eye.z, Math.max(t, 0.5)) / RAD);
    }
  }

  // morros: marcha ao longo de cada direção
  if (city.hills && city.hills.length) {
    for (let i = 0; i < n; i++) {
      const raw = i * step + north;
      const dx = Math.sin(raw * RAD), dy = -Math.cos(raw * RAD);
      let best = elev[i];
      for (let d = 600; d <= 9000; d += d < 3000 ? 100 : 200) {
        const zt = terrainHeight(city, eye.x + dx * d, eye.y + dy * d);
        if (zt <= eye.z) continue;
        const e = Math.atan2(zt - eye.z, d) / RAD;
        if (e > best) best = e;
      }
      elev[i] = best;
    }
  }
  return { step, elev };
}

/** Distância ao longo do raio (ox, oy) + t(dx, dy) até entrar no retângulo, ou null. */
function rayRect(ox, oy, dx, dy, r) {
  let t0 = 0, t1 = Infinity;
  for (const [o, d, a, b] of [[ox, dx, r.x0, r.x1], [oy, dy, r.y0, r.y1]]) {
    if (Math.abs(d) < 1e-12) {
      if (o < a || o > b) return null;
    } else {
      let ta = (a - o) / d, tb = (b - o) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) return null;
    }
  }
  return t0;
}

/** Altura do horizonte (graus) no azimute dado (0 = norte, horário), interpolada. */
export function horizonAt(profile, azimuth) {
  if (!profile || !Number.isFinite(azimuth)) return 0;
  const { step, elev } = profile;
  const f = mod360(azimuth) / step;
  const i = Math.floor(f) % elev.length, j = (i + 1) % elev.length;
  const k = f - Math.floor(f);
  return elev[i] * (1 - k) + elev[j] * k;
}

/** O sol, acima do horizonte do céu, está escondido atrás do que há em volta? */
export function sunHidden(profile, sun) {
  return sun.elevation > 0 && sun.elevation <= horizonAt(profile, sun.azimuth);
}

/* ---------------------------------------------------------------- cache -- */

// O perfil de cada unidade fica guardado (a cidade, em cityOf, também).
const profiles = new WeakMap();

/** O horizonte visto da varanda da unidade, ou null se ela não tem varanda. */
export function unitHorizon(tower, plans, unit) {
  if (!unit) return null;
  let byUnit = profiles.get(tower);
  if (!byUnit) profiles.set(tower, (byUnit = new Map()));
  if (byUnit.has(unit.id)) return byUnit.get(unit.id);
  const eye = balconyEye(tower, unit, plans);
  const p = eye ? horizonProfile(tower, cityOf(tower), eye) : null;
  byUnit.set(unit.id, p);
  return p;
}
