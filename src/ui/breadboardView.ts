import { COLS, IC_INFO, derive, netKey, pinHole, railHole, simulate, stripHole, tapHole, type BWire, type Board, type Hole, type IC, type ICType, type Led, type Sw, type Val } from '../logic/breadboard';
import { coverToString, minimize } from '../logic/qm';

export interface BbHooks {
  getMain: () => { vars: string[]; values: number[] };
  sendExpr: (expr: string) => void;
  reduced: () => boolean;
}

const X0 = 62, P = 24, W = 830, H = 496;
const rowY = (half: 0 | 1, row: number) => (half === 0 ? 112 : 280) + row * P;
const RAIL_Y = [34, 58, 434, 458];
const colX = (c: number) => X0 + c * P;
const WIRE_COLORS = ['#e5484d', '#2f81d8', '#2e9e5b', '#e0a100', '#8e5bd8', '#e5702f', '#18a0a0'];
const LETTERS = 'ABCDE';
const LED_LETTERS = 'FGHJ';

function holePos(h: Hole): { x: number; y: number } {
  const m = /^s(\d)-(\d+)-(\d)$/.exec(h);
  if (m) return { x: colX(+m[2]), y: rowY(+m[1] as 0 | 1, +m[3]) };
  const r = /^r(\d)-(\d+)$/.exec(h)!;
  return { x: colX(+r[2]), y: RAIL_Y[+r[1]] };
}
const ALL_HOLES: Hole[] = [];
for (let c = 0; c < COLS; c++) {
  for (let r = 0; r < 5; r++) { ALL_HOLES.push(stripHole(0, c, r), stripHole(1, c, r)); }
  for (let k = 0; k < 4; k++) ALL_HOLES.push(railHole(k, c));
}

const PART_BTNS: { t: ICType; label: string }[] = [
  { t: '7404', label: '7404 NOT' }, { t: '7408', label: '7408 AND' }, { t: '7432', label: '7432 OR' },
  { t: '7400', label: '7400 NAND' }, { t: '7402', label: '7402 NOR' }, { t: '7486', label: '7486 XOR' },
];

