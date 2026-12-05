import {
  ALL_HOLES, BX, COLS, GAP, IC_INFO, P, WORLD_H, WORLD_W, derive, holeName, holePos, insertedHoles, insertion, isIC, pinDefs, pinPos, railHole, simulate, stripHole,
  type BWire, type Board, type End, type Hole, type LedState, type Part, type PartType,
} from '../logic/breadboard';
import { coverToString, minimize } from '../logic/qm';

export interface BbHooks {
  getMain: () => { vars: string[]; values: number[] };
  sendExpr: (expr: string) => void;
  reduced: () => boolean;
}

const NS = 'http://www.w3.org/2000/svg';
const WIRE_COLORS = ['#e5484d', '#2f81d8', '#2e9e5b', '#e0a100', '#8e5bd8', '#2b2f36', '#e5702f'];
const LED_COLORS = ['#e5484d', '#2e9e5b', '#e0a100', '#2f81d8'];
const fmtOhm = (o: number, short = false) => (o >= 1000 ? `${o / 1000}k` : `${o}`) + (short ? '' : ' Ω');
const OHMS = [100, 220, 330, 1000, 4700, 10000];
const SW_LABELS = 'ABCDE';
const LED_LABELS = 'FGHJ';

interface Item { type: PartType; name: string; sub: string; cat: string; kw: string }
const ITEMS: Item[] = [
  { type: '7404', name: '7404', sub: '六組 NOT 反相器', cat: '邏輯 IC', kw: 'not inverter 反相' },
  { type: '7408', name: '7408', sub: '四組 AND 且閘', cat: '邏輯 IC', kw: 'and 且' },
  { type: '7432', name: '7432', sub: '四組 OR 或閘', cat: '邏輯 IC', kw: 'or 或' },
  { type: '7400', name: '7400', sub: '四組 NAND 反且閘', cat: '邏輯 IC', kw: 'nand 反且' },
  { type: '7402', name: '7402', sub: '四組 NOR 反或閘', cat: '邏輯 IC', kw: 'nor 反或' },
  { type: '7486', name: '7486', sub: '四組 XOR 互斥或', cat: '邏輯 IC', kw: 'xor 互斥' },
  { type: 'SW', name: '撥動開關', sub: '輸入：撥到左或右', cat: '輸入輸出', kw: 'switch input 輸入 開關' },
  { type: 'LED', name: 'LED', sub: '輸出：發光二極體', cat: '輸入輸出', kw: 'led output 輸出 燈' },
  { type: 'RES', name: '電阻', sub: '220 Ω，LED 要串聯一顆', cat: '被動元件', kw: 'resistor 電阻' },
  { type: 'BAT', name: '5V 電源', sub: '電池盒（＋ 與 －）', cat: '電源', kw: 'battery power 電池 電源' },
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

function partArt(p: Part): string {
  const t = p.type;
  if (isIC(t)) {
    let s = `<rect class="bb-icb" x="-4" y="4" width="${6 * P + 8}" height="${GAP - 8}" rx="3"/><path class="bb-notch" d="M-4 ${GAP / 2 - 5}a5 5 0 0 1 0 10"/><circle class="bb-dot" cx="1" cy="${GAP - 9}" r="1.6"/>`;
    for (let i = 0; i < 7; i++) s += `<rect class="bb-leg" x="${i * P - 2}" y="-1" width="4" height="7" rx="1"/><rect class="bb-leg" x="${i * P - 2}" y="${GAP - 6}" width="4" height="7" rx="1"/>`;
    s += `<text class="bb-ict" x="${3 * P}" y="${GAP / 2 - 1}" text-anchor="middle">SN${t}N</text><text class="bb-icd" x="${3 * P}" y="${GAP / 2 + 9}" text-anchor="middle">${IC_INFO[t].desc}</text>`;
    return s;
  }
  switch (t) {
    case 'LED':
      return `<path class="bb-wl" d="M0 2V-12"/><path class="bb-wl" d="M${P} 2V-14"/><circle class="bb-foot" cx="0" cy="0" r="2.6"/><circle class="bb-foot" cx="${P}" cy="0" r="2.6"/><path class="bb-ledbase" d="M-3 -12h${P + 6}v-4h-${P + 6}z"/><path class="bb-dome" d="M-3 -16a${(P + 6) / 2} 12 0 0 1 ${P + 6} 0z" style="--c:${p.color ?? LED_COLORS[0]}"/><path class="bb-dome2" d="M-3 -16a${(P + 6) / 2} 12 0 0 1 ${P + 6} 0z"/><path class="bb-shine" d="M1 -20q2-4 5-4"/>`;
    case 'RES': {
      const bs = bands(p.ohms ?? 220);
      return `<path class="bb-wl" d="M0 2V-9H12"/><path class="bb-wl" d="M${4 * P} 2V-9H${4 * P - 12}"/><circle class="bb-foot" cx="0" cy="0" r="2.6"/><circle class="bb-foot" cx="${4 * P}" cy="0" r="2.6"/><rect class="bb-resb" x="10" y="-15" width="${4 * P - 20}" height="12" rx="6"/>${bs.map((c, i) => `<rect x="${17 + i * 6.4}" y="-14.4" width="2.8" height="10.8" fill="${c}"/>`).join('')}`;
    }
    case 'SW':
      return `<rect class="bb-swb" x="-7" y="-15" width="${2 * P + 14}" height="13" rx="2.5"/><rect class="bb-swt" x="-1" y="-12" width="${2 * P + 2}" height="5" rx="2.5"/><rect class="bb-knob" x="0" y="-13.5" width="${P - 1}" height="8" rx="2.5"/>` +
        [0, 1, 2].map((i) => `<rect class="bb-leg" x="${i * P - 1.6}" y="-3" width="3.2" height="4"/>`).join('');
    default:
      return `<rect class="bb-batb" x="-10" y="-50" width="${3 * P + 20}" height="42" rx="5"/><text class="bb-batt" x="${1.5 * P}" y="-27" text-anchor="middle">5V</text><circle cx="0" cy="-10" r="3.2" fill="#e5484d"/><circle cx="${3 * P}" cy="-10" r="3.2" fill="#2b2f36"/><path class="bb-wl" d="M0 0V-8" style="stroke:#e5484d"/><path class="bb-wl" d="M${3 * P} 0V-8" style="stroke:#2b2f36"/>`;
  }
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
    <div class="bb-top card">
      <button class="btn bb-run" id="bb-run" aria-pressed="false"><span class="bb-run-ic"></span><span id="bb-run-t">開始模擬</span></button>
      <span class="bb-sepv"></span>
      <button class="icon-btn" id="bb-zin" title="放大" aria-label="放大"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M7.4 3h1.2v4.4H13v1.2H8.6V13H7.4V8.6H3V7.4h4.4z"/></svg></button>
      <button class="icon-btn" id="bb-zout" title="縮小" aria-label="縮小"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M3 7.4h10v1.2H3z"/></svg></button>
      <button class="btn subtle" id="bb-fit">符合畫面</button>
      <span class="ws-sp"></span>
      <button class="btn subtle" id="bb-demo">放入範例</button>
      <button class="btn subtle" id="bb-clear">清空</button>
    </div>
    <div class="bb-stage">
      <div class="bb-canvas card" id="bb-canvas">
        <svg id="bb-svg" class="bb-svg" role="application" aria-label="麵包板工作平面">
          <defs>
            <linearGradient id="g-ic" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b4048"/><stop offset="1" stop-color="#1c1f24"/></linearGradient>
            <linearGradient id="g-leg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#cfd3da"/><stop offset=".5" stop-color="#f4f5f7"/><stop offset="1" stop-color="#a9aeb8"/></linearGradient>
            <linearGradient id="g-res" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1e0b8"/><stop offset="1" stop-color="#cdb078"/></linearGradient>
            
            <linearGradient id="g-board" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbfaf7"/><stop offset="1" stop-color="#ecebe5"/></linearGradient>
            <radialGradient id="g-hole" cx=".5" cy=".38" r=".62"><stop offset="0" stop-color="#2c2b28"/><stop offset=".7" stop-color="#5a5851"/><stop offset="1" stop-color="#b9b6ab"/></radialGradient><radialGradient id="g-dome" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></radialGradient><filter id="f-shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#2a2a28" flood-opacity=".22"/></filter>
            <filter id="f-pshadow" x="-20%" y="-30%" width="140%" height="180%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#000" flood-opacity=".35"/></filter>
          </defs>
          <g id="bb-world"><g id="bb-static"></g><g id="bb-parts"></g><g id="bb-wires"></g><g id="bb-over"><circle id="bb-ring" class="bb-ring" r="6"/></g></g>
        </svg>
        <div class="bb-tip" id="bb-tip" role="tooltip"></div>
        <div class="bb-sel" id="bb-sel"></div>
        <div class="bb-msg" id="bb-msg" aria-live="polite"></div>
      </div>
      <aside class="bb-panel card">
        <div class="bb-tabs" id="bb-tabs"><button class="on" data-tab="parts">零件</button><button data-tab="out">推導結果</button><span class="bb-tabthumb"></span></div>
        <div class="bb-tabbody" id="bb-parts-tab">
          <input id="bb-search" type="text" class="bb-search" placeholder="搜尋零件" autocomplete="off" spellcheck="false" />
          <div id="bb-list" class="bb-list"></div>
          <p class="bb-note">拖到麵包板上；IC 要跨在中央溝槽。電池的 ＋／－ 要用跳線接到紅／藍電源軌。</p>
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
    let s = `<rect x="4" y="-4" width="${WORLD_W - 8}" height="${WORLD_H - 2}" rx="9" fill="url(#g-board)" stroke="#d9d7ce" stroke-width="1.2" filter="url(#f-shadow)"/>`;
    s += `<rect x="12" y="128" width="${WORLD_W - 24}" height="26" rx="3" fill="#e2e0d6"/><rect x="12" y="128" width="${WORLD_W - 24}" height="3" fill="#cfcdc2" opacity=".7"/>`;
    // 電源軌標線
    s += `<rect x="${BX - 10}" y="6" width="${(COLS - 1) * P + 20}" height="1.6" fill="#e5484d"/><rect x="${BX - 10}" y="35" width="${(COLS - 1) * P + 20}" height="1.6" fill="#2f81d8"/>`;
    s += `<rect x="${BX - 10}" y="230" width="${(COLS - 1) * P + 20}" height="1.6" fill="#e5484d"/><rect x="${BX - 10}" y="259" width="${(COLS - 1) * P + 20}" height="1.6" fill="#2f81d8"/>`;
    [['＋', 14, '#e5484d'], ['－', 28, '#2f81d8'], ['＋', 238, '#e5484d'], ['－', 252, '#2f81d8']].forEach(([t, y, c]) => (s += `<text class="bb-sign" x="${BX - 18}" y="${+y + 3.5}" text-anchor="middle" fill="${c}">${t}</text>`));
    for (let c = 0; c < COLS; c++) if (c === 0 || (c + 1) % 5 === 0) s += `<text class="bb-lab" x="${BX + c * P}" y="52" text-anchor="middle">${c + 1}</text>`;
    'abcde'.split('').forEach((l, i) => (s += `<text class="bb-lab" x="${BX - 18}" y="${holePos(stripHole(0, 0, i)).y + 2.5}" text-anchor="middle">${l}</text>`));
    'fghij'.split('').forEach((l, i) => (s += `<text class="bb-lab" x="${BX - 18}" y="${holePos(stripHole(1, 0, i)).y + 2.5}" text-anchor="middle">${l}</text>`));
    for (const h of ALL_HOLES) { const q = holePos(h); s += `<circle class="bb-hole" cx="${q.x}" cy="${q.y}" r="2.7"/>`; }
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
    let x0 = 0, y0 = -6, x1 = WORLD_W, y1 = WORLD_H + 2;
    for (const p of b.parts) {
      for (let n = 0; n < pinDefs(p.type).length; n++) {
        const q = pinPos(p, n);
        x0 = Math.min(x0, q.x - 24); x1 = Math.max(x1, q.x + (p.type === "BAT" ? 30 : 24)); y0 = Math.min(y0, q.y - 60); y1 = Math.max(y1, q.y + 14);
      }
    }
    const k = Math.min((r.width * 0.92) / (x1 - x0), (r.height * 0.92) / (y1 - y0));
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
    insertedHoles(b).forEach((hs, id) => { if (id !== except) hs.forEach((h) => o.add(h)); });
    return o;
  };
  const say = (t: string) => {
    msg.textContent = t;
    msg.classList.add('on');
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => msg.classList.remove('on'), 2200);
  };
  const defaultMid = (a: { x: number; y: number }, c: { x: number; y: number }) => {
    const dx = c.x - a.x, dy = c.y - a.y, d = Math.hypot(dx, dy) || 1;
    let nx = -dy / d, ny = dx / d;
    if (ny > 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
    const off = Math.min(16, 4 + d * 0.1);
    return { x: (a.x + c.x) / 2 + nx * off, y: (a.y + c.y) / 2 + ny * off };
  };
  const wireD = (w: BWire, a = endPos(w.a), c = endPos(w.b)) => {
    const m = w.bend ?? defaultMid(a, c);
    const cx = 2 * m.x - (a.x + c.x) / 2, cy = 2 * m.y - (a.y + c.y) / 2;
    return `M${a.x} ${a.y}Q${cx} ${cy} ${c.x} ${c.y}`;
  };

  // ---- 渲染 ----
  function renderParts() {
    const sim = simulate(b);
    const insMap = insertedHoles(b);
    let s = '';
    for (const p of b.parts) {
      const cls = `bb-part t-${isIC(p.type) ? 'ic' : p.type}${sel?.k === 'part' && sel.id === p.id ? ' sel' : ''}${freshPart === p.id ? ' bb-in' : ''}`;
      const lab = p.label ? `<text class="bb-lab2" transform="rotate(${-p.rot})" x="${p.type === 'SW' ? P : p.type === 'LED' ? P / 2 : 0}" y="${p.type === 'LED' ? -34 : -22}" text-anchor="middle">${p.label}</text>` : '';
      const pins = pinDefs(p.type).map((_, n) => `<circle class="bb-pin" data-pin="${p.id}:${n}" cx="${pinDefs(p.type)[n].dx}" cy="${pinDefs(p.type)[n].dy}" r="2.4"/>`).join('');
      s += `<g class="${cls}" data-part="${p.id}" transform="translate(${p.x} ${p.y}) rotate(${p.rot})"><g class="bb-art" filter="url(#f-pshadow)">${partArt(p)}</g>${lab}${pins}</g>`;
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
      s += `<g class="bb-w${sl ? ' sel' : ''}" data-wire="${w.id}"><path class="bb-whit" d="${d}"/><path class="bb-wedge" d="${d}"/><path class="bb-wire${freshWire === w.id ? ' bb-draw' : ''}" pathLength="1" d="${d}" style="stroke:${w.color}"/>`;
      for (const q of [a, c]) s += `<circle class="bb-wend" cx="${q.x}" cy="${q.y}" r="2.6" style="fill:${w.color}"/>`;
      if (sl) {
        const m = w.bend ?? defaultMid(a, c);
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
      const c = isIC(p.type) ? { x: p.x + 3 * P, y: p.y - 6 } : { x: p.x + pinDefs(p.type).slice(-1)[0].dx / 2, y: p.y - (p.type === 'BAT' ? 56 : 38) };
      pos = toScreen(c.x, c.y);
      const prop = p.type === 'RES' ? `<div class="bb-prop"><span>電阻值　<b>${fmtOhm(p.ohms ?? 220)}</b></span><div class="bb-chips">${OHMS.map((o) => `<button class="ohm${(p.ohms ?? 220) === o ? ' on' : ''}" data-a="ohm" data-o="${o}">${fmtOhm(o, true)}</button>`).join('')}</div></div>` : '';
      html = `<button data-a="rot" title="旋轉（R）" aria-label="旋轉"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M8 2.5a5.5 5.5 0 1 0 5.2 7.3l-1.2-.4A4.2 4.2 0 1 1 8 3.8c1 0 1.9.4 2.6 1L9 6.5h4.2V2.3l-1.5 1.5A5.4 5.4 0 0 0 8 2.5z"/></svg></button>` +
        `<button data-a="dup" title="複製（Ctrl+D）" aria-label="複製"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M5 2h7a1 1 0 0 1 1 1v8h-1.2V3.2H5zm-2 3h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 1.2v6.6h6.6V6.2z"/></svg></button>` +
        (p.type === 'LED' ? LED_COLORS.map((c2) => `<button class="sw${p.color === c2 || (!p.color && c2 === LED_COLORS[0]) ? ' on' : ''}" data-a="led" data-c="${c2}" style="--c:${c2}" aria-label="LED 顏色"></button>`).join('') : '') +
        `<button data-a="del" title="刪除（Delete）" aria-label="刪除"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><path d="M6 2h4l.5 1H13v1.2H3V3h2.5zM4 5h8l-.6 8.2a1 1 0 0 1-1 .9H5.6a1 1 0 0 1-1-.9z"/></svg></button>` + prop;
    } else {
      const w = b.wires.find((x) => x.id === sel!.id)!;
      const a = endPos(w.a), c = endPos(w.b), m = w.bend ?? defaultMid(a, c);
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
      if (ins.has(p.id)) continue;
      for (let n = 0; n < pinDefs(p.type).length; n++) { const q = pinPos(p, n); if ((q.x - x) ** 2 + (q.y - y) ** 2 < 36) return { p: p.id, n }; }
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
      if (d.which === 'm') wr.bend = { x: w.x, y: w.y };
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
    const m = wr.bend ?? defaultMid(a, c);
    hm?.setAttribute('cx', String(m.x)); hm?.setAttribute('cy', String(m.y));
  }
  function drawLink() {
    gOver.querySelector('.bb-tmp')?.remove();
    if (drag?.k !== 'link') return;
    const a = endPos(drag.a);
    const tmp = el('path', { class: 'bb-tmp', d: `M${a.x} ${a.y}Q${(a.x + drag.x) / 2} ${Math.min(a.y, drag.y) - 18} ${drag.x} ${drag.y}` });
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
        if (en) { if (d.which === 'a') wr.a = en; else wr.b = en; wr.bend = undefined; } else say('這裡沒有孔，跳線放回原位');
      }
      renderParts();
      renderOut();
    } else if (d.k === 'part') {
      const p = partOf(d.id);
      if (!d.moved && p.type === 'SW') { p.v = p.v ? 0 : 1; renderParts(); renderOut(); return; }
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

  // ---- 工具列 ----
  $('#bb-zin').addEventListener('click', () => { const r = svg.getBoundingClientRect(); zoomAt(1.25, r.left + r.width / 2, r.top + r.height / 2); });
  $('#bb-zout').addEventListener('click', () => { const r = svg.getBoundingClientRect(); zoomAt(0.8, r.left + r.width / 2, r.top + r.height / 2); });
  $('#bb-fit').addEventListener('click', () => {
    animView(fitTarget());
  });
  $('#bb-run').addEventListener('click', () => {
    running = !running;
    $('#bb-run').setAttribute('aria-pressed', String(running));
    $('#bb-run').classList.toggle('on', running);
    $('#bb-run-t').textContent = running ? '停止模擬' : '開始模擬';
    renderParts();
  });
  $('#bb-clear').addEventListener('click', () => { b.parts = []; b.wires = []; sel = null; renderParts(); renderOut(); });

  // ---- 零件面板 ----
  const list = $<HTMLElement>('#bb-list'), search = $<HTMLInputElement>('#bb-search');
  const icon = (t: PartType): string => {
    if (isIC(t)) return `<svg viewBox="0 0 44 28" width="44" height="28"><rect x="3" y="6" width="38" height="16" rx="2.5" fill="#2b2f36"/><path d="M3 12a2 2 0 0 1 0 4" fill="none" stroke="#9aa0ab"/>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${6 + i * 5}" y="2" width="2.4" height="5" fill="#cfd3da"/><rect x="${6 + i * 5}" y="21" width="2.4" height="5" fill="#cfd3da"/>`).join('')}</svg>`;
    if (t === 'LED') return `<svg viewBox="0 0 44 28" width="44" height="28"><path d="M17 26V14M27 26V12" stroke="#b9bdc6" stroke-width="2"/><path d="M13 14a9 11 0 0 1 18 0z" fill="#e5484d"/><rect x="12" y="14" width="20" height="3" fill="#c93a3f"/></svg>`;
    if (t === 'RES') return `<svg viewBox="0 0 44 28" width="44" height="28"><path d="M2 14h8M34 14h8" stroke="#b9bdc6" stroke-width="2"/><rect x="9" y="8" width="26" height="12" rx="6" fill="#e3cf9d"/><rect x="14" y="8" width="3" height="12" fill="#d33"/><rect x="20" y="8" width="3" height="12" fill="#d33"/><rect x="26" y="8" width="3" height="12" fill="#7a4a21"/></svg>`;
    if (t === 'SW') return `<svg viewBox="0 0 44 28" width="44" height="28"><rect x="6" y="7" width="32" height="12" rx="3" fill="#4a4f58"/><rect x="9" y="10" width="26" height="6" rx="3" fill="#232629"/><rect x="9" y="9" width="12" height="8" rx="2.5" fill="#cfd3da"/><path d="M12 19v5M22 19v5M32 19v5" stroke="#b9bdc6" stroke-width="2"/></svg>`;
    return `<svg viewBox="0 0 44 28" width="44" height="28"><rect x="4" y="4" width="36" height="20" rx="4" fill="#3d444d"/><text x="22" y="18" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="monospace">5V</text><circle cx="9" cy="24" r="2.4" fill="#e5484d"/><circle cx="35" cy="24" r="2.4" fill="#2b2f36"/></svg>`;
  };
  function renderList() {
    const q = search.value.trim().toLowerCase();
    const items = ITEMS.filter((i) => !q || `${i.name} ${i.sub} ${i.cat} ${i.kw}`.toLowerCase().includes(q));
    let cat = '', s = '';
    for (const i of items) {
      if (i.cat !== cat) { cat = i.cat; s += `<div class="bb-cat">${cat}</div>`; }
      s += `<button class="bb-item" data-type="${i.type}"><span class="bb-ico">${icon(i.type)}</span><span class="bb-it"><b>${i.name}</b><small>${i.sub}</small></span></button>`;
    }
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
    const half = { x: last.dx / 2, y: p.type === 'BAT' ? -22 : isIC(p.type) ? last.dy / 2 : -12 };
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
    const ic = (t: PartType, c0: number) => mk(t, stripHole(0, c0, 4));
    ic('7404', 0); ic('7408', 8); ic('7432', 16);
    const bat = mk('BAT', { x: WORLD_W + 64, y: 120 });
    const swY = WORLD_H + 66; // 開關放在板外下方
    const sw = (oc: number, label: string) => mk('SW', { x: BX + oc * P, y: swY }, { label, v: 0 });
    const sA = sw(1, 'A'), sB = sw(8, 'B'), sC = sw(15, 'C');
    mk('RES', stripHole(1, 23, 0), { ohms: 220 });
    mk('LED', stripHole(1, 28, 3), { label: 'F', color: LED_COLORS[0] });
    const W = (x: End, y: End, color: string) => b.wires.push({ id: nid++, a: x, b: y, color });
    const H = (h: Hole): End => ({ h });
    const j = (c: number): End => H(stripHole(1, c, 4));
    const R = (k: number, c: number): End => H(railHole(k, c));
    const RED = '#e5484d', BLK = '#2b2f36';
    W({ p: bat.id, n: 0 }, R(0, 29), RED); W({ p: bat.id, n: 1 }, R(1, 29), BLK);
    for (const c0 of [0, 8, 16]) { W(H(stripHole(0, c0, 0)), R(0, c0), RED); W(j(c0 + 6), R(3, c0 + 6), BLK); }
    for (const [s, oc, sig] of [[sA, 1, 0], [sB, 8, 11], [sC, 15, 8]] as const) {
      W({ p: s.id, n: 0 }, R(3, oc), BLK); W({ p: s.id, n: 2 }, R(2, oc + 2), RED);
      W({ p: s.id, n: 1 }, j(sig), oc === 1 ? '#2f81d8' : oc === 8 ? '#2e9e5b' : '#8e5bd8');
    }
    W(j(0), j(12), '#2f81d8');      // A → AND2（與 A' 的線巢狀、不交叉）
    W(j(1), j(9), '#e0a100');       // A' → AND1
    W(j(10), j(16), '#e5702f');     // AND1 → OR
    W(j(13), j(17), '#18a0a0');     // AND2 → OR
    W(j(18), j(23), RED);           // F → 電阻
    W(j(27), j(29), '#e0a100');     // 電阻 → LED 陽極
    W(j(28), R(3, 28), BLK);        // LED 陰極 → GND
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
