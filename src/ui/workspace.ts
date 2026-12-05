import { analyze, inputCount, type CNode, type CWire, type Circuit, type GateType } from '../logic/circuit';
import { coverToString, minimize } from '../logic/qm';

export interface WsHooks {
  /** 主畫面目前的函數（用來比較） */
  getMain: () => { vars: string[]; values: number[] };
  /** 把式子送到主畫面並切回 */
  sendExpr: (expr: string) => void;
}

const W = 960, H = 540;
const GATE_W = 84, GATE_H = 56, IO_W = 56, IO_H = 38;
const LETTERS = 'ABCDE';
const PALETTE: { t: GateType; name: string }[] = [
  { t: 'IN', name: '輸入' }, { t: 'OUT', name: '輸出 F' }, { t: 'NOT', name: 'NOT' }, { t: 'AND', name: 'AND' }, { t: 'OR', name: 'OR' },
  { t: 'NAND', name: 'NAND' }, { t: 'NOR', name: 'NOR' }, { t: 'XOR', name: 'XOR' }, { t: 'XNOR', name: 'XNOR' },
];

const size = (n: CNode) => (n.type === 'IN' || n.type === 'OUT' ? { w: IO_W, h: IO_H } : { w: GATE_W, h: GATE_H });
const inPort = (n: CNode, p: number) => {
  const s = size(n), k = inputCount(n.type);
  return { x: n.x, y: n.y + (s.h * (p + 1)) / (k + 1) };
};
const outPort = (n: CNode) => ({ x: n.x + size(n).w, y: n.y + size(n).h / 2 });

const AND_B = 'M0 0H42a28 28 0 0 1 0 56H0Z';
const OR_B = 'M0 0Q46 0 80 28Q46 56 0 56Q16 28 0 0Z';
function gateShape(t: GateType): string {
  const bub = (x: number) => `<circle class="ws-bub" cx="${x}" cy="28" r="4"/>`;
  switch (t) {
    case 'NOT': return `<path class="ws-body" d="M2 2V54L68 28Z"/>${bub(72)}`;
    case 'AND': return `<path class="ws-body" d="${AND_B}"/>`;
    case 'NAND': return `<path class="ws-body" transform="scale(.94 1)" d="${AND_B}"/>${bub(74)}`;
    case 'OR': return `<path class="ws-body" d="${OR_B}"/>`;
    case 'NOR': return `<path class="ws-body" transform="scale(.94 1)" d="${OR_B}"/>${bub(74)}`;
    case 'XOR': return `<path class="ws-body" transform="translate(4 0) scale(.95 1)" d="${OR_B}"/><path class="ws-body ws-arc" d="M-3 0Q13 28 -3 56"/>`;
    case 'XNOR': return `<path class="ws-body" transform="translate(4 0) scale(.9 1)" d="${OR_B}"/><path class="ws-body ws-arc" d="M-3 0Q13 28 -3 56"/>${bub(76)}`;
    default: return '';
  }
}

