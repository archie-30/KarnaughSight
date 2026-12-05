import { describe, expect, it } from 'vitest';
import { countLiterals, parse, toTruthTable } from './parser';
import { minimize, coverToString } from './qm';
import { layoutFor, cellMinterm } from './kmap';

const simplify = (src: string) => {
  const { vars, values } = toTruthTable(src);
  const m = minimize(values, vars.length);
  return { vars, values, m, text: coverToString(m.cover, vars, values) };
};

describe('parser', () => {
  it('支援多種寫法', () => {
    expect(toTruthTable("A'B+AB'").values).toEqual(toTruthTable('A^B').values);
    expect(toTruthTable('!(A&B)').values).toEqual([1, 1, 1, 0]);
    expect(toTruthTable('A(B+C)').values).toEqual(toTruthTable('AB+AC').values);
  });
  it('錯誤輸入會丟出錯誤', () => {
    expect(() => toTruthTable('A+')).toThrow();
    expect(() => toTruthTable('(A')).toThrow();
    expect(() => toTruthTable('A$B')).toThrow();
    expect(() => toTruthTable('ABCDEF')).toThrow();
  });
  it('單一變數補成兩個', () => {
    expect(toTruthTable('A').vars).toEqual(['A', 'B']);
    expect(toTruthTable('B').vars).toEqual(['A', 'B']);
  });
});

describe('Quine–McCluskey', () => {
  it('吸收律', () => expect(simplify('A+AB').text).toBe('A'));
  it('共識項', () => expect(simplify("AB + A'C + BC").text).toBe("A'C+AB"));
  it('XOR 不可化簡', () => expect(simplify('A^B').text).toBe("A'B+AB'"));
  it('常數', () => {
    expect(simplify('A+A\'').text).toBe('1');
    expect(simplify("AA'").text).toBe('0');
  });
  it('化簡結果與原式等價（隨機真值表）', () => {
    for (let t = 0; t < 40; t++) {
      const n = 2 + (t % 4);
      const values = Array.from({ length: 1 << n }, () => (Math.random() < 0.5 ? 1 : 0));
      const { cover } = minimize(values, n);
      values.forEach((v, m) => {
        const got = cover.some((p) => ((m & ~p.mask) === p.value) ? true : false) ? 1 : 0;
        expect(got).toBe(v);
      });
    }
  });
  it('任意項可被利用', () => {
    // m(1,3) + d(5,7) → 變數 C（n=3：minterm 1,3 + dc 5,7 → 最低位）
    const values = [0, 1, 0, 1, 0, 2, 0, 2];
    expect(coverToString(minimize(values, 3).cover, ['A', 'B', 'C'], values)).toBe('C');
  });
});

describe('kmap layout', () => {
  it('每個 minterm 恰出現一次', () => {
    for (let n = 2; n <= 5; n++) {
      const L = layoutFor(n);
      const seen = new Set<number>();
      for (let l = 0; l < L.layers; l++)
        for (let r = 0; r < L.rows; r++)
          for (let c = 0; c < L.cols; c++) seen.add(cellMinterm(L, l, r, c));
      expect(seen.size).toBe(1 << n);
    }
  });
});

import { explain } from './qm';
describe('化簡過程', () => {
  it('AB+A\'C+BC：BC 是質含項但不是必要，也不被選用', () => {
    const { vars, values } = toTruthTable("AB+A'C+BC");
    const t = explain(values, vars.length);
    expect(t.on).toEqual([1, 3, 6, 7]);
    expect(t.primes.length).toBe(3);
    expect(t.primes.filter((p) => p.essential).length).toBe(2);
    expect(t.primes.filter((p) => p.chosen).length).toBe(2);
    expect(t.rounds[0].length).toBe(4);
  });
  it('任意項只參與合併，不出現在質含項表的欄', () => {
    const values = [0, 1, 0, 1, 0, 2, 0, 2];
    const t = explain(values, 3);
    expect(t.columns).toEqual([1, 3]);
    expect(t.dc).toEqual([5, 7]);
  });
});

describe('合併來源', () => {
  it('第 1 輪之後的每一項都記錄了由哪兩項合併', () => {
    const { vars, values } = toTruthTable("AB+A'C+BC");
    const t = explain(values, vars.length);
    for (const it of t.rounds[1]) expect(it.pair).toBeTruthy();
    expect(t.rounds[0].every((it) => !it.pair)).toBe(true);
  });
});

describe('countLiterals', () => {
  it('counts variable occurrences', () => {
    expect(countLiterals(parse("AB+A'C+BC"))).toBe(6);
    expect(countLiterals(parse('A(B+C)'))).toBe(3);
    expect(countLiterals(parse('1'))).toBe(0);
  });
});
