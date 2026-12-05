import {
  ALL_HOLES, BX, COLS, GAP, P, WORLD_H, isRailCol, derive, holeName, holePos, insertedHoles, insertion, isIC, pinDefs, pinPos, railHole, simulate, stripHole,
  type BWire, type Board, type End, type Hole, type LedState, type Part, type PartType,
} from '../logic/breadboard';
import { coverToString, minimize } from '../logic/qm';

export interface BbHooks {
  getMain: () => { vars: string[]; values: number[] };
  sendExpr: (expr: string) => void;
  reduced: () => boolean;
}

const NS = 'http://www.w3.org/2000/svg';
// Tinkercad 跳線色票（黑、紅、橘、黃、綠、青、藍、紫、粉、棕、灰、白）
const WIRE_COLORS = ['#3C4043', '#E72324', '#FD8002', '#FAE005', '#45B44D', '#75CDDB', '#009CE5', '#7E3C96', '#D72A86', '#A77C51', '#979FA2', '#FFFFFF'];
const LED_COLORS = ['#e5484d', '#2e9e5b', '#e0a100', '#2f81d8'];
const fmtOhm = (o: number, short = false) => (o >= 1000 ? `${o / 1000}k` : `${o}`) + (short ? '' : ' Ω');
const OHMS = [100, 220, 330, 1000, 4700, 10000];
const SW_LABELS = 'ABCDE';
const LED_LABELS = 'FGHJ';

interface Item { type: PartType; name: string; sub: string; cat: string; kw: string }
const ITEMS: Item[] = [
  { type: '7404', name: '74HC04', sub: '六組 NOT 反相器', cat: '邏輯 IC', kw: '7404 not inverter 反相' },
  { type: '7408', name: '74HC08', sub: '四組 AND 且閘', cat: '邏輯 IC', kw: '7408 and 且' },
  { type: '7432', name: '74HC32', sub: '四組 OR 或閘', cat: '邏輯 IC', kw: '7432 or 或' },
  { type: '7400', name: '74HC00', sub: '四組 NAND 反且閘', cat: '邏輯 IC', kw: '7400 nand 反且' },
  { type: '7402', name: '74HC02', sub: '四組 NOR 反或閘', cat: '邏輯 IC', kw: '7402 nor 反或' },
  { type: '7486', name: '74HC86', sub: '四組 XOR 互斥或', cat: '邏輯 IC', kw: '7486 xor 互斥' },
  { type: 'DIP', name: 'DIP 開關', sub: '4 位，跨在溝槽上當輸入', cat: '輸入輸出', kw: 'dip switch input 輸入 開關' },
  { type: 'SW', name: '撥動開關', sub: '單一輸入：撥到左或右', cat: '輸入輸出', kw: 'switch input 輸入 開關' },
  { type: 'LED', name: 'LED', sub: '輸出：長腳是陽極', cat: '輸入輸出', kw: 'led output 輸出 燈' },
  { type: 'RES', name: '電阻', sub: '220 Ω，LED 要串聯一顆', cat: '被動元件', kw: 'resistor 電阻' },
  { type: 'BAT', name: '電源供應器', sub: '5.00 V，紅＋ 黑－', cat: '電源', kw: 'power supply battery 電源 電池' },
];

const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

// 電阻色環（兩位有效數字 + 倍率 + 金）
const BAND = ['#1a1a1a', '#7a4a21', '#d33', '#e8802a', '#e8c92a', '#2e9e5b', '#2f6fd8', '#8a4fd0', '#888', '#fff'];
function bands(ohms: number): string[] {
  let e = 0, v = ohms;
  while (v >= 100) { v /= 10; e++; }
  v = Math.round(v);
  return [BAND[Math.floor(v / 10) % 10], BAND[v % 10], BAND[Math.min(9, e)], '#c9a227'];
}

const icName = (t: string) => `74HC${t.slice(2)}`;
function partArt(p: Part): string {
  const t = p.type;
  if (isIC(t)) {
    let s = '';
    for (let i = 0; i < 7; i++) s += `<rect class="bb-leg" x="${i * P - 1.6}" y="-1.5" width="3.2" height="7"/><rect class="bb-leg" x="${i * P - 1.6}" y="${GAP - 5.5}" width="3.2" height="7"/>`;
    s += `<rect class="bb-icb" x="-5" y="4.5" width="${6 * P + 10}" height="${GAP - 9}" rx="1.5"/><path class="bb-notch" d="M-5 ${GAP / 2 - 4.5}a4.5 4.5 0 0 1 0 9z"/><circle class="bb-dot" cx="1.5" cy="${GAP - 9}" r="1.7"/>`;
    s += `<text class="bb-ict" x="${3 * P + 2}" y="${GAP / 2 + 3.2}" text-anchor="middle">${icName(t)}</text>`;
    return s;
  }
  switch (t) {
    case 'DIP': {
      let s = `<rect class="bb-dipb" x="-6" y="3" width="${3 * P + 12}" height="${GAP - 6}" rx="1"/><text class="bb-dipt" x="-3.5" y="11.5">ON</text>`;
      for (let k = 0; k < 4; k++) {
        const on = ((p.bits ?? 0) >> k) & 1;
        s += `<rect class="bb-slot" x="${k * P - 3}" y="14" width="6" height="13"/><rect class="bb-slide" data-k="${k}" x="${k * P - 3}" y="${on ? 14 : 21}" width="6" height="6"/><text class="bb-dipn" x="${k * P}" y="${GAP - 6}" text-anchor="middle">${k + 1}</text>`;
      }
      return s;
    }
    case 'LED':
      // 原點 = 陽極（長腳），陰極在右邊一格
      return `<path class="bb-wl" d="M0 0V-14"/><path class="bb-wl" d="M${P} 0V-10l-2-4"/><rect class="bb-ledrim" x="-3" y="-17" width="${P + 6}" height="3.2" rx=".8"/><path class="bb-dome" d="M-1.5 -17v-8a8.5 8.5 0 0 1 17 0v8z" style="--c:${p.color ?? LED_COLORS[0]}"/>`;
    case 'RES': {
      const bs = bands(p.ohms ?? 220);
      return `<path class="bb-wl" d="M0 0H${4 * P}"/><rect class="bb-resb" x="${P * 1.1}" y="-4.2" width="${P * 1.8}" height="8.4" rx="4.2"/>${bs.map((c, i) => `<rect x="${P * 1.1 + 5 + i * 4.6}" y="-4.2" width="1.7" height="8.4" fill="${c}"/>`).join('')}`;
    }
    case 'SW':
      return `<rect class="bb-swb" x="-6" y="-14" width="${2 * P + 12}" height="11" rx="1.5"/><rect class="bb-swt" x="-1" y="-11" width="${2 * P + 2}" height="5" rx="1"/><rect class="bb-knob" x="0" y="-12.5" width="${P - 1}" height="8" rx="1"/>` +
        [0, 1, 2].map((i) => `<rect class="bb-leg" x="${i * P - 1.4}" y="-3" width="2.8" height="4"/>`).join('');
    default:
      // 實驗室電源供應器：原點 = 紅色＋接線柱，黑色－在右邊一格
      return `<rect class="bb-psu" x="-74" y="-120" width="150" height="132" rx="3"/><rect class="bb-psu2" x="-74" y="-30" width="150" height="42" rx="0"/>
        <rect class="bb-lcd" x="-66" y="-112" width="88" height="32"/><text class="bb-lcdt" x="-59" y="-89">5.00 V</text>
        <rect class="bb-lcd" x="-66" y="-72" width="88" height="32"/><text class="bb-lcdt bb-amp" x="-59" y="-49">0.00 mA</text>
        <circle class="bb-knobc" cx="48" cy="-96" r="12"/><path class="bb-knobl" d="M48 -96l-6 7"/><circle class="bb-knobc" cx="48" cy="-56" r="12"/><path class="bb-knobl" d="M48 -56l-6 7"/><circle cx="66" cy="-112" r="2" fill="#4caf50"/>
        <rect class="bb-onsw" x="-64" y="-6" width="30" height="13" rx="6.5"/><circle cx="-41" cy="0.5" r="5.5" fill="#4a4a4a"/><text class="bb-psut" x="-59" y="3">ON</text>
        <text class="bb-psut" x="${P + 22}" y="-8">VOLTAGE</text><text class="bb-psut" x="${P + 22}" y="-2">SUPPLY</text>
        <circle cx="0" cy="0" r="5.5" fill="#e53935"/><circle cx="0" cy="0" r="2.2" fill="#8e1b1b"/><circle cx="${P}" cy="0" r="5.5" fill="#424242"/><circle cx="${P}" cy="0" r="2.2" fill="#111"/>`;
  }
}
/** 零件外框（世界座標，未旋轉）：用來決定「符合畫面」的範圍 */
function partBox(p: Part): { x0: number; y0: number; x1: number; y1: number } {
  if (p.type === 'BAT') return { x0: -78, y0: -124, x1: 80, y1: 16 };
  if (p.type === 'LED') return { x0: -6, y0: -36, x1: P + 6, y1: 4 };
  return { x0: -10, y0: -18, x1: 8 * P, y1: GAP + 6 };
}

