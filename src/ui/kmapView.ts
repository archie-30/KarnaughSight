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
        s += `<g class="cell v${v}" data-m="${m}" data-l="${layer}" data-r="${r}" data-c="${c}" style="--k:${r * L.cols + c}" tabindex="0" role="button" aria-label="m${m} = ${label}，按下切換">
          <rect x="${x + 1}" y="${y + 1}" width="${CELL - 2}" height="${CELL - 2}" rx="6"/>
          <text x="${x + CELL / 2}" y="${y + CELL / 2 + 6}" text-anchor="middle" class="val">${label}</text>
          <text x="${x + CELL - 6}" y="${y + 13}" text-anchor="end" class="mi">${m}</text>
        </g>`;
      }
    }
    // 圈組：只畫外框。跨滿整列/整欄 → 完整方框；被圖邊切成兩半（環繞）→ 在圖邊留開口
    cover.forEach((_, gi) => {
      const R = L.rows, C = L.cols;
      const S = (r: number, c: number) => inGroup[gi](layer, ((r % R) + R) % R, ((c % C) + C) % C);
      const fullCol = (c: number) => Array.from({ length: R }, (_, r) => S(r, c)).every(Boolean);
      const fullRow = (r: number) => Array.from({ length: C }, (_, c) => S(r, c)).every(Boolean);
      const up = (r: number, c: number) => S(r, c) && (r > 0 ? !S(r - 1, c) : !S(R - 1, c) || fullCol(c));
      const dn = (r: number, c: number) => S(r, c) && (r < R - 1 ? !S(r + 1, c) : !S(0, c) || fullCol(c));
      const lf = (r: number, c: number) => S(r, c) && (c > 0 ? !S(r, c - 1) : !S(r, C - 1) || fullRow(r));
      const rt = (r: number, c: number) => S(r, c) && (c < C - 1 ? !S(r, c + 1) : !S(r, 0) || fullRow(r));
      const inset = 4 + (gi % 3) * 3.5;
      const cls = `g g${gi % GROUP_COLORS}`;
      const line = (x1: number, y1: number, x2: number, y2: number) =>
        `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          if (!S(r, c)) continue;
          const x0 = LEFT + c * CELL, y0 = TOP + r * CELL, x1 = x0 + CELL, y1 = y0 + CELL;
          if (up(r, c)) {
            const a = c > 0 && up(r, c - 1) ? 0 : inset, b = c < C - 1 && up(r, c + 1) ? 0 : inset;
            s += line(x0 + a, y0 + inset, x1 - b, y0 + inset);
          }
          if (dn(r, c)) {
            const a = c > 0 && dn(r, c - 1) ? 0 : inset, b = c < C - 1 && dn(r, c + 1) ? 0 : inset;
            s += line(x0 + a, y1 - inset, x1 - b, y1 - inset);
          }
          if (lf(r, c)) {
            const a = r > 0 && lf(r - 1, c) ? 0 : inset, b = r < R - 1 && lf(r + 1, c) ? 0 : inset;
            s += line(x0 + inset, y0 + a, x0 + inset, y1 - b);
          }
          if (rt(r, c)) {
            const a = r > 0 && rt(r - 1, c) ? 0 : inset, b = r < R - 1 && rt(r + 1, c) ? 0 : inset;
            s += line(x1 - inset, y0 + a, x1 - inset, y1 - b);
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
