import { describe, expect, it } from 'vitest';
import { derive, holePos, insertedHoles, railHole, stripHole, type Board, type End, type Part } from './breadboard';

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
  const dip = part('DIP', at(stripHole(0, 0, 4)).x, at(stripHole(0, 0, 4)).y, { bits: 0 });
  const ic = part('7408', at(stripHole(0, 5, 4)).x, at(stripHole(0, 5, 4)).y);
  const psu = part('BAT', -100, 160);
  const led = part('LED', at(stripHole(1, 20, 4)).x, at(stripHole(1, 20, 4)).y, { label: 'F' }); // 陽極 a21、陰極 a22
  const res = part('RES', at(stripHole(1, 21, 1)).x, at(stripHole(1, 21, 1)).y); // d22 → d26
  const ws = [
    wire({ p: psu.id, n: 0 }, H(railHole(3, 0))), wire({ p: psu.id, n: 1 }, H(railHole(2, 0))),
    wire(H(railHole(1, 0)), top(0, 'j')), wire(H(railHole(1, 1)), top(1, 'j')),
    wire(H(railHole(1, 5)), top(5, 'j')), wire(bot(11, 'a'), H(railHole(2, 11))),
    wire(bot(0, 'c'), bot(5, 'c')), wire(bot(1, 'b'), bot(6, 'b')),
    wire(bot(7, 'c'), bot(20, 'c')), wire(bot(25, 'c'), H(railHole(2, 25))),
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
  it('missing power wire gives an error', () => {
    const b = andBoard();
    b.wires = b.wires.slice(1);
    expect(derive(b).ok).toBe(false);
  });
});