export function initBreadboard(root: HTMLElement, hooks: BbHooks) {
  const b: Board = { ics: [], sws: [], leds: [], wires: [] };
  let nid = 1;
  type Sel = { k: 'ic' | 'sw' | 'led' | 'wire'; id: number } | null;
  let sel: Sel = null;
  let fresh: { k: string; id: number } | null = null;
  const prevLed = new Map<number, Val>();
  const prevSw = new Map<number, number>();
  let drag: { k: 'ic' | 'sw' | 'led'; id: number; ox: number; oy: number; x: number; y: number; moved: boolean } | null = null;
  let link: { a: Hole; x: number; y: number } | null = null;

  root.innerHTML = `
    <div class="ws-top card">
      <div class="ws-bar" id="bb-bar">
        <span class="hint">IC 晶片</span>
        ${PART_BTNS.map((p) => `<button class="btn" data-ic="${p.t}" title="${IC_INFO[p.t].desc}">${p.label}</button>`).join('')}
        <span class="hint">零件</span>
        <button class="btn" data-sw="1">輸入開關</button>
        <button class="btn" data-led="1">LED 輸出</button>
        <span class="ws-sp"></span>
        <button class="btn subtle" id="bb-demo">放入範例</button>
        <button class="btn subtle" id="bb-del" disabled>刪除選取</button>
        <button class="btn subtle" id="bb-clear">清空</button>
      </div>
      <p class="ws-help" id="bb-help">從孔拖到另一個孔拉出跳線；IC 在中間溝槽，14 腳接紅軌 +、7 腳接藍軌 −；點開關切換；Delete 刪除選取。</p>
    </div>
    <div class="ws-grid">
      <section class="card ws-canvas-card"><svg id="bb-svg" class="ws-svg bb-svg" viewBox="0 0 ${W} ${H}" role="application" aria-label="麵包板">
        <g id="bb-static"></g><g id="bb-dyn"></g>
      </svg></section>
      <section class="card ws-side" id="bb-side"></section>
    </div>`;
  const svg = root.querySelector<SVGSVGElement>('#bb-svg')!;
  const dyn = svg.querySelector<SVGGElement>('#bb-dyn')!;
  const side = root.querySelector<HTMLElement>('#bb-side')!;
  const delBtn = root.querySelector<HTMLButtonElement>('#bb-del')!;
  const help = root.querySelector<HTMLElement>('#bb-help')!;

  // 靜態：板子、孔、電源軌（只畫一次）
  (() => {
    let s = `<rect class="bb-board" x="${X0 - 34}" y="12" width="${COLS * P + 44}" height="${H - 30}" rx="12"/>`;
    s += `<rect class="bb-chan" x="${X0 - 28}" y="${rowY(0, 4) + 14}" width="${COLS * P + 32}" height="${rowY(1, 0) - rowY(0, 4) - 28}" rx="4"/>`;
    [0, 1, 2, 3].forEach((k) => {
      const plus = k % 2 === 0;
      s += `<rect class="bb-rail ${plus ? 'plus' : 'minus'}" x="${X0 - 14}" y="${RAIL_Y[k] - 3}" width="${(COLS - 1) * P + 28}" height="2" rx="1"/>`;
      s += `<text class="bb-sign ${plus ? 'plus' : 'minus'}" x="${X0 - 24}" y="${RAIL_Y[k] + 4}" text-anchor="middle">${plus ? '+' : '−'}</text>`;
    });
    for (let c = 0; c < COLS; c++) if ((c + 1) % 5 === 0 || c === 0) s += `<text class="bb-lab" x="${colX(c)}" y="${rowY(0, 0) - 14}" text-anchor="middle">${c + 1}</text>`;
    'abcde'.split('').forEach((l, i) => (s += `<text class="bb-lab" x="${X0 - 24}" y="${rowY(0, i) + 4}" text-anchor="middle">${l}</text>`));
    'fghij'.split('').forEach((l, i) => (s += `<text class="bb-lab" x="${X0 - 24}" y="${rowY(1, i) + 4}" text-anchor="middle">${l}</text>`));
    for (const h of ALL_HOLES) { const p = holePos(h); s += `<rect class="bb-hole" x="${p.x - 3.5}" y="${p.y - 3.5}" width="7" height="7" rx="1.5"/>`; }
    (svg.querySelector('#bb-static') as SVGGElement).innerHTML = s;
  })();

  const occupied = (except?: { k: string; id: number }): Set<Hole> => {
    const o = new Set<Hole>();
    for (const ic of b.ics) for (let p = 1; p <= 14; p++) o.add(pinHole(ic, p));
    for (const s of b.sws) if (!(except?.k === 'sw' && except.id === s.id)) o.add(s.hole);
    for (const l of b.leds) if (!(except?.k === 'led' && except.id === l.id)) o.add(l.hole);
    return o;
  };
  const nearest = (x: number, y: number, max = 13, skip?: Set<Hole>): Hole | null => {
    let best: Hole | null = null, bd = max * max;
    for (const h of ALL_HOLES) {
      if (skip?.has(h)) continue;
      const p = holePos(h), d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  };
  const pt = (e: PointerEvent) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };
  const say = (msg: string) => {
    const old = help.dataset.base ?? (help.dataset.base = help.textContent ?? '');
    help.textContent = msg;
    help.classList.add('warn');
    window.setTimeout(() => { help.textContent = old; help.classList.remove('warn'); }, 2000);
  };

  const icRect = (ic: IC) => ({ x: colX(ic.col) - 11, w: 6 * P + 22 });
  const wirePath = (a: { x: number; y: number }, c: { x: number; y: number }) => {
    const top = Math.max(14, Math.min(a.y, c.y) - 22 - Math.abs(a.x - c.x) * 0.1);
    return `M${a.x} ${a.y}C${a.x} ${top} ${c.x} ${top} ${c.x} ${c.y}`;
  };

  function render() {
    const sim = simulate(b);
    const f = fresh;
    fresh = null;
    let s = '';
    // IC
    for (const ic of b.ics) {
      const r = icRect(ic), y0 = rowY(0, 4) + 10, y1 = rowY(1, 0) - 10;
      const isDrag = drag?.k === 'ic' && drag.id === ic.id;
      const dx = isDrag ? drag!.x - colX(ic.col) : 0;
      const powered = !sim.unpowered.includes(ic.id);
      let pins = '';
      for (let p = 1; p <= 14; p++) {
        const hp = holePos(pinHole(ic, p)), top = p > 7;
        pins += `<rect class="bb-pin" x="${hp.x - 3}" y="${top ? y0 - 14 : y1 - 4}" width="6" height="18" rx="1"/>`;
        pins += `<text class="bb-pn" x="${hp.x}" y="${top ? y0 + 12 : y1 - 6}" text-anchor="middle">${p}</text>`;
      }
      const cls = `bb-ic${sel?.k === 'ic' && sel.id === ic.id ? ' sel' : ''}${powered ? '' : ' off'}${f?.k === 'ic' && f.id === ic.id ? ' bb-new' : ''}${isDrag ? ' dragging' : ''}`;
      s += `<g class="${cls}" data-ic="${ic.id}" transform="translate(${dx} 0)"><rect class="bb-icb" x="${r.x}" y="${y0}" width="${r.w}" height="${y1 - y0}" rx="4"/><path class="bb-notch" d="M${r.x} ${(y0 + y1) / 2 - 6}a6 6 0 0 1 0 12"/>${pins}<text class="bb-ict" x="${r.x + r.w / 2}" y="${(y0 + y1) / 2 - 1}" text-anchor="middle">${ic.type}</text><text class="bb-icd" x="${r.x + r.w / 2}" y="${(y0 + y1) / 2 + 12}" text-anchor="middle">${IC_INFO[ic.type].desc}</text></g>`;
    }
    // 線
    b.wires.forEach((w) => {
      const a = holePos(w.a), c = holePos(w.b), col = WIRE_COLORS[w.id % WIRE_COLORS.length];
      const d = wirePath(a, c);
      const cls = `bb-wire${sel?.k === 'wire' && sel.id === w.id ? ' sel' : ''}${f?.k === 'wire' && f.id === w.id ? ' bb-draw' : ''}`;
      s += `<g data-wire="${w.id}"><path class="bb-hit" d="${d}"/><path class="${cls}" pathLength="1" style="stroke:${col}" d="${d}"/><circle class="bb-end" cx="${a.x}" cy="${a.y}" r="4.5" style="fill:${col}"/><circle class="bb-end" cx="${c.x}" cy="${c.y}" r="4.5" style="fill:${col}"/></g>`;
    });
    if (link) s += `<path class="bb-wire tmp" d="${wirePath(holePos(link.a), link)}"/>`;
    // 開關
    for (const sw of b.sws) {
      const isDrag = drag?.k === 'sw' && drag.id === sw.id;
      const p = isDrag ? { x: drag!.x, y: drag!.y } : holePos(sw.hole);
      const chg = prevSw.has(sw.id) && prevSw.get(sw.id) !== sw.v;
      s += `<g class="bb-sw${sw.v ? ' on' : ''}${sel?.k === 'sw' && sel.id === sw.id ? ' sel' : ''}${f?.k === 'sw' && f.id === sw.id ? ' bb-new' : ''}${chg ? ' chg' : ''}${isDrag ? ' dragging' : ''}" data-sw="${sw.id}" transform="translate(${p.x} ${p.y})"><rect class="bb-swb" x="-11" y="-11" width="22" height="22" rx="5"/><rect class="bb-knob" x="-8" y="${sw.v ? -8 : 1}" width="16" height="7" rx="3"/><text class="bb-swl" x="0" y="-15" text-anchor="middle">${sw.label}</text></g>`;
      prevSw.set(sw.id, sw.v);
    }
    // LED
    for (const l of b.leds) {
      const isDrag = drag?.k === 'led' && drag.id === l.id;
      const p = isDrag ? { x: drag!.x, y: drag!.y } : holePos(l.hole);
      const v = sim.leds.get(l.id) ?? null;
      const chg = prevLed.has(l.id) && prevLed.get(l.id) !== v;
      s += `<g class="bb-led${v === 1 ? ' on' : v === null ? ' nc' : ''}${sel?.k === 'led' && sel.id === l.id ? ' sel' : ''}${f?.k === 'led' && f.id === l.id ? ' bb-new' : ''}${chg ? ' chg' : ''}${isDrag ? ' dragging' : ''}" data-led="${l.id}" transform="translate(${p.x} ${p.y})"><circle class="bb-glow" r="15"/><circle class="bb-led-c" r="9"/><text class="bb-swl" x="0" y="-15" text-anchor="middle">${l.label}</text></g>`;
      prevLed.set(l.id, v);
    }
    dyn.innerHTML = s;
    delBtn.disabled = !sel;
    renderSide();
  }

  let sideSig = '';
  function renderSide() {
    const d = derive(b);
    const mn = hooks.getMain();
    const sig = JSON.stringify([d.ok, d.error, d.rows, d.switches.map((x) => x.label), d.leds.map((x) => x.label), mn.vars.length, mn.values]);
    if (sig === sideSig) return; // 內容沒變就不重畫（避免拖動時一直閃）
    sideSig = sig;
    if (!d.ok) {
      side.innerHTML = `<div class="card-head"><h2 class="ws-h">推導結果</h2></div><p class="ws-err">${d.error}</p>`;
      return;
    }
    const k = d.switches.length;
    const vars = d.switches.map((s) => s.label);
    let extra = '';
    if (d.leds.length === 1) {
      const values = d.rows.map((r) => r[0] as number);
      const expr = coverToString(minimize(values, k).cover, vars, values);
      const main = hooks.getMain();
      let cmp: string;
      if (main.vars.length === k) {
        const diff = values.flatMap((v, m) => (main.values[m] !== 2 && main.values[m] !== v ? [m] : []));
        cmp = diff.length ? `<p class="ws-cmp bad">和主畫面的函數不同：差在最小項 ${diff.map((m) => 'm' + m).join('、')}</p>` : `<p class="ws-cmp ok">和主畫面的函數相同（任意項不計）</p>`;
      } else cmp = `<p class="ws-cmp muted">主畫面是 ${main.vars.length} 個變數，你的電路是 ${k} 個，無法直接比較</p>`;
      extra = `<div class="result small"><span class="fx">${d.leds[0].label} =</span> <span class="expr">${expr.replace(/([A-E])'/g, '<span class="ov">$1</span>')}</span></div>${cmp}<button class="btn" id="bb-send">把最簡式送到主畫面</button>`;
      queueMicrotask(() => side.querySelector('#bb-send')?.addEventListener('click', () => hooks.sendExpr(expr)));
    }
    side.innerHTML = `<div class="card-head"><h2 class="ws-h">推導結果</h2></div>${extra}
      <div class="tt-wrap ws-tt"><table class="tt ws-fade"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}${d.leds.map((l) => `<th>${l.label}</th>`).join('')}</tr></thead><tbody>
        ${d.rows.map((r, m) => `<tr class="${r[0] === 1 ? 'one' : ''}" style="--k:${m}">${vars.map((_, i) => `<td>${(m >> (k - 1 - i)) & 1}</td>`).join('')}${r.map((v) => `<td class="f">${v}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;
  }

  // 互動
  const removeSel = () => {
    if (!sel) return;
    const id = sel.id;
    if (sel.k === 'ic') b.ics = b.ics.filter((x) => x.id !== id);
    else if (sel.k === 'sw') b.sws = b.sws.filter((x) => x.id !== id);
    else if (sel.k === 'led') b.leds = b.leds.filter((x) => x.id !== id);
    else b.wires = b.wires.filter((x) => x.id !== id);
    sel = null;
    render();
  };
  svg.addEventListener('pointerdown', (e) => {
    const t = e.target as Element;
    const p = pt(e);
    const part = t.closest<SVGElement>('[data-ic],[data-sw],[data-led]');
    if (part) {
      const k = (part.dataset.ic ? 'ic' : part.dataset.sw ? 'sw' : 'led') as 'ic' | 'sw' | 'led';
      const id = +(part.dataset.ic ?? part.dataset.sw ?? part.dataset.led)!;
      sel = { k, id };
      const base = k === 'ic' ? { x: colX(b.ics.find((q) => q.id === id)!.col), y: 0 } : holePos((k === 'sw' ? b.sws : b.leds).find((q) => q.id === id)!.hole);
      drag = { k, id, ox: p.x - base.x, oy: p.y - base.y, x: base.x, y: base.y, moved: false };
      svg.setPointerCapture(e.pointerId);
      render();
      return;
    }
    const wr = t.closest<SVGElement>('[data-wire]');
    if (wr) { sel = { k: 'wire', id: +wr.dataset.wire! }; render(); return; }
    const h = nearest(p.x, p.y, 12, occupied());
    if (h) { link = { a: h, x: p.x, y: p.y }; svg.setPointerCapture(e.pointerId); sel = null; render(); return; }
    sel = null;
    render();
  });
  svg.addEventListener('pointermove', (e) => {
    const p = pt(e);
    if (link) { link.x = p.x; link.y = p.y; render(); }
    else if (drag) {
      drag.moved = true;
      drag.x = p.x - drag.ox; drag.y = p.y - drag.oy;
      if (drag.k === 'ic') {
        const ic = b.ics.find((q) => q.id === drag!.id)!;
        const col = Math.max(0, Math.min(COLS - 7, Math.round((p.x - drag.ox - X0) / P)));
        if (!b.ics.some((o) => o.id !== ic.id && Math.abs(o.col - col) < 7)) ic.col = col;
        drag.x = colX(ic.col);
      }
      render();
    }
  });
  svg.addEventListener('pointerup', (e) => {
    const p = pt(e);
    if (link) {
      const h = nearest(p.x, p.y, 13, occupied());
      const a = link.a;
      link = null;
      if (h && h !== a && netKey(h) !== netKey(a)) {
        const w: BWire = { id: nid++, a, b: h };
        b.wires.push(w);
        fresh = { k: 'wire', id: w.id };
      } else if (h && h !== a) say('這兩個孔本來就相連了');
      render();
    } else if (drag) {
      const d = drag;
      drag = null;
      if (d.k === 'sw' || d.k === 'led') {
        const list = d.k === 'sw' ? b.sws : b.leds;
        const part = list.find((q) => q.id === d.id)!;
        if (d.moved) {
          const h = nearest(d.x, d.y, 16, occupied({ k: d.k, id: d.id }));
          if (h) part.hole = h; else say('這裡不能放，已放回原位');
        } else if (d.k === 'sw') (part as Sw).v = (part as Sw).v ? 0 : 1;
      }
      render();
    }
  });
  addEventListener('keydown', (e) => {
    if (root.hidden || (e.target as Element).closest('input, textarea')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); }
  });
  delBtn.addEventListener('click', removeSel);

  const firstFreeCol = () => {
    for (let c = 0; c <= COLS - 7; c++) if (!b.ics.some((o) => Math.abs(o.col - c) < 7)) return c;
    return -1;
  };
  /** 找一個不在任何 IC 所占欄位上的空孔 */
  const freeHole = (rows: [0 | 1, number][]) => {
    const occ = occupied();
    for (let c = COLS - 1; c >= 0; c--) {
      if (b.ics.some((ic) => c >= ic.col && c <= ic.col + 6)) continue;
      for (const [half, r] of rows) if (!occ.has(stripHole(half, c, r))) return stripHole(half, c, r);
    }
    return null;
  };
  root.querySelector('#bb-bar')!.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const ic = t.closest<HTMLElement>('[data-ic]');
    if (ic) {
      const col = firstFreeCol();
      if (col < 0) return say('麵包板放不下更多 IC 了');
      const n: IC = { id: nid++, type: ic.dataset.ic as ICType, col };
      b.ics.push(n); sel = { k: 'ic', id: n.id }; fresh = { k: 'ic', id: n.id }; render(); return;
    }
    if (t.closest('[data-sw]')) {
      const label = LETTERS.split('').find((l) => !b.sws.some((s) => s.label === l));
      const h = freeHole([[0, 0], [0, 1]]);
      if (!label) return say('輸入開關最多 5 個');
      if (!h) return say('沒有空的孔了');
      const n: Sw = { id: nid++, label, hole: h, v: 0 };
      b.sws.push(n); sel = { k: 'sw', id: n.id }; fresh = { k: 'sw', id: n.id }; render(); return;
    }
    if (t.closest('[data-led]')) {
      const label = LED_LETTERS.split('').find((l) => !b.leds.some((s) => s.label === l));
      const h = freeHole([[1, 4], [1, 3]]);
      if (!label) return say('LED 最多 4 顆');
      if (!h) return say('沒有空的孔了');
      const n: Led = { id: nid++, label, hole: h };
      b.leds.push(n); sel = { k: 'led', id: n.id }; fresh = { k: 'led', id: n.id }; render();
    }
  });
  root.querySelector('#bb-clear')!.addEventListener('click', () => {
    b.ics = []; b.sws = []; b.leds = []; b.wires = []; sel = null; prevLed.clear(); prevSw.clear(); render();
  });
  root.querySelector('#bb-demo')!.addEventListener('click', () => {
    b.ics = []; b.sws = []; b.leds = []; b.wires = []; sel = null; prevLed.clear(); prevSw.clear();
    // F = A·B + A'·C：7404 做 NOT，7408 做兩個 AND，7432 做 OR
    const n = { id: nid++, type: '7404' as ICType, col: 1 }, a = { id: nid++, type: '7408' as ICType, col: 9 }, o = { id: nid++, type: '7432' as ICType, col: 17 };
    b.ics.push(n, a, o);
    const A: Sw = { id: nid++, label: 'A', hole: stripHole(0, 25, 0), v: 0 }, B: Sw = { id: nid++, label: 'B', hole: stripHole(0, 26, 0), v: 0 }, C: Sw = { id: nid++, label: 'C', hole: stripHole(0, 27, 0), v: 0 };
    b.sws.push(A, B, C);
    b.leds.push({ id: nid++, label: 'F', hole: stripHole(1, 28, 4) });
    const wire = (x: Hole, y: Hole) => b.wires.push({ id: nid++, a: x, b: y });
    const tp = (ic: IC, p: number) => tapHole(pinHole(ic, p));
    for (const [i, ic] of [n, a, o].entries()) { wire(tp(ic, 14), railHole(0, ic.col + 1 + i)); wire(tp(ic, 7), railHole(1, ic.col + 5 - i)); }
    wire(stripHole(0, 25, 2), tp(n, 1)); wire(stripHole(0, 25, 3), tp(a, 1));
    wire(stripHole(0, 26, 2), tp(a, 2));
    wire(tp(n, 2), tp(a, 4));
    wire(stripHole(0, 27, 2), tp(a, 5));
    wire(tp(a, 3), tp(o, 1)); wire(tp(a, 6), tp(o, 2));
    wire(tp(o, 3), stripHole(1, 28, 2));
    fresh = null;
    render();
  });
  render();
  return { refresh: render };
}
