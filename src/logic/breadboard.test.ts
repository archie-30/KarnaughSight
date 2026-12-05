import { describe, expect, it } from 'vitest';
import { derive, holePos, simulate, insertedHoles, railHole, stripHole, type Board, type End, type Part } from './breadboard';

let id = 1;
const part = (type: Part['type'], x: number, y: number, extra: Partial<Part> = {}): Part => ({ id: id++, type, x, y, rot: 0, ...extra });
const wire = (a: End, b: End) => ({ id: id++, a, b, color: '#e53935' });
const H = (h: string): End => ({ h });
const top = (c: number, r: string) => H(stripHole(0, c, 'jihgf'.indexOf(r)));
const bot = (c: number, r: string) => H(stripHole(1, c, 'edcba'.indexOf(r)));

/** DIP 開關 1、2 → 74HC08 → LED（經電阻到 −） */
function andBoard(): Board {
  id = 1;
  const at = (h: string) => holePos(h);
  const dip = part('DIP', at(railHole(1, 0)).x, at(railHole(1, 0)).y, { bits: 0 }); // 上排插＋軌、下排插 i 列
  const ic = part('7408', at(stripHole(0, 4, 4)).x, at(stripHole(0, 4, 4)).y);
  const psu = part('BAT', -100, 160);
  const led = part('LED', at(stripHole(1, 20, 4)).x, at(stripHole(1, 20, 4)).y, { label: 'F' }); // 陽極 a21、陰極 a22
  const res = part('RES', at(stripHole(1, 21, 1)).x, at(stripHole(1, 21, 1)).y); // d22 → d26
  const ws = [
    wire({ p: psu.id, n: 0 }, H(railHole(3, 0))), wire({ p: psu.id, n: 1 }, H(railHole(2, 0))),
    wire(H(railHole(3, 27)), H(railHole(1, 27))), // 下＋ → 上＋（電源軌各自獨立）
    wire(H(railHole(1, 4)), top(4, 'j')), wire(bot(10, 'a'), H(railHole(2, 10))),
    wire(top(0, 'h'), bot(4, 'c')), wire(top(1, 'h'), bot(5, 'b')),
    wire(bot(6, 'c'), bot(20, 'c')), wire(bot(25, 'c'), H(railHole(2, 25))),
  ];
  return { parts: [dip, ic, psu, led, res], wires: ws };
}

describe('breadboard', () => {
  it('parts snap into holes', () => {
    const b = andBoard();
    const ins = insertedHoles(b);
    expect(ins.get(b.parts[1].id)?.length).toBe(14);
    expect(ins.get(b.parts[0].id)?.filter(Boolean).length).toBe(8);
    expect(ins.get(b.parts[2].id)).toBeUndefined();
  });
  it('DIP + 74HC08 + resistor + LED = AND', () => {
    const d = derive(andBoard());
    expect(d.error).toBeUndefined();
    expect(d.switches.map((s) => s.label)).toEqual(['A', 'B']);
    expect(d.rows.map((r) => r[0])).toEqual([0, 0, 0, 1]);
    expect(d.burnt).toBe(false);
  });
  it('rails are separate and grouped 5 by 5', () => {
    const b = andBoard();
    b.wires = b.wires.filter((w) => !('h' in w.a && w.a.h === railHole(3, 27)));
    expect(derive(b).ok).toBe(false);
  });
  it('rotating 30 degrees lifts pins out; 12 turns come back', () => {
    const b = andBoard();
    const ic = b.parts[1];
    ic.rot = 30;
    expect(insertedHoles(b).get(ic.id)).toBeUndefined();
    ic.rot = 360;
    expect(insertedHoles(b).get(ic.id)?.length).toBe(14);
  });
  it('estimates supply current and warns about LED without resistor', () => {
    const b = andBoard();
    b.parts[0].bits = 0b11;
    expect(simulate(b).mA).toBeCloseTo(3000 / 220, 1);
    b.parts = b.parts.filter((p) => p.type !== 'RES');
    b.wires.push(wire(bot(21, 'a'), H(railHole(2, 24))));
    const s = simulate(b);
    expect(s.errors.some((e) => e.includes('沒有串聯電阻'))).toBe(true);
  });
  it('missing power wire gives an error', () => {
    const b = andBoard();
    b.wires = b.wires.slice(1);
    expect(derive(b).ok).toBe(false);
  });
});
