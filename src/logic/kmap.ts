// 卡諾圖版面：Gray code 排列，5 變數時分兩層（A=0 / A=1）
export interface KLayout {
  n: number;
  layers: number;
  rows: number;
  cols: number;
  rowVars: number[]; // 變數索引（0 = 最高位）
  colVars: number[];
  rowCodes: number[]; // 每列的 Gray code 值
  colCodes: number[];
}

const gray = (bits: number) => (bits === 1 ? [0, 1] : [0, 1, 3, 2]);

export function layoutFor(n: number): KLayout {
  const layers = n === 5 ? 2 : 1;
  const inner = n - (layers === 2 ? 1 : 0);
  const rb = Math.floor(inner / 2);
  const cb = inner - rb;
  const first = layers === 2 ? 1 : 0;
  const range = (a: number, len: number) => Array.from({ length: len }, (_, i) => a + i);
  return {
    n, layers,
    rows: 1 << rb, cols: 1 << cb,
    rowVars: range(first, rb), colVars: range(first + rb, cb),
    rowCodes: gray(rb), colCodes: gray(cb),
  };
}

export function cellMinterm(L: KLayout, layer: number, r: number, c: number): number {
  const cb = L.colVars.length;
  const rb = L.rowVars.length;
  return (layer << (rb + cb)) | (L.rowCodes[r] << cb) | L.colCodes[c];
}

export const bits = (v: number, len: number) => v.toString(2).padStart(len, '0');
