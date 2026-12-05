import { describe, expect, it } from 'vitest';
import { derive, pinHole, railHole, tapHole, type Board, type IC } from './breadboard';

const ic = (id: number, type: IC['type'], col: number): IC => ({ id, type, col });
const w = (id: number, a: string, b: string) => ({ id, a, b });

function andBoard(): Board {
  const g = ic(1, '7408', 2);
  return {
    ics: [g],
    sws: [{ id: 2, label: 'A', hole: 's0-20-0', v: 0 }, { id: 3, label: 'B', hole: 's0-21-0', v: 0 }],
    leds: [{ id: 4, label: 'F', hole: 's1-25-4' }],
    wires: [
      w(10, tapHole(pinHole(g, 14)), railHole(0, 1)), w(11, tapHole(pinHole(g, 7)), railHole(1, 1)),
      w(12, 's0-20-1', tapHole(pinHole(g, 1))), w(13, 's0-21-1', tapHole(pinHole(g, 2))),
      w(14, tapHole(pinHole(g, 3)), 's1-25-0'),
    ],
  };
}

describe('breadboard', () => {
  it('7408 wired as AND', () => {
    const d = derive(andBoard());
    expect(d.ok).toBe(true);
    expect(d.rows.map((r) => r[0])).toEqual([0, 0, 0, 1]);
  });
  it('unpowered IC gives an error', () => {
    const b = andBoard();
    b.wires = b.wires.filter((x) => x.id !== 10);
    expect(derive(b).ok).toBe(false);
  });
  it('NOT then AND (A AND NOT B)', () => {
    const b = andBoard();
    const n = ic(5, '7404', 10);
    b.ics.push(n);
    b.wires = b.wires.filter((x) => x.id !== 13);
    b.wires.push(
      w(20, tapHole(pinHole(n, 14)), railHole(0, 12)), w(21, tapHole(pinHole(n, 7)), railHole(1, 12)),
      w(22, 's0-21-1', tapHole(pinHole(n, 1))), w(23, tapHole(pinHole(n, 2)), tapHole(pinHole(b.ics[0], 2))),
    );
    expect(derive(b).rows.map((r) => r[0])).toEqual([0, 0, 1, 0]);
  });
});
