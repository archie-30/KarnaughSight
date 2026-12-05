import { describe, expect, it } from 'vitest';
import { minimize } from '../logic/qm';
import { renderKmap } from './kmapView';

const lines = (values: number[]) => {
  const n = Math.log2(values.length);
  const vars = ['A', 'B', 'C', 'D', 'E'].slice(0, n);
  const svg = renderKmap(vars, values, minimize(values, n).cover);
  const ls = [...svg.matchAll(/<line class="g g\d" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"\/>/g)];
  const vertical = ls.filter((m) => m[1] === m[3]).length;
  return { vertical, horizontal: ls.length - vertical };
};

describe('卡諾圖圈組外框', () => {
  it('跨滿整欄的 2x2 群組（F=B）是完整方框，不是兩條線', () => {
    // m(2,3,6,7)
    const { vertical, horizontal } = lines([0, 0, 1, 1, 0, 0, 1, 1]);
    expect(vertical).toBe(4);
    expect(horizontal).toBe(4);
  });
  it('跨滿整列的群組（F=A\'）四邊都有框線', () => {
    const { vertical, horizontal } = lines([1, 1, 1, 1, 0, 0, 0, 0]);
    expect(vertical).toBe(2);
    expect(horizontal).toBe(8);
  });
});