export function initBreadboard(root: HTMLElement, hooks: BbHooks) {
  const b: Board = { parts: [], wires: [] };
  let nid = 1;
  type Sel = { k: 'part' | 'wire'; id: number } | null;
  let sel: Sel = null;
  let running = false;
  let freshPart = -1, freshWire = -1;
  const view = { x: 0, y: 0, k: 1 };
  let fitted = false;

  root.innerHTML = `
  <div class="bb-app">
    <div class="bb-stage">
      <div class="bb-canvas card" id="bb-canvas">
        <svg id="bb-svg" class="bb-svg" role="application" aria-label="麵包板工作平面">
          <g id="bb-world"><g id="bb-static"></g><g id="bb-parts"></g><g id="bb-wires"></g><g id="bb-over"><circle id="bb-ring" class="bb-ring" r="6"/></g></g>
        </svg>
        <div class="bb-float">
          <button class="bb-pill" id="bb-run" aria-pressed="false"><svg class="bb-play" viewBox="0 0 16 16" width="15" height="15"><path id="bb-run-ic" d="M4 2.2v11.6L13.6 8z"/></svg><span id="bb-run-t">模擬</span></button>
          <button class="bb-more" id="bb-more" aria-label="更多" aria-expanded="false"><svg viewBox="0 0 16 16" width="16" height="16"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg></button>
          <div class="bb-menu" id="bb-menu" role="menu">
            <button id="bb-demo" role="menuitem">放入範例</button><button id="bb-fit" role="menuitem">符合畫面</button><button id="bb-zin" role="menuitem">放大</button><button id="bb-zout" role="menuitem">縮小</button><button id="bb-clear" role="menuitem" class="danger">清空</button>
          </div>
        </div>
        <div class="bb-tip" id="bb-tip" role="tooltip"></div>
        <div class="bb-sel" id="bb-sel"></div>
        <div class="bb-msg" id="bb-msg" aria-live="polite"></div>
      </div>
      <aside class="bb-panel card">
        <div class="bb-tabs" id="bb-tabs"><button class="on" data-tab="parts">零件</button><button data-tab="out">推導結果</button><span class="bb-tabthumb"></span></div>
        <div class="bb-tabbody" id="bb-parts-tab">
          <input id="bb-search" type="text" class="bb-search" placeholder="搜尋零件" autocomplete="off" spellcheck="false" />
          <div id="bb-list" class="bb-list"></div>
          <p class="bb-note">拖到麵包板上；IC 與 DIP 開關要跨在中央溝槽。電源供應器的紅、黑接線柱要拉跳線到＋、－電源軌。</p>
        </div>
        <div class="bb-tabbody" id="bb-out-tab" hidden></div>
      </aside>
    </div>
  </div>`;
  const $ = <T extends Element>(s: string) => root.querySelector(s) as T;
  const svg = $<SVGSVGElement>('#bb-svg'), world = $<SVGGElement>('#bb-world'), gParts = $<SVGGElement>('#bb-parts'), gWires = $<SVGGElement>('#bb-wires');
  const gOver = $<SVGGElement>('#bb-over'), ring = $<SVGCircleElement>('#bb-ring');
  const canvas = $<HTMLElement>('#bb-canvas'), tip = $<HTMLElement>('#bb-tip'), selBar = $<HTMLElement>('#bb-sel'), msg = $<HTMLElement>('#bb-msg');
  const reduced = hooks.reduced;

  // ---- 靜態：麵包板 ----
  (() => {
    const L = BX - 22, Rr = BX + (COLS - 1) * P + 22;
    let s = `<rect class="bb-board" x="${L - 6}" y="5" width="${Rr - L + 12}" height="${WORLD_H - 3}"/>`;
    s += `<rect class="bb-groove" x="${L - 6}" y="131" width="${Rr - L + 12}" height="18"/>`;
    // 電源軌：每排 25 孔（5 孔一組），外側是 −（黑線）、內側是 ＋（紅線）；上下兩組各自獨立
    const rx0 = BX - 8, rx1 = BX + 28 * P + 8;
    for (const [y, c] of [[14, 'k'], [42, 'r'], [238, 'k'], [266, 'r']] as const) s += `<rect class="bb-line ${c}" x="${rx0}" y="${y - 0.6}" width="${rx1 - rx0}" height="1.2"/>`;
    for (const [t, y, c] of [['−', 21, 'k'], ['+', 35, 'r'], ['−', 245, 'k'], ['+', 259, 'r']] as const)
      for (const x of [L + 4, Rr - 4]) s += `<text class="bb-sign ${c}" x="${x}" y="${y + 3}" text-anchor="middle">${t}</text>`;
    for (let c = 0; c < COLS; c++) for (const y of [52, 229]) s += `<text class="bb-lab" transform="translate(${BX + c * P} ${y}) rotate(-90)" text-anchor="middle" dy="1.8">${c + 1}</text>`;
    const rowLab = (l: string, y: number) => [L + 4, Rr - 4].map((x) => `<text class="bb-lab" transform="translate(${x} ${y}) rotate(-90)" text-anchor="middle" dy="1.8">${l}</text>`).join('');
    'jihgf'.split('').forEach((l, i) => { s += rowLab(l, holePos(stripHole(0, 0, i)).y); });
    'edcba'.split('').forEach((l, i) => { s += rowLab(l, holePos(stripHole(1, 0, i)).y); });
    void isRailCol;
    for (const h of ALL_HOLES) { const q = holePos(h); s += `<circle class="bb-hole" cx="${q.x}" cy="${q.y}" r="1.75"/>`; }
    $<SVGGElement>('#bb-static').innerHTML = s;
  })();

  // ---- 座標 ----
  const applyView = () => world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  const toWorld = (cx: number, cy: number) => {
    const r = svg.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };
  const toScreen = (x: number, y: number) => {
    const r = svg.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    return { x: r.left - cr.left + view.x + x * view.k, y: r.top - cr.top + view.y + y * view.k };
  };
  function fitTarget() {
    const r = svg.getBoundingClientRect();
    let x0 = BX - 30, y0 = -8, x1 = BX + (COLS - 1) * P + 30, y1 = WORLD_H + 2;
    for (const p of b.parts) {
      const bx = partBox(p);
      for (const [dx, dy] of [[bx.x0, bx.y0], [bx.x1, bx.y0], [bx.x0, bx.y1], [bx.x1, bx.y1]]) {
        const a = (p.rot * Math.PI) / 180, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
        const x = p.x + dx * c - dy * sn, y = p.y + dx * sn + dy * c;
        x0 = Math.min(x0, x - 8); x1 = Math.max(x1, x + 8); y0 = Math.min(y0, y - 8); y1 = Math.max(y1, y + 8);
      }
    }
    const k = Math.min((r.width * 0.9) / (x1 - x0), (r.height * 0.86) / (y1 - y0));
    return { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k };
  }
  function fit() {
    const r = svg.getBoundingClientRect();
    if (!r.width) return;
    Object.assign(view, fitTarget());
    fitted = true;
    applyView();
    renderSelBar();
  }
  const zoomAt = (f: number, sx: number, sy: number) => {
    const w = toWorld(sx, sy);
    view.k = Math.max(0.5, Math.min(7, view.k * f));
    const r = svg.getBoundingClientRect();
    view.x = sx - r.left - w.x * view.k;
    view.y = sy - r.top - w.y * view.k;
    applyView();
    renderSelBar();
  };
  const animView = (to: { x: number; y: number; k: number }) => {
    if (reduced()) { Object.assign(view, to); applyView(); renderSelBar(); return; }
    const from = { ...view }, t0 = performance.now();
    const step = (t: number) => {
      const u = Math.min(1, (t - t0) / 220), e = 1 - Math.pow(1 - u, 4);
      view.x = from.x + (to.x - from.x) * e; view.y = from.y + (to.y - from.y) * e; view.k = from.k + (to.k - from.k) * e;
      applyView();
      if (u < 1) requestAnimationFrame(step); else renderSelBar();
    };
    requestAnimationFrame(step);
  };
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY); }, { passive: false });

  // ---- 輔助 ----
  const partOf = (id: number) => b.parts.find((p) => p.id === id)!;
  const endPos = (e: End) => ('h' in e ? holePos(e.h) : pinPos(partOf(e.p), e.n));
  const occupied = (except?: number): Set<Hole> => {
    const o = new Set<Hole>();
    insertedHoles(b).forEach((hs, id) => { if (id !== except) hs.forEach((h) => h && o.add(h)); });
    return o;
  };
  const say = (t: string) => {
    msg.textContent = t;
    msg.classList.add('on');
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => msg.classList.remove('on'), 2200);
  };
  // 跳線：貼平在板上的直線段；有折點時走折線（例如先往下再往右）
  const defaultMid = (a: { x: number; y: number }, c: { x: number; y: number }) => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 });
  const wireD = (w: BWire, a = endPos(w.a), c = endPos(w.b)) => `M${a.x} ${a.y}${(w.pts ?? []).map((q) => `L${q.x} ${q.y}`).join('')}L${c.x} ${c.y}`;
  const wireMid = (w: BWire, a: { x: number; y: number }, c: { x: number; y: number }) => (w.pts?.length ? w.pts[Math.floor((w.pts.length - 1) / 2)] : defaultMid(a, c));

  // ---- 渲染 ----
  function renderParts() {
    const sim = simulate(b);
    const insMap = insertedHoles(b);
    let s = '';
    for (const p of b.parts) {
      const cls = `bb-part t-${isIC(p.type) ? 'ic' : p.type}${sel?.k === 'part' && sel.id === p.id ? ' sel' : ''}${freshPart === p.id ? ' bb-in' : ''}`;
      const lab = p.label ? `<text class="bb-lab2" transform="rotate(${-p.rot})" x="${p.type === 'SW' ? P : p.type === 'LED' ? P / 2 : 0}" y="${p.type === 'LED' ? -30 : -20}" text-anchor="middle">${p.label}</text>` : '';
      const pins = pinDefs(p.type).map((_, n) => `<circle class="bb-pin" data-pin="${p.id}:${n}" cx="${pinDefs(p.type)[n].dx}" cy="${pinDefs(p.type)[n].dy}" r="2.4"/>`).join('');
      s += `<g class="${cls}" data-part="${p.id}" transform="translate(${p.x} ${p.y}) rotate(${p.rot})"><g class="bb-art">${partArt(p)}</g>${lab}${pins}</g>`;
    }
    freshPart = -1;
    gParts.innerHTML = s;
    // 狀態（LED、開關、IC 電源）
    for (const p of b.parts) {
      const g = gParts.querySelector<SVGGElement>(`[data-part="${p.id}"]`)!;
      if (p.type === 'LED') {
        const st: LedState = running ? sim.leds.get(p.id)?.state ?? 'off' : 'off';
        g.classList.toggle('on', st === 'on'); g.classList.toggle('burnt', st === 'burnt');
      } else if (p.type === 'SW') {
        const k = g.querySelector<SVGElement>('.bb-knob')!;
        k.style.transform = `translateX(${p.v ? P + 1 : 0}px)`;
      } else if (isIC(p.type)) g.classList.toggle('off', running && sim.unpowered.includes(p.id));
    }
    void insMap;
    msgErrors(sim.errors);
    renderWires();
    renderSelBar();
  }
  const msgErrors = (errs: string[]) => {
    const t = running && errs.length ? errs[0] : '';
    $('#bb-msg').classList.toggle('err', !!t);
    if (t) { msg.textContent = t; msg.classList.add('on'); } else if (msg.classList.contains('err')) msg.classList.remove('on');
  };
  function renderWires() {
    let s = '';
    for (const w of b.wires) {
      const a = endPos(w.a), c = endPos(w.b), d = wireD(w, a, c);
      const sl = sel?.k === 'wire' && sel.id === w.id;
      s += `<g class="bb-w${sl ? ' sel' : ''}" data-wire="${w.id}"><path class="bb-whit" d="${d}"/><path class="bb-wire${w.thick ? ' thick' : ''}${freshWire === w.id ? ' bb-draw' : ''}" pathLength="1" d="${d}" style="stroke:${w.color}"/>`;
      if (!w.thick) for (const q of [a, c]) s += `<rect class="bb-wend" x="${q.x - 2.2}" y="${q.y - 2.2}" width="4.4" height="4.4" rx="1" style="fill:${w.color}"/>`;
      if (sl) {
        const m = wireMid(w, a, c);
        s += `<circle class="bb-hd" data-hd="a" cx="${a.x}" cy="${a.y}" r="4.6"/><circle class="bb-hd" data-hd="b" cx="${c.x}" cy="${c.y}" r="4.6"/><circle class="bb-hd mid" data-hd="m" cx="${m.x}" cy="${m.y}" r="4"/>`;
      }
      s += '</g>';
    }
    freshWire = -1;
    gWires.innerHTML = s;
  }

  // ---- 選取工具列 ----
  function renderSelBar() {
    if (!sel) { selBar.classList.remove('in'); selBar.innerHTML = ''; return; }
    let pos: { x: number; y: number };
    let html: string;
    if (sel.k === 'part') {
      const p = partOf(sel.id);
      const c = isIC(p.type) || p.type === 'DIP' ? { x: p.x + (p.type === 'DIP' ? 1.5 : 3) * P, y: p.y - 4 } : p.type === 'BAT' ? { x: p.x, y: p.y - 124 } : p.type === 'RES' && p.rot % 180 ? { x: p.x - 8, y: p.y + 2 * P } : { x: p.x + pinDefs(p.type).slice(-1)[0].dx / 2, y: p.y - (p.type === 'LED' ? 36 : 14) };
      pos = toScreen(c.x, c.y);
      const prop = p.type === 'RES' ? `<div class="bb-prop"><span>電阻值　<b>${fmtOhm(p.ohms ?? 220)}</b></span><div class="bb-chips">${OHMS.map((o) => `<button class="ohm${(p.ohms ?? 220) === o ? ' on' : ''}" data-a="ohm" data-o="${o}">${fmtOhm(o, true)}</button>`).join('')}</div></div>` : '';
      html = `<button data-a="rot" title="旋轉（R）" aria-label="旋轉"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M8 2.5a5.5 5.5 0 1 0 5.2 7.3l-1.2-.4A4.2 4.2 0 1 1 8 3.8c1 0 1.9.4 2.6 1L9 6.5h4.2V2.3l-1.5 1.5A5.4 5.4 0 0 0 8 2.5z"/></svg></button>` +
        `<button data-a="dup" title="複製（Ctrl+D）" aria-label="複製"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M5 2h7a1 1 0 0 1 1 1v8h-1.2V3.2H5zm-2 3h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 1.2v6.6h6.6V6.2z"/></svg></button>` +
        (p.type === 'LED' ? LED_COLORS.map((c2) => `<button class="sw${p.color === c2 || (!p.color && c2 === LED_COLORS[0]) ? ' on' : ''}" data-a="led" data-c="${c2}" style="--c:${c2}" aria-label="LED 顏色"></button>`).join('') : '') +
        `<button data-a="del" title="刪除（Delete）" aria-label="刪除"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M6 2h4l.5 1H13v1.2H3V3h2.5zM4 5h8l-.6 8.2a1 1 0 0 1-1 .9H5.6a1 1 0 0 1-1-.9z"/></svg></button>` + prop;
    } else {
      const w = b.wires.find((x) => x.id === sel!.id)!;
      const a = endPos(w.a), c = endPos(w.b), m = wireMid(w, a, c);
      pos = toScreen(m.x, m.y - 6);
      html = WIRE_COLORS.map((c2) => `<button class="sw${w.color === c2 ? ' on' : ''}" data-a="col" data-c="${c2}" style="--c:${c2}" aria-label="跳線顏色"></button>`).join('') +
        `<button data-a="del" title="刪除（Delete）" aria-label="刪除"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M6 2h4l.5 1H13v1.2H3V3h2.5zM4 5h8l-.6 8.2a1 1 0 0 1-1 .9H5.6a1 1 0 0 1-1-.9z"/></svg></button>`;
    }
    const was = selBar.dataset.key;
    const key = `${sel.k}${sel.id}`;
    selBar.innerHTML = html;
    selBar.style.left = `${pos.x}px`;
    selBar.style.top = `${pos.y}px`;
    selBar.dataset.key = key;
    if (was !== key) { selBar.classList.remove('in'); void selBar.offsetWidth; }
    selBar.classList.add('in');
  }
  selBar.addEventListener('pointerdown', (e) => e.stopPropagation());
  selBar.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLElement>('[data-a]');
    if (!btn || !sel) return;
    const a = btn.dataset.a;
    if (a === 'del') removeSel();
    else if (a === 'rot') rotateSel();
    else if (a === 'dup') dupSel();
    else if (a === 'col' && sel.k === 'wire') { b.wires.find((w) => w.id === sel!.id)!.color = btn.dataset.c!; renderWires(); renderSelBar(); }
    else if (a === 'ohm' && sel.k === 'part') { partOf(sel.id).ohms = +btn.dataset.o!; renderParts(); }
    else if (a === 'led' && sel.k === 'part') { partOf(sel.id).color = btn.dataset.c!; renderParts(); }
  });

  function removeSel() {
    if (!sel) return;
    const id = sel.id;
    if (sel.k === 'part') { b.parts = b.parts.filter((p) => p.id !== id); b.wires = b.wires.filter((w) => !(('p' in w.a && w.a.p === id) || ('p' in w.b && w.b.p === id))); }
    else b.wires = b.wires.filter((w) => w.id !== id);
    sel = null;
    renderParts();
    renderOut();
  }
  function rotateSel() {
    if (sel?.k !== 'part') return;
    const p = partOf(sel.id);
    p.rot = ((p.rot + 90) % 360) as Part['rot'];
    renderParts();
    renderOut();
  }
  function dupSel() {
    if (sel?.k !== 'part') return;
    const p = partOf(sel.id);
    const c: Part = { ...p, id: nid++, x: p.x + 20, y: p.y + 34 };
    if (c.label) c.label = nextLabel(c.type) ?? undefined;
    if (c.label === undefined && (c.type === 'SW' || c.type === 'LED')) return say(c.type === 'SW' ? '撥動開關最多 5 個' : 'LED 最多 4 顆');
    b.parts.push(c);
    sel = { k: 'part', id: c.id };
    freshPart = c.id;
    renderParts();
    renderOut();
  }
  const nextLabel = (t: PartType): string | null => {
    if (t === 'SW') return SW_LABELS.split('').find((l) => !b.parts.some((p) => p.type === 'SW' && p.label === l)) ?? null;
    if (t === 'LED') return LED_LABELS.split('').find((l) => !b.parts.some((p) => p.type === 'LED' && p.label === l)) ?? null;
    return null;
  };

  // ---- 吸附 ----
  const rot = (dx: number, dy: number, r: number) => {
    const a = (r * Math.PI) / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  };
  function snapOrigin(p: Part, ox: number, oy: number): { x: number; y: number } {
    const d0 = rot(pinDefs(p.type)[0].dx, pinDefs(p.type)[0].dy, p.rot);
    const h = nearestHoleLocal(ox + d0.x, oy + d0.y, 9);
    if (!h) return { x: ox, y: oy };
    const q = holePos(h);
    const cand = { x: q.x - d0.x, y: q.y - d0.y };
    const taken = occupied(p.id);
    const test: Part = { ...p, x: cand.x, y: cand.y };
    return insertion(test, taken) ? cand : { x: ox, y: oy };
  }
  const nearestHoleLocal = (x: number, y: number, max: number): Hole | null => {
    let best: Hole | null = null, bd = max * max;
    for (const h of ALL_HOLES) { const q = holePos(h), d = (q.x - x) ** 2 + (q.y - y) ** 2; if (d < bd) { bd = d; best = h; } }
    return best;
  };

  // ---- 互動 ----
  type Drag =
    | { k: 'pan'; sx: number; sy: number; vx: number; vy: number }
    | { k: 'part'; id: number; dx: number; dy: number; moved: boolean; fromPanel: boolean }
    | { k: 'link'; a: End; x: number; y: number }
    | { k: 'hd'; id: number; which: 'a' | 'b' | 'm'; x: number; y: number };
  let drag: Drag | null = null;

  const holeAt = (x: number, y: number, max = 5.5, skipOcc = true) => nearestHoleLocal2(x, y, max, skipOcc ? occupied() : undefined);
  const nearestHoleLocal2 = (x: number, y: number, max: number, skip?: Set<Hole>) => {
    let best: Hole | null = null, bd = max * max;
    for (const h of ALL_HOLES) { if (skip?.has(h)) continue; const q = holePos(h), d = (q.x - x) ** 2 + (q.y - y) ** 2; if (d < bd) { bd = d; best = h; } }
    return best;
  };
  /** 沒插在板上的零件腳（例如電池）可以直接接線 */
  const freePinAt = (x: number, y: number): End | null => {
    const ins = insertedHoles(b);
    for (const p of b.parts) {
      for (let n = 0; n < pinDefs(p.type).length; n++) { if (ins.get(p.id)?.[n]) continue; const q = pinPos(p, n); if ((q.x - x) ** 2 + (q.y - y) ** 2 < 36) return { p: p.id, n }; }
    }
    return null;
  };
  const endAt = (x: number, y: number): End | null => freePinAt(x, y) ?? ((h) => (h ? { h } : null))(holeAt(x, y));

  svg.addEventListener('pointerdown', (e) => {
    const t = e.target as Element;
    const w = toWorld(e.clientX, e.clientY);
    tipHide();
    const hd = t.closest<SVGElement>('[data-hd]');
    if (hd && sel?.k === 'wire') {
      drag = { k: 'hd', id: sel.id, which: hd.dataset.hd as 'a' | 'b' | 'm', x: w.x, y: w.y };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    const fp = freePinAt(w.x, w.y);
    if (fp) { drag = { k: 'link', a: fp, x: w.x, y: w.y }; svg.setPointerCapture(e.pointerId); sel = null; renderParts(); return; }
    const wr = t.closest<SVGElement>('[data-wire]');
    if (wr) { sel = { k: 'wire', id: +wr.dataset.wire! }; renderParts(); return; }
    const pt = t.closest<SVGElement>('[data-part]');
    if (pt) {
      const p = partOf(+pt.dataset.part!);
      sel = { k: 'part', id: p.id };
      drag = { k: 'part', id: p.id, dx: w.x - p.x, dy: w.y - p.y, moved: false, fromPanel: false };
      svg.setPointerCapture(e.pointerId);
      renderParts();
      return;
    }
    const h = holeAt(w.x, w.y);
    if (h) { drag = { k: 'link', a: { h }, x: w.x, y: w.y }; svg.setPointerCapture(e.pointerId); sel = null; renderParts(); return; }
    sel = null;
    renderParts();
    drag = { k: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    svg.setPointerCapture(e.pointerId);
    canvas.classList.add('panning');
  });
  svg.addEventListener('pointermove', (e) => {
    const w = toWorld(e.clientX, e.clientY);
    if (!drag) { hover(w, e); return; }
    if (drag.k === 'pan') { view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; applyView(); renderSelBar(); }
    else if (drag.k === 'part') {
      drag.moved = true;
      const p = partOf(drag.id);
      const s = snapOrigin(p, w.x - drag.dx, w.y - drag.dy);
      p.x = s.x; p.y = s.y;
      renderParts();
    } else if (drag.k === 'link') { drag.x = w.x; drag.y = w.y; drawLink(); const h = endAt(w.x, w.y); showRing(h ? endPos(h) : null); }
    else if (drag.k === 'hd') {
      const d = drag;
      const wr = b.wires.find((q) => q.id === d.id)!;
      if (d.which === 'm') wr.pts = [{ x: Math.round((w.x - BX) / (P / 2)) * (P / 2) + BX, y: Math.round(w.y / (P / 2)) * (P / 2) }];
      else { const en = endAt(w.x, w.y); const target = en ? endPos(en) : w; showRing(en ? endPos(en) : null); d.x = target.x; d.y = target.y; }
      renderWiresLive(wr, d);
    }
  });
  function renderWiresLive(wr: BWire, d: Extract<Drag, { k: 'hd' }>) {
    const a = d.which === 'a' ? { x: d.x, y: d.y } : endPos(wr.a), c = d.which === 'b' ? { x: d.x, y: d.y } : endPos(wr.b);
    const dd = wireD(wr, a, c);
    const g = gWires.querySelector(`[data-wire="${wr.id}"]`);
    g?.querySelectorAll('path').forEach((p) => p.setAttribute('d', dd));
    const ha = g?.querySelector('[data-hd="a"]'), hb = g?.querySelector('[data-hd="b"]'), hm = g?.querySelector('[data-hd="m"]');
    ha?.setAttribute('cx', String(a.x)); ha?.setAttribute('cy', String(a.y));
    hb?.setAttribute('cx', String(c.x)); hb?.setAttribute('cy', String(c.y));
    const m = wireMid(wr, a, c);
    hm?.setAttribute('cx', String(m.x)); hm?.setAttribute('cy', String(m.y));
  }
  function drawLink() {
    gOver.querySelector('.bb-tmp')?.remove();
    if (drag?.k !== 'link') return;
    const a = endPos(drag.a);
    const tmp = el('path', { class: 'bb-tmp', d: `M${a.x} ${a.y}L${drag.x} ${drag.y}` });
    gOver.appendChild(tmp);
  }
  function showRing(q: { x: number; y: number } | null) {
    if (!q) { ring.classList.remove('on'); return; }
    ring.setAttribute('cx', String(q.x)); ring.setAttribute('cy', String(q.y));
    ring.classList.add('on');
  }
  svg.addEventListener('pointerup', (e) => {
    const w = toWorld(e.clientX, e.clientY);
    const d = drag;
    drag = null;
    canvas.classList.remove('panning');
    gOver.querySelector('.bb-tmp')?.remove();
    showRing(null);
    if (!d) return;
    if (d.k === 'link') {
      const en = endAt(w.x, w.y);
      if (en && JSON.stringify(en) !== JSON.stringify(d.a)) {
        const wr: BWire = { id: nid++, a: d.a, b: en, color: WIRE_COLORS[(b.wires.length * 3) % WIRE_COLORS.length] };
        b.wires.push(wr);
        freshWire = wr.id;
        sel = { k: 'wire', id: wr.id };
      }
      renderParts();
      renderOut();
    } else if (d.k === 'hd') {
      const wr = b.wires.find((q) => q.id === d.id)!;
      if (d.which !== 'm') {
        const en = endAt(w.x, w.y);
        if (en) { if (d.which === 'a') wr.a = en; else wr.b = en; wr.pts = undefined; } else say('這裡沒有孔，跳線放回原位');
      }
      renderParts();
      renderOut();
    } else if (d.k === 'part') {
      const p = partOf(d.id);
      if (!d.moved && p.type === 'SW') { p.v = p.v ? 0 : 1; renderParts(); renderOut(); return; }
      if (!d.moved && p.type === 'DIP' && p.rot === 0) {
        const k = Math.round((w.x - p.x) / P);
        if (k >= 0 && k < 4 && w.y > p.y + 10 && w.y < p.y + GAP - 8) { p.bits = (p.bits ?? 0) ^ (1 << k); renderParts(); renderOut(); return; }
      }
      if (d.fromPanel && !inCanvas(e)) {
        // 放在面板上：改放到畫面中央
        const r = svg.getBoundingClientRect(), c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
        p.x = c.x - 20; p.y = c.y;
        const s = snapOrigin(p, p.x, p.y);
        p.x = s.x; p.y = s.y;
      }
      renderParts();
      renderOut();
    }
  });
  const inCanvas = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };

  // 滑過腳位 / 孔位：高亮並顯示名稱
  function hover(w: { x: number; y: number }, e: PointerEvent) {
    const ins = insertedHoles(b);
    let text = '', q: { x: number; y: number } | null = null;
    for (const p of b.parts) {
      for (let n = 0; n < pinDefs(p.type).length; n++) {
        const pp = pinPos(p, n);
        if ((pp.x - w.x) ** 2 + (pp.y - w.y) ** 2 < 25) { text = `${pinDefs(p.type)[n].name}`; q = pp; }
      }
    }
    if (!q) {
      const h = nearestHoleLocal(w.x, w.y, 5.5);
      if (h && !Array.from(ins.values()).some((hs) => hs.includes(h))) { q = holePos(h); text = holeName(h); }
    }
    showRing(q);
    if (q && text) tipShow(text, e);
    else tipHide();
  }
  function tipShow(text: string, e: PointerEvent) {
    const cr = canvas.getBoundingClientRect();
    tip.textContent = text;
    tip.style.left = `${e.clientX - cr.left + 12}px`;
    tip.style.top = `${e.clientY - cr.top + 14}px`;
    tip.classList.add('on');
  }
  const tipHide = () => tip.classList.remove('on');
  svg.addEventListener('pointerleave', () => { tipHide(); if (!drag) showRing(null); });

  addEventListener('keydown', (e) => {
    if (root.hidden || (e.target as Element).closest('input, textarea')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); removeSel(); }
    else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) rotateSel();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); dupSel(); }
  });

  // ---- 工具列（右上：模擬 + ⋯ 選單） ----
  const more = $<HTMLButtonElement>('#bb-more'), menu = $<HTMLElement>('#bb-menu');
  const setMenu = (on: boolean) => { menu.classList.toggle('open', on); more.setAttribute('aria-expanded', String(on)); };
  more.addEventListener('click', (e) => { e.stopPropagation(); setMenu(!menu.classList.contains('open')); });
  menu.addEventListener('click', () => setMenu(false));
  addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('#bb-menu, #bb-more')) setMenu(false); });
  $('.bb-float').addEventListener('pointerdown', (e) => e.stopPropagation());
  $('#bb-zin').addEventListener('click', () => { const r = svg.getBoundingClientRect(); zoomAt(1.25, r.left + r.width / 2, r.top + r.height / 2); });
  $('#bb-zout').addEventListener('click', () => { const r = svg.getBoundingClientRect(); zoomAt(0.8, r.left + r.width / 2, r.top + r.height / 2); });
  $('#bb-fit').addEventListener('click', () => {
    animView(fitTarget());
  });
  $('#bb-run').addEventListener('click', () => {
    running = !running;
    $('#bb-run').setAttribute('aria-pressed', String(running));
    $('#bb-run').classList.toggle('on', running);
    $('#bb-run-t').textContent = running ? '停止' : '模擬';
    $('#bb-run-ic').setAttribute('d', running ? 'M3.5 3.5h9v9h-9z' : 'M4 2.2v11.6L13.6 8z');
    renderParts();
  });
  $('#bb-clear').addEventListener('click', () => { b.parts = []; b.wires = []; sel = null; renderParts(); renderOut(); });

  // ---- 零件面板 ----
  const list = $<HTMLElement>('#bb-list'), search = $<HTMLInputElement>('#bb-search');
  const icon = (t: PartType): string => {
    const v = (b2: string) => `<svg viewBox="0 0 44 28" width="44" height="28">${b2}</svg>`;
    if (isIC(t)) return v(`${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${6 + i * 5}" y="3" width="2" height="22" fill="#bdbdbd"/>`).join('')}<rect x="3" y="7" width="38" height="14" rx="1" fill="#3b3b3b"/><path d="M3 11.5a2.5 2.5 0 0 1 0 5z" fill="#262626"/><circle cx="6" cy="18" r="1" fill="#fff"/>`);
    if (t === 'DIP') return v(`<rect x="7" y="3" width="30" height="22" rx="1" fill="#1f86d0"/>${[0, 1, 2, 3].map((i) => `<rect x="${11 + i * 6.5}" y="9" width="3.6" height="9" fill="#e6edf2"/><rect x="${11 + i * 6.5}" y="14" width="3.6" height="4" fill="#fff"/>`).join('')}`);
    if (t === 'LED') return v(`<path d="M18 26V15M25 26V18" stroke="#9e9e9e" stroke-width="1.4"/><rect x="14" y="13" width="15" height="3" fill="#b71c1c"/><path d="M15 13V8a6.5 6.5 0 0 1 13 0v5z" fill="#e53935"/>`);
    if (t === 'RES') return v(`<path d="M2 14h40" stroke="#9e9e9e" stroke-width="1.4"/><rect x="12" y="9" width="20" height="10" rx="5" fill="#d8b98a"/><rect x="16" y="9" width="2" height="10" fill="#d33"/><rect x="21" y="9" width="2" height="10" fill="#d33"/><rect x="26" y="9" width="2" height="10" fill="#7a4a21"/>`);
    if (t === 'SW') return v(`<rect x="7" y="8" width="30" height="11" rx="1.5" fill="#4a4a4a"/><rect x="10" y="11" width="24" height="5" rx="1" fill="#222"/><rect x="10" y="10" width="11" height="7" rx="1" fill="#e0e0e0"/><path d="M12 19v5M22 19v5M32 19v5" stroke="#9e9e9e" stroke-width="1.4"/>`);
    return v(`<rect x="4" y="2" width="36" height="24" rx="2" fill="#d9d9d9" stroke="#bdbdbd"/><rect x="7" y="5" width="20" height="7" fill="#dfe8ea" stroke="#555" stroke-width=".8"/><rect x="7" y="14" width="20" height="7" fill="#dfe8ea" stroke="#555" stroke-width=".8"/><circle cx="33" cy="9" r="3.5" fill="#f2f2f2" stroke="#888" stroke-width=".8"/><circle cx="33" cy="18" r="3.5" fill="#f2f2f2" stroke="#888" stroke-width=".8"/><circle cx="16" cy="24" r="1.8" fill="#e53935"/><circle cx="21" cy="24" r="1.8" fill="#424242"/>`);
  };
  function renderList() {
    const q = search.value.trim().toLowerCase();
    const items = ITEMS.filter((i) => !q || `${i.name} ${i.sub} ${i.cat} ${i.kw}`.toLowerCase().includes(q));
    let cat = '', s = '';
    items.forEach((i, idx) => {
      if (i.cat !== cat) { cat = i.cat; s += `<div class="bb-cat">${cat}</div>`; }
      s += `<button class="bb-item" data-type="${i.type}" style="--i:${idx}"><span class="bb-ico">${icon(i.type)}</span><span class="bb-it"><b>${i.name}</b><small>${i.sub}</small></span></button>`;
    });
    list.innerHTML = s || '<p class="bb-note">沒有符合的零件</p>';
  }
  search.addEventListener('input', renderList);
  renderList();

  function addPart(type: PartType, x: number, y: number): Part | null {
    const p: Part = { id: nid++, type, x, y, rot: 0 };
    if (type === 'SW' || type === 'LED') {
      const l = nextLabel(type);
      if (!l) { say(type === 'SW' ? '撥動開關最多 5 個' : 'LED 最多 4 顆'); return null; }
      p.label = l;
      if (type === 'SW') p.v = 0; else p.color = LED_COLORS[0];
    }
    if (type === 'RES') p.ohms = 220;
    if (type === 'DIP') p.bits = 0;
    b.parts.push(p);
    return p;
  }
  list.addEventListener('pointerdown', (e) => {
    const it = (e.target as Element).closest<HTMLElement>('[data-type]');
    if (!it) return;
    e.preventDefault();
    const w = toWorld(e.clientX, e.clientY);
    const p = addPart(it.dataset.type as PartType, w.x, w.y);
    if (!p) return;
    const last = pinDefs(p.type).slice(-1)[0];
    const half = { x: p.type === 'BAT' ? 0 : last.dx / 2, y: p.type === 'BAT' ? -50 : isIC(p.type) || p.type === 'DIP' ? GAP / 2 : -8 };
    p.x = w.x - half.x; p.y = w.y - half.y;
    sel = { k: 'part', id: p.id };
    freshPart = p.id;
    drag = { k: 'part', id: p.id, dx: half.x, dy: half.y, moved: false, fromPanel: true };
    svg.setPointerCapture(e.pointerId);
    renderParts();
  });

  // ---- 分頁 ----
  const tabs = $<HTMLElement>('#bb-tabs');
  const setTab = (name: string) => {
    tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
    tabs.dataset.on = name;
    const showParts = name === 'parts';
    const pa = $<HTMLElement>('#bb-parts-tab'), po = $<HTMLElement>('#bb-out-tab');
    const [show, hide] = showParts ? [pa, po] : [po, pa];
    hide.hidden = true;
    show.hidden = false;
    if (!reduced()) show.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  };
  tabs.addEventListener('click', (e) => { const t = (e.target as Element).closest<HTMLElement>('[data-tab]'); if (t) setTab(t.dataset.tab!); });

  // ---- 推導結果 ----
  let outSig = '';
  function renderOut() {
    const box = $<HTMLElement>('#bb-out-tab');
    const d = derive(b);
    const mn = hooks.getMain();
    const sig = JSON.stringify([d.ok, d.error, d.rows, d.burnt, d.switches.map((x) => x.label), d.leds.map((x) => x.label), mn.vars.length, mn.values]);
    if (sig === outSig) return;
    outSig = sig;
    if (!d.ok) { box.innerHTML = `<p class="ws-err">${d.error}</p>`; return; }
    const k = d.switches.length, vars = d.switches.map((s) => s.label!);
    let extra = '';
    if (d.leds.length === 1) {
      const values = d.rows.map((r) => r[0] as number);
      const expr = coverToString(minimize(values, k).cover, vars, values);
      let cmp: string;
      if (mn.vars.length === k) {
        const diff = values.flatMap((v, m) => (mn.values[m] !== 2 && mn.values[m] !== v ? [m] : []));
        cmp = diff.length ? `<p class="ws-cmp bad">和主畫面的函數不同：差在最小項 ${diff.map((m) => 'm' + m).join('、')}</p>` : `<p class="ws-cmp ok">和主畫面的函數相同（任意項不計）</p>`;
      } else cmp = `<p class="ws-cmp muted">主畫面是 ${mn.vars.length} 個變數，你的電路是 ${k} 個，無法直接比較</p>`;
      extra = `<div class="result small"><span class="fx">${d.leds[0].label} =</span> <span class="expr">${expr.replace(/([A-E])'/g, '<span class="ov">$1</span>')}</span></div>${cmp}<button class="btn" id="bb-send">把最簡式送到主畫面</button>`;
    }
    box.innerHTML = `${d.burnt ? '<p class="ws-err">有 LED 沒有串聯電阻，實際上會燒壞。</p>' : ''}${extra}
      <div class="tt-wrap ws-tt"><table class="tt ws-fade"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}${d.leds.map((l) => `<th>${l.label}</th>`).join('')}</tr></thead><tbody>
        ${d.rows.map((r, m) => `<tr class="${r[0] === 1 ? 'one' : ''}" style="--k:${m}">${vars.map((_, i) => `<td>${(m >> (k - 1 - i)) & 1}</td>`).join('')}${r.map((v) => `<td class="f">${v}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;
    const send = box.querySelector('#bb-send');
    if (send) send.addEventListener('click', () => hooks.sendExpr(coverToString(minimize(d.rows.map((r) => r[0] as number), k).cover, vars, d.rows.map((r) => r[0] as number))));
  }

  // ---- 範例 ----
  $('#bb-demo').addEventListener('click', () => {
    b.parts = []; b.wires = []; sel = null;
    const at = (h: Hole) => holePos(h);
    const mk = (type: PartType, h: Hole | { x: number; y: number }, extra: Partial<Part> = {}) => {
      const q = typeof h === 'string' ? at(h) : h;
      const p: Part = { id: nid++, type, x: q.x, y: q.y, rot: 0, ...extra };
      b.parts.push(p);
      return p;
    };
    // 照 Tinkercad 範本：F = A·B + A'·C。三顆 IC 一列跨溝槽，DIP 開關上排插＋軌、下排插 i 列；
    // 跳線只走水平／垂直、貼平在板上、互不交叉；紅＝＋5V、黑＝接地，每個訊號一種顏色
    const C = (n: number) => n - 1; // 板上印的欄號（1 起算）→ 程式欄號
    mk('DIP', railHole(1, C(1)), { bits: 0 });
    for (const [t, c0] of [['7404', 5], ['7408', 13], ['7432', 21]] as const) mk(t, stripHole(0, C(c0), 4));
    const psu = mk('BAT', { x: BX - 150, y: 200 });
    const led = mk('LED', { x: BX + C(24) * P, y: -35 }, { label: 'F', color: LED_COLORS[0] });
    mk('RES', { x: BX + C(25) * P, y: -35 }, { ohms: 220, rot: 90 }); // 上端碰 LED 陰極、下端插上方 − 軌
    const W = (x: End, y: End, color: string, extra: Partial<BWire> = {}) => b.wires.push({ id: nid++, a: x, b: y, color, ...extra });
    const H = (h: Hole): End => ({ h });
    const top = (c: number, row: string) => H(stripHole(0, C(c), 'jihgf'.indexOf(row)));
    const bot = (c: number, row: string) => H(stripHole(1, C(c), 'edcba'.indexOf(row)));
    const rail = (k: number, c: number) => H(railHole(k, C(c)));
    const [BLK, RED, ORG, YEL, GRN, CYA, BLU, PUR, PNK] = WIRE_COLORS;
    // 電源供應器 → 下方電源軌（粗線，先往下再往右）
    const pp = pinPos(psu, 0), pm = pinPos(psu, 1);
    W({ p: psu.id, n: 0 }, rail(3, 1), RED, { thick: true, pts: [{ x: pp.x, y: holePos(railHole(3, 0)).y }] });
    W({ p: psu.id, n: 1 }, rail(2, 1), BLK, { thick: true, pts: [{ x: pm.x, y: holePos(railHole(2, 0)).y }] });
    // 下方電源軌 → 上方電源軌（電源軌上下各自獨立）
    W(rail(3, 28), rail(1, 28), RED);
    W(rail(2, 29), rail(0, 29), BLK);
    // IC 電源：VCC（第 14 腳，j 列）接＋，GND（第 7 腳，a 列）接 −
    for (const c of [5, 13, 21]) W(rail(1, c), top(c, 'j'), RED);
    for (const c of [11, 19, 27]) W(bot(c, 'a'), rail(2, c), BLK);
    // 上半部
    W(top(1, 'h'), top(15, 'h'), ORG);   // A → AND 4A
    W(top(2, 'g'), top(14, 'g'), YEL);   // B → AND 4B
    W(top(16, 'g'), top(23, 'g'), PUR);  // AB（AND 4Y）→ OR 4A
    W(top(20, 'h'), top(22, 'h'), PNK);  // A'C → OR 4B
    // 跨溝槽
    W(top(1, 'f'), bot(1, 'e'), ORG);    // A
    W(top(3, 'f'), bot(3, 'e'), GRN);    // C
    W(bot(20, 'e'), top(20, 'f'), PNK);  // A'C
    // 下半部
    W(bot(1, 'd'), bot(5, 'd'), ORG);    // A → NOT 1A
    W(bot(6, 'c'), bot(16, 'c'), CYA);   // A'（NOT 1Y）→ AND 2A
    W(bot(3, 'b'), bot(17, 'b'), GRN);   // C → AND 2B
    W(bot(18, 'd'), bot(20, 'd'), PNK);  // A'C（AND 2Y）
    // 輸出 F（OR 4Y）→ LED 陽極
    W(top(24, 'j'), { p: led.id, n: 1 }, BLU);
    freshPart = -1;
    renderParts();
    renderOut();
    animView(fitTarget());
  });

  renderParts();
  renderOut();
  return {
    refresh() {
      if (!fitted) fit();
      renderParts();
      renderOut();
    },
  };
}
