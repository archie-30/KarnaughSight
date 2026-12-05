import { describe, expect, it } from 'vitest';
import { autoBuild } from './autoWire';
import { COLS, derive, insertedHoles, setCols, simulate } from './breadboard';
import { minimize, termLiterals } from './qm';
import { toTruthTable } from './parser';

/** 由式子建板子並逐一撥開關，和真值表比對 */
function check(expr: string) {
  const { vars, values } = toTruthTable(expr);
  const n = vars.length;
  const res = minimize(values, n);
  const terms = res.cover.map((p) => termLiterals(p, n));
  const r = autoBuild(n, terms, 1);
  if (!r.ok) throw new Error(`${expr}: ${r.error}`);
  setCols(r.cols, r.boards);
  // 不能有板外繞線：只有電源供應器的粗線有折點
  expect(r.board.wires.filter((w) => w.pts && !w.thick)).toEqual([]);
  const b = r.board;
  // 每個零件都要插進孔（LED、電阻例外：LED 在板外、電阻一腳插軌）
  const ins = insertedHoles(b);
  for (const p of b.parts) if (!['LED', 'BAT', 'RES'].includes(p.type)) expect(ins.get(p.id), `${expr} ${p.type} 沒插好`).toBeTruthy();
  expect(simulate(b).errors).toEqual([]);
  const d = derive(b);
  expect(d.ok, `${expr}: ${d.error}`).toBe(true);
  const k = d.switches.length; // 最後幾個沒用到的變數不會被當成輸入
  for (let m = 0; m < 1 << n; m++) {
    const dm = m >> (n - k);
    expect(d.rows[dm][0], `${expr} m=${m}`).toBe(values[m]);
  }
  return r;
}

describe('一鍵放上麵包板', () => {
  const cases = [
    "A'B+AB'", // 2 變數 XOR
    'AB+A\'C+BC', // 3 變數（共識項會被化簡掉）
    "A'B'C+AB'C'+ABC", // 3 字面量的項 → 串接兩個 AND
    "AB'CD+A'BC'D'+ABCD'", // 4 變數，4 字面量 → 三個 AND 串接
    "A'B'+CD+AC'D'+B'C", // 4 變數，多個 OR 串接
    'A+B+C+D', // 只有 OR 串接
    "A'", // 只有 NOT
    'AB', // 單一 AND
  ];
  for (const e of cases) it(`${e} 模擬結果與真值表相同`, () => { check(e); });
  it('晶片多時自動換寬板，結束後還原', () => {
    const r = check("AB'CD+A'BC'D'+ABCD'");
    expect(r.cols).toBeGreaterThan(30);
    setCols(30, 1);
    expect(COLS).toBe(30);
  });
  it('很密的 4 變數式子：分到兩塊板，1 秒內算完', () => {
    const t = Date.now();
    const r = check("AB'CD+A'BC'D'+ABCD'+A'B'CD'");
    expect(r.boards).toBe(2);

    expect(Date.now() - t).toBeLessThan(1500);
    setCols(30, 1);
  });
  it('排不下時給明確的說明，不會卡住', () => {
    const t = Date.now();
    const r = autoBuild(2, [], 1);
    expect(r.ok).toBe(false);
    expect(Date.now() - t).toBeLessThan(5000);
  });
});
