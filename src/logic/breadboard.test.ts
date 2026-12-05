import { describe, expect, it } from 'vitest';
import { BX, derive, holePos, insertedHoles, neighborHole, pinPos, railHole, stripHole, type Board, type End, type Part } from './breadboard';

let id = 1;
const part = (type: Part['type'], x: number, y: number, extra: Partial<Part> = {}): Part => ({ id: id++, type, x, y, rot: 0, ...extra });
const wire = (a: End, b: End) => ({ id: id++, a, b, color: '#e5484d' });
const H = (h: string): End => ({ h });

function andBoard(): Board {
  id = 1;
  const at = (c: number, half: 0 | 1, r: number) => holePos(stripHole(half, c, r));
  const ic = part('7408', at(0, 0, 4).x, at(0, 0, 4).y);
  const bat = part('BAT', 500, 120);
  const a = part('SW', at(21, 0, 0).x, at(21, 0, 0).y, { label: 'A', v: 0 });
  const b2 = part('SW', at(24, 0, 0).x, at(24, 0, 0).y, { label: 'B', v: 0 });
  const led = part('LED', at(27, 1, 3).x, at(27, 1, 3).y, { label: 'F' });
  const res = part('RES', at(21, 1, 1).x, at(21, 1, 1).y);
  const ws = [
    wire({ p: bat.id, n: 0 }, H(railHole(0, 29))), wire({ p: bat.id, n: 1 }, H(railHole(1, 29))),
    wire(H(neighborHole(stripHole(0, 0, 4))), H(railHole(0, 2))), wire(H(neighborHole(stripHole(1, 6, 0))), H(railHole(1, 6))),
    // 開關：左接 GND、右接 VCC
    ...[21, 24].flatMap((c) => [wire(H(stripHole(0, c, 2)), H(railHole(1, c))), wire(H(stripHole(0, c + 2, 2)), H(railHole(0, c)))]),
    wire(H(stripHole(0, 22, 2)), H(neighborHole(stripHole(1, 0, 0)))), wire(H(stripHole(0, 25, 2)), H(neighborHole(stripHole(1, 1, 0)))),
    wire(H(neighborHole(stripHole(1, 2, 0))), H(stripHole(1, 21, 4))),
    wire(H(stripHole(1, 25, 1)), H(stripHole(1, 28, 3))), wire(H(stripHole(1, 27, 4)), H(railHole(1, 28))),
  ];
  return { parts: [ic, bat, a, b2, led, res], wires: ws };
}

describe('breadboard', () => {
  it('parts snap into holes', () => {
    const b = andBoard();
    const ins = insertedHoles(b);
    expect(ins.get(b.parts[0].id)?.length).toBe(14);
    expect(ins.get(b.parts[1].id)).toBeUndefined();
    expect(pinPos(b.parts[0], 0).x).toBeCloseTo(BX + 6 * 14 - 6 * 14 + 0);
  });
  it('7408 + switches + resistor + LED = AND', () => {
    const d = derive(andBoard());
    expect(d.error).toBeUndefined();
    expect(d.ok).toBe(true);
    expect(d.rows.map((r) => r[0])).toEqual([0, 0, 0, 1]);
    expect(d.burnt).toBe(false);
  });
  it('missing battery wire gives an error', () => {
    const b = andBoard();
    b.wires = b.wires.slice(1);
    expect(derive(b).ok).toBe(false);
  });
});
