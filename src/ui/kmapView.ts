import { bits, cellMinterm, layoutFor } from '../logic/kmap';
import { covers, type Implicant } from '../logic/qm';

const CELL = 56;
const LEFT = 76;
const TOP = 52;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export const GROUP_COLORS = 6;

export function renderKmap(vars: string[], values: number[], cover: Implicant[]): string {
  const n = vars.length;
  const L = layoutFor(n);
  const rowNames = L.rowVars.map((i) => vars[i]).join('');
  const colNames = L.colVars.map((i) => vars[i]).join('');
  const W = LEFT + L.cols * CELL + 8;
  const H = TOP + L.rows * CELL + 8;

  const layerSvg = (layer: number) => {
    const inGroup = cover.map((p) => (l: number, r: number, c: number) => covers(p, cellMinterm(L, l, r, c)));
    let s = `<svg class="kmap" viewBox="0 0 ${W} ${H}" width="${W}" role="group" aria-label="卡諾圖">`;
    // 軸標
    s += `<line class="axis" x1="10" y1="10" x2="${LEFT - 6}" y2="${TOP - 6}"/>`;
    s += `<text class="axis-t" x="${LEFT - 8}" y="22" text-anchor="end">${esc(colNames)}</text>`;
    s += `<text class="axis-t" x="12" y="${TOP - 10}">${esc(rowNames)}</text>`;
    L.colCodes.forEach((code, c) => {
      s += `<text class="code" x="${LEFT + c * CELL + CELL / 2}" y="${TOP - 12}" text-anchor="middle">${bits(code, L.colVars.length)}</text>`;
    });
    L.rowCodes.forEach((code, r) => {
      s += `<text class="code" x="${LEFT - 12}" y="${TOP + r * CELL + CELL / 2 + 5}" text-anchor="end">${bits(code, L.rowVars.length)}</text>`;
    });
    // 格子
    for (let r = 0; r < L.rows; r++) {
      for (let c = 0; c < L.cols; c++) {
        const m = cellMinterm(L, layer, r, c);
        const v = values[m];
        const x = LEFT + c * CELL, y = TOP + r * CELL;
        const label = v === 2 ? 'X' : String(v);
        s += `<g class="cell v${v}" data-m="${m}" tabindex="0" role="button" aria-label="m${m} = ${label}，按下切換">
          <rect x="${x + 1}" y="${y + 1}" width="${CELL - 2}" height="${CELL - 2}" rx="6"/>
          <text x="${x + CELL / 2}" y="${y + CELL / 2 + 6}" text-anchor="middle" class="val">${label}</text>
          <text x="${x + CELL - 6}" y="${y + 13}" text-anchor="end" class="mi">${m}</text>
        </g>`;
      }
    }
    // 圈組（只畫邊界，環繞時自然斷開）
    cover.forEach((_, gi) => {
      const inS = (l: number, r: number, c: number) =>
        inGroup[gi](l, ((r % L.rows) + L.rows) % L.rows, ((c % L.cols) + L.cols) % L.cols);
      const inset = 4 + (gi % 3) * 3.5;
      const cls = `g g${gi % GROUP_COLORS}`;
      for (let r = 0; r < L.rows; r++) {
        for (let c = 0; c < L.cols; c++) {
          if (!inS(layer, r, c)) continue;
          const x0 = LEFT + c * CELL, y0 = TOP + r * CELL, x1 = x0 + CELL, y1 = y0 + CELL;
          const up = inS(layer, r - 1, c), dn = inS(layer, r + 1, c);
          const lf = inS(layer, r, c - 1), rt = inS(layer, r, c + 1);
          if (!up) {
            const a = lf && !inS(layer, r - 1, c - 1) ? 0 : inset;
            const b = rt && !inS(layer, r - 1, c + 1) ? 0 : inset;
            s += `<line class="${cls}" x1="${x0 + a}" y1="${y0 + inset}" x2="${x1 - b}" y2="${y0 + inset}"/>`;
          }
          if (!dn) {
            const a = lf && !inS(layer, r + 1, c - 1) ? 0 : inset;
            const b = rt && !inS(layer, r + 1, c + 1) ? 0 : inset;
            s += `<line class="${cls}" x1="${x0 + a}" y1="${y1 - inset}" x2="${x1 - b}" y2="${y1 - inset}"/>`;
          }
          if (!lf) {
            const a = up && !inS(layer, r - 1, c - 1) ? 0 : inset;
            const b = dn && !inS(layer, r + 1, c - 1) ? 0 : inset;
            s += `<line class="${cls}" x1="${x0 + inset}" y1="${y0 + a}" x2="${x0 + inset}" y2="${y1 - b}"/>`;
          }
          if (!rt) {
            const a = up && !inS(layer, r - 1, c + 1) ? 0 : inset;
            const b = dn && !inS(layer, r + 1, c + 1) ? 0 : inset;
            s += `<line class="${cls}" x1="${x1 - inset}" y1="${y0 + a}" x2="${x1 - inset}" y2="${y1 - b}"/>`;
          }
        }
      }
    });
    return s + '</svg>';
  };

  if (L.layers === 1) return `<div class="kmap-wrap">${layerSvg(0)}</div>`;
  return `<div class="kmap-wrap layers">${[0, 1]
    .map((l) => `<figure><figcaption>${esc(vars[0])} = ${l}</figcaption>${layerSvg(l)}</figure>`)
    .join('')}</div>`;
}
