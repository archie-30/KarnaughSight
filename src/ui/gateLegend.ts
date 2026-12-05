/** 邏輯閘圖例：符號、名稱、運算式與真值表 */
type G = { name: string; en: string; expr: string; ins: 1 | 2; f: (a: number, b: number) => number; body: string; bubble?: boolean; used?: boolean };

const AND_B = 'M8 4H26a14 14 0 0 1 0 28H8Z';
const OR_B = 'M8 4Q28 4 42 18Q28 32 8 32Q16 18 8 4Z';
const XOR_X = 'M3 4Q11 18 3 32';
const TRI = 'M10 4V32L38 18Z';

const GATES: G[] = [
  { name: '反相閘', en: 'NOT', expr: "A'", ins: 1, f: (a) => 1 - a, body: TRI, bubble: true, used: true },
  { name: '緩衝閘', en: 'BUF', expr: 'A', ins: 1, f: (a) => a, body: TRI },
  { name: '且閘', en: 'AND', expr: 'AB', ins: 2, f: (a, b) => a & b, body: AND_B, used: true },
  { name: '或閘', en: 'OR', expr: 'A+B', ins: 2, f: (a, b) => a | b, body: OR_B, used: true },
  { name: '反且閘', en: 'NAND', expr: '(AB)\'', ins: 2, f: (a, b) => 1 - (a & b), body: AND_B, bubble: true },
  { name: '反或閘', en: 'NOR', expr: "(A+B)'", ins: 2, f: (a, b) => 1 - (a | b), body: OR_B, bubble: true },
  { name: '互斥或閘', en: 'XOR', expr: 'A⊕B', ins: 2, f: (a, b) => a ^ b, body: OR_B + XOR_X },
  { name: '同或閘', en: 'XNOR', expr: '(A⊕B)\'', ins: 2, f: (a, b) => 1 - (a ^ b), body: OR_B + XOR_X, bubble: true },
];

function symbol(g: G): string {
  const w = g.bubble ? 66 : 58;
  const ox = g.bubble ? (g.en === 'NOT' ? 40 : 45) : 0;
  const end = g.en === 'NOT' ? 38 : g.body === AND_B ? 40 : 42;
  const ins = g.ins === 1
    ? '<path d="M0 18H10"/>'
    : g.body === AND_B ? '<path d="M0 11H8M0 25H8"/>' : g.body.includes(XOR_X) ? '<path d="M0 11H6M0 25H6"/>' : '<path d="M0 11H11M0 25H11"/>';
  const out = g.bubble ? `<circle cx="${end + 3.6}" cy="18" r="3.6"/><path d="M${end + 7.2} 18H${w}"/>` : `<path d="M${end} 18H${w}"/>`;
  void ox;
  return `<svg viewBox="0 0 ${w} 36" width="${w}" height="36" aria-hidden="true">${ins}<path d="${g.body}"/>${out}</svg>`;
}

function table(g: G): string {
  const rows = g.ins === 1 ? [[0], [1]] : [[0, 0], [0, 1], [1, 0], [1, 1]];
  return `<table class="gt"><thead><tr><th>A</th>${g.ins === 2 ? '<th>B</th>' : ''}<th>F</th></tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}<td class="f">${g.f(r[0], r[1] ?? 0)}</td></tr>`)
    .join('')}</tbody></table>`;
}

export function renderGateLegend(): string {
  return `<div class="gate-grid">${GATES.map(
    (g, i) => `<div class="gate-card${g.used ? ' used' : ''}" style="--k:${i}"><div class="gate-sym">${symbol(g)}</div><div class="gate-name"><b>${g.name}</b> <span>${g.en}</span></div><div class="gate-expr">F = ${g.expr}</div>${table(g)}</div>`
  ).join('')}</div><p class="gate-note">有色底的是本電路會用到的閘。</p>`;
}