export function initWorkspace(root: HTMLElement, hooks: WsHooks) {
  const c: Circuit = { nodes: [], wires: [] };
  const inVal = new Map<number, number>(); // 輸入節點目前的開關值
  let nextId = 1;
  let sel: { kind: 'node'; id: number } | { kind: 'wire'; i: number } | null = null;
  let drag: { id: number; dx: number; dy: number } | null = null;
  let link: { from: number; x: number; y: number } | null = null;

  root.innerHTML = `
    <div class="ws-top card">
      <div class="ws-bar" id="ws-bar">
        <span class="hint">放置元件</span>
        ${PALETTE.map((p) => `<button class="btn" data-add="${p.t}">${p.name}</button>`).join('')}
        <span class="ws-sp"></span>
        <button class="btn subtle" id="ws-demo">放入範例</button>
        <button class="btn subtle" id="ws-del" disabled>刪除選取</button>
        <button class="btn subtle" id="ws-clear">清空</button>
      </div>
      <p class="ws-help" id="ws-help">拖動元件移動；從元件右側的圓點拖到另一個元件左側的圓點即可接線；點輸入方塊切換 0／1；選取後按 Delete 刪除。</p>
    </div>
    <div class="ws-grid">
      <section class="card ws-canvas-card"><svg id="ws-svg" class="ws-svg" viewBox="0 0 ${W} ${H}" role="application" aria-label="接線工作區"></svg></section>
      <section class="card ws-side" id="ws-side"></section>
    </div>`;
  const svg = root.querySelector<SVGSVGElement>('#ws-svg')!;
  const side = root.querySelector<HTMLElement>('#ws-side')!;
  const delBtn = root.querySelector<HTMLButtonElement>('#ws-del')!;

  const pt = (e: PointerEvent) => {
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const byId = (id: number) => c.nodes.find((n) => n.id === id)!;

  function add(t: GateType, x?: number, y?: number): CNode {
    const n: CNode = { id: nextId++, type: t, x: x ?? 80 + ((c.nodes.length * 36) % 300), y: y ?? 60 + ((c.nodes.length * 44) % 360) };
    if (t === 'IN') {
      const used = new Set(c.nodes.filter((q) => q.type === 'IN').map((q) => q.label));
      const free = LETTERS.split('').find((l) => !used.has(l));
      if (!free) { n.id = -1; return n; }
      n.label = free;
      inVal.set(n.id, 0);
    }
    if (t === 'OUT' && c.nodes.some((q) => q.type === 'OUT')) return { ...n, id: -1 };
    c.nodes.push(n);
    return n;
  }
  const connect = (from: number, to: number, port: number) => {
    if (from === to) return;
    for (let i = c.wires.length - 1; i >= 0; i--) if (c.wires[i].to === to && c.wires[i].port === port) c.wires.splice(i, 1);
    c.wires.push({ from, to, port });
  };
  const removeSel = () => {
    if (!sel) return;
    if (sel.kind === 'wire') c.wires.splice(sel.i, 1);
    else {
      const id = sel.id;
      c.nodes.splice(c.nodes.findIndex((n) => n.id === id), 1);
      for (let i = c.wires.length - 1; i >= 0; i--) if (c.wires[i].from === id || c.wires[i].to === id) c.wires.splice(i, 1);
    }
    sel = null;
    render();
  };

  const wirePath = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const d = Math.max(30, Math.abs(b.x - a.x) / 2);
    return `M${a.x} ${a.y}C${a.x + d} ${a.y} ${b.x - d} ${b.y} ${b.x} ${b.y}`;
  };

  function render() {
    const res = analyze(c);
    const live = res.ok ? res.eval(res.inputs.map((n) => inVal.get(n.id) ?? 0)) : null;
    const valOf = (id: number) => live?.get(id);
    let s = `<defs><pattern id="ws-dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" class="ws-dot"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#ws-dots)" data-bg="1"/>`;
    // 線
    c.wires.forEach((w, i) => {
      const a = outPort(byId(w.from)), b = inPort(byId(w.to), w.port);
      const v = valOf(w.from);
      const cls = `ws-wire${v === 1 ? ' hi' : v === 0 ? ' lo' : ''}${sel?.kind === 'wire' && sel.i === i ? ' sel' : ''}`;
      s += `<g data-wire="${i}"><path class="ws-hit" d="${wirePath(a, b)}"/><path class="${cls}" d="${wirePath(a, b)}"/></g>`;
    });
    if (link) s += `<path class="ws-wire tmp" d="${wirePath(outPort(byId(link.from)), link)}"/>`;
    // 節點
    for (const n of c.nodes) {
      const sz = size(n);
      const isSel = sel?.kind === 'node' && sel.id === n.id;
      let body = '';
      if (n.type === 'IN') {
        const v = inVal.get(n.id) ?? 0;
        body = `<rect class="ws-io ${v ? 'on' : ''}" width="${sz.w}" height="${sz.h}" rx="8"/><text class="ws-t" x="${sz.w / 2 - 8}" y="${sz.h / 2 + 5}" text-anchor="middle">${n.label}</text><text class="ws-v" x="${sz.w - 14}" y="${sz.h / 2 + 5}" text-anchor="middle">${v}</text>`;
      } else if (n.type === 'OUT') {
        const v = valOf(n.id);
        body = `<rect class="ws-io out ${v === 1 ? 'on' : ''}" width="${sz.w}" height="${sz.h}" rx="19"/><text class="ws-t" x="${sz.w / 2 - 8}" y="${sz.h / 2 + 5}" text-anchor="middle">F</text><text class="ws-v" x="${sz.w - 14}" y="${sz.h / 2 + 5}" text-anchor="middle">${v ?? '–'}</text>`;
      } else {
        body = gateShape(n.type) + ``;
      }
      let ports = '';
      for (let p = 0; p < inputCount(n.type); p++) {
        const q = inPort(n, p);
        ports += `<circle class="ws-port in" data-in="${n.id}:${p}" cx="${q.x - n.x}" cy="${q.y - n.y}" r="6"/>`;
      }
      if (n.type !== 'OUT') ports += `<circle class="ws-port out" data-out="${n.id}" cx="${sz.w}" cy="${sz.h / 2}" r="6"/>`;
      const label = n.type !== 'IN' && n.type !== 'OUT' ? `<text class="ws-name" x="${sz.w / 2}" y="${sz.h + 14}" text-anchor="middle">${n.type}</text>` : '';
      s += `<g class="ws-node${isSel ? ' sel' : ''}" data-node="${n.id}" transform="translate(${n.x} ${n.y})">${body}${label}${ports}</g>`;
    }
    if (!c.nodes.length) s += `<text class="ws-empty" x="${W / 2}" y="${H / 2}" text-anchor="middle">從上方放置輸入、閘與輸出，再拉線連起來</text>`;
    svg.innerHTML = s;
    delBtn.disabled = !sel;
    renderSide(res);
  }

  function renderSide(res: ReturnType<typeof analyze>) {
    if (!res.ok) {
      side.innerHTML = `<div class="card-head"><h2 class="ws-h">推導結果</h2></div><p class="ws-err">${res.error}</p>`;
      return;
    }
    const k = res.inputs.length;
    const vars = res.inputs.map((n) => n.label!);
    const values = res.values!;
    const min = minimize(values, k);
    const expr = coverToString(min.cover, vars, values);
    const gates = c.nodes.filter((n) => n.type !== 'IN' && n.type !== 'OUT').length;
    // 與主畫面比較
    const main = hooks.getMain();
    let cmp = '';
    if (main.vars.length === k) {
      const diff = values.flatMap((v, m) => (main.values[m] !== 2 && main.values[m] !== v ? [m] : []));
      cmp = diff.length
        ? `<p class="ws-cmp bad">和主畫面的函數不同：差在最小項 ${diff.map((m) => 'm' + m).join('、')}</p>`
        : `<p class="ws-cmp ok">和主畫面的函數相同（任意項不計）</p>`;
    } else cmp = `<p class="ws-cmp muted">主畫面是 ${main.vars.length} 個變數，你的電路是 ${k} 個，無法直接比較</p>`;
    side.innerHTML = `
      <div class="card-head"><h2 class="ws-h">推導結果</h2></div>
      <div class="result small"><span class="fx">F =</span> <span class="expr">${expr.replace(/([A-E])'/g, '<span class="ov">$1</span>')}</span></div>
      <p class="ws-gc">你的電路用了 ${gates} 個閘</p>
      <div class="tt-wrap ws-tt"><table class="tt"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}<th>F</th></tr></thead><tbody>
        ${values.map((v, m) => `<tr class="${v === 1 ? 'one' : ''}">${vars.map((_, i) => `<td>${(m >> (k - 1 - i)) & 1}</td>`).join('')}<td class="f">${v}</td></tr>`).join('')}
      </tbody></table></div>
      ${cmp}
      <button class="btn" id="ws-send">把最簡式送到主畫面</button>`;
    side.querySelector('#ws-send')?.addEventListener('click', () => hooks.sendExpr(expr));
  }

  // 互動
  svg.addEventListener('pointerdown', (e) => {
    const t = e.target as Element;
    const out = t.closest<SVGElement>('[data-out]');
    if (out) {
      const id = +out.dataset.out!;
      const p = pt(e);
      link = { from: id, x: p.x, y: p.y };
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const nd = t.closest<SVGElement>('[data-node]');
    if (nd) {
      const id = +nd.dataset.node!;
      const n = byId(id), p = pt(e);
      sel = { kind: 'node', id };
      drag = { id, dx: p.x - n.x, dy: p.y - n.y };
      (drag as { moved?: boolean }).moved = false;
      svg.setPointerCapture(e.pointerId);
      render();
      return;
    }
    const wr = t.closest<SVGElement>('[data-wire]');
    sel = wr ? { kind: 'wire', i: +wr.dataset.wire! } : null;
    render();
  });
  svg.addEventListener('pointermove', (e) => {
    if (link) {
      const p = pt(e);
      link.x = p.x; link.y = p.y;
      render();
    } else if (drag) {
      const p = pt(e), n = byId(drag.id), s = size(n);
      n.x = Math.max(0, Math.min(W - s.w, Math.round((p.x - drag.dx) / 12) * 12));
      n.y = Math.max(0, Math.min(H - s.h - 16, Math.round((p.y - drag.dy) / 12) * 12));
      (drag as { moved?: boolean }).moved = true;
      render();
    }
  });
  svg.addEventListener('pointerup', (e) => {
    if (link) {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<SVGElement>('[data-in]');
      if (el) {
        const [id, port] = el.dataset.in!.split(':').map(Number);
        connect(link.from, id, port);
      }
      link = null;
      render();
    } else if (drag) {
      const n = byId(drag.id);
      if (!(drag as { moved?: boolean }).moved && n.type === 'IN') inVal.set(n.id, 1 - (inVal.get(n.id) ?? 0)); // 沒拖動 = 點一下切換
      drag = null;
      render();
    }
  });
  addEventListener('keydown', (e) => {
    if (root.hidden || (e.target as Element).closest('input, textarea')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); }
  });
  root.querySelector('#ws-bar')!.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-add]');
    if (!b) return;
    const n = add(b.dataset.add as GateType);
    if (n.id === -1) { flash(b.dataset.add === 'IN' ? '輸入最多 5 個' : '只能放一個輸出'); return; }
    sel = { kind: 'node', id: n.id };
    render();
  });
  const flash = (msg: string) => {
    const h = root.querySelector<HTMLElement>('#ws-help')!;
    const old = h.textContent;
    h.textContent = msg;
    h.classList.add('warn');
    setTimeout(() => { h.textContent = old; h.classList.remove('warn'); }, 1800);
  };
  delBtn.addEventListener('click', removeSel);
  root.querySelector('#ws-clear')!.addEventListener('click', () => {
    c.nodes.length = 0; c.wires.length = 0; inVal.clear(); sel = null; render();
  });
  root.querySelector('#ws-demo')!.addEventListener('click', () => {
    c.nodes.length = 0; c.wires.length = 0; inVal.clear(); sel = null;
    const a = add('IN', 36, 60), b = add('IN', 36, 168), cc = add('IN', 36, 276);
    const nb = add('NOT', 168, 156);
    const g1 = add('AND', 312, 72), g2 = add('AND', 312, 228);
    const o = add('OR', 480, 144), f = add('OUT', 636, 156);
    const W_: CWire[] = [
      { from: a.id, to: g1.id, port: 0 }, { from: b.id, to: nb.id, port: 0 }, { from: nb.id, to: g1.id, port: 1 },
      { from: b.id, to: g2.id, port: 0 }, { from: cc.id, to: g2.id, port: 1 },
      { from: g1.id, to: o.id, port: 0 }, { from: g2.id, to: o.id, port: 1 }, { from: o.id, to: f.id, port: 0 },
    ];
    c.wires.push(...W_);
    render();
  });
  render();
  return { refresh: render };
}
