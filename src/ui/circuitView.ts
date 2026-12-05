import { termLiterals, type Implicant } from '../logic/qm';

// 把最簡 SOP 畫成 AND–OR 閘電路（SVG）。純程式排版，不使用 AI。
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function renderCircuit(cover: Implicant[], vars: string[], isConst: 0 | 1 | null): string {
  if (isConst !== null) {
    return `<p class="empty">此函數恆為 <b>${isConst}</b>，不需要任何邏輯閘，直接把輸出接到${isConst ? '高電位 (VCC)' : '地 (GND)'}即可。</p>`;
  }
  const n = vars.length;
  const terms = cover.map((p) => termLiterals(p, n));
  const usedVars = [...new Set(terms.flat().map((l) => l.idx))].sort((a, b) => a - b);
  const needComp = new Set(terms.flat().filter((l) => l.neg).map((l) => l.idx));
  const busX = new Map<string, number>();
  usedVars.forEach((v, p) => {
    busX.set(`${v}+`, 44 + p * 66);
    busX.set(`${v}-`, 44 + p * 66 + 24);
  });
  const busRight = 44 + usedVars.length * 66;

  const GW = 54;
  const ROW_GAP = 22;
  let y = 104;
  const rows = terms.map((lits) => {
    const k = lits.length;
    const gh = k === 1 ? 20 : Math.max(44, 16 * k + 8);
    const row = { lits, gy: y, gh, k };
    y += gh + ROW_GAP;
    return row;
  });
  const bodyBottom = y - ROW_GAP;

  const gx = busRight + 40;
  const wires: string[] = [];
  const dots: string[] = [];
  const shapes: string[] = [];
  const texts: string[] = [];
  let wi = 0;
  const wire = (d: string) => wires.push(`<path class="wire" pathLength="1" style="--i:${Math.min(wi++, 24)}" d="${d}"/>`);
  const dot = (x: number, yy: number) => dots.push(`<circle class="dot" cx="${x}" cy="${yy}" r="3.2"/>`);

  // 先算出每條匯流排最後一個接點，線只畫到那裡
  const lastTap = new Map<string, number>();
  const tap = (key: string, y: number) => lastTap.set(key, Math.max(lastTap.get(key) ?? 0, y));
  rows.forEach(({ lits, gy, gh, k }) => {
    lits.forEach((l, i) => tap(`${l.idx}${l.neg ? '-' : '+'}`, k === 1 ? gy + gh / 2 : gy + (gh * (i + 1)) / (k + 1)));
  });

  // 輸入標籤、匯流排與反相器
  usedVars.forEach((v) => {
    const xt = busX.get(`${v}+`)!;
    texts.push(`<text class="pin" x="${xt}" y="22" text-anchor="middle">${esc(vars[v])}</text>`);
    wire(`M${xt} 30 V${Math.max(lastTap.get(`${v}+`) ?? 0, needComp.has(v) ? 48 : 30)}`);
    if (needComp.has(v)) {
      const xc = busX.get(`${v}-`)!;
      wire(`M${xt} 48 H${xc} V58`);
      dot(xt, 48);
      shapes.push(`<path class="gate" d="M${xc - 7.5} 58 H${xc + 7.5} L${xc} 74 Z"/><circle class="gate" cx="${xc}" cy="78" r="3.6"/>`);
      wire(`M${xc} 82 V${Math.max(lastTap.get(`${v}-`) ?? 82, 82)}`);
    }
  });

  // 乘積項
  const outs: { x: number; y: number }[] = [];
  rows.forEach(({ lits, gy, gh, k }) => {
    const outY = gy + gh / 2;
    if (k === 1) {
      const l = lits[0];
      const x = busX.get(`${l.idx}${l.neg ? '-' : '+'}`)!;
      wire(`M${x} ${outY} H${gx + GW}`);
      dot(x, outY);
      outs.push({ x: gx + GW, y: outY });
      return;
    }
    const ar = GW * 0.45;
    shapes.push(`<path class="gate" d="M${gx} ${gy} h${GW - ar} a${ar} ${gh / 2} 0 0 1 0 ${gh} h${-(GW - ar)} z"><title>AND</title></path>`);
    lits.forEach((l, i) => {
      const py = gy + (gh * (i + 1)) / (k + 1);
      const x = busX.get(`${l.idx}${l.neg ? '-' : '+'}`)!;
      wire(`M${x} ${py} H${gx}`);
      dot(x, py);
    });
    wire(`M${gx + GW} ${outY} h6`);
    outs.push({ x: gx + GW + 6, y: outY });
  });

  // OR 閘與輸出
  const T = rows.length;
  let width = gx + GW + 90;
  let height = bodyBottom + 36;
  if (T === 1) {
    const o = outs[0];
    wire(`M${o.x} ${o.y} H${o.x + 40}`);
    texts.push(`<text class="pin out" x="${o.x + 48}" y="${o.y + 5}">F</text>`);
    width = o.x + 80;
  } else {
    const OW = 58;
    const oh = Math.max(48, 16 * T + 8);
    const mid = (rows[0].gy + bodyBottom) / 2;
    const oy = mid - oh / 2;
    const ox = gx + GW + 6 + 20 + Math.ceil(T / 2) * 9 + 14;
    shapes.push(
      `<path class="gate" d="M${ox} ${oy} Q${ox + OW * 0.5} ${oy} ${ox + OW} ${oy + oh / 2} Q${ox + OW * 0.5} ${oy + oh} ${ox} ${oy + oh} Q${ox + OW * 0.28} ${oy + oh / 2} ${ox} ${oy} Z"><title>OR</title></path>`,
    );
    outs.forEach((o, j) => {
      const py = oy + (oh * (j + 1)) / (T + 1);
      const f = (j + 1) / (T + 1);
      const px = ox + 0.56 * OW * f * (1 - f);
      const midX = o.x + 10 + Math.min(j, T - 1 - j) * 9;
      wire(`M${o.x} ${o.y} H${midX} V${py} H${px}`);
    });
    wire(`M${ox + OW} ${oy + oh / 2} h40`);
    texts.push(`<text class="pin out" x="${ox + OW + 48}" y="${oy + oh / 2 + 5}">F</text>`);
    width = ox + OW + 80;
    height = Math.max(height, oy + oh + 24);
  }

  return `<svg class="circuit" viewBox="0 0 ${width} ${height}" width="${width}" role="img" aria-label="AND–OR 邏輯閘電路">
    <g class="wires">${wires.join('')}</g>
    <g class="shapes">${shapes.join('')}</g>
    <g class="dots">${dots.join('')}</g>
    <g>${texts.join('')}</g>
  </svg>`;
}
