import { describe, expect, it } from 'vitest';
import { analyze, type Circuit } from './circuit';

const mk = (c: Partial<Circuit>): Circuit => ({ nodes: [], wires: [], ...c });

describe('circuit simulation', () => {
  it('AND of two inputs', () => {
    const c = mk({
      nodes: [
        { id: 1, type: 'IN', x: 0, y: 0, label: 'A' },
        { id: 2, type: 'IN', x: 0, y: 0, label: 'B' },
        { id: 3, type: 'AND', x: 0, y: 0 },
        { id: 4, type: 'OUT', x: 0, y: 0 },
      ],
      wires: [{ from: 1, to: 3, port: 0 }, { from: 2, to: 3, port: 1 }, { from: 3, to: 4, port: 0 }],
    });
    const r = analyze(c);
    expect(r.ok).toBe(true);
    expect(r.values).toEqual([0, 0, 0, 1]);
  });
  it('reports unconnected input', () => {
    const c = mk({ nodes: [{ id: 1, type: 'IN', x: 0, y: 0, label: 'A' }, { id: 2, type: 'OUT', x: 0, y: 0 }] });
    expect(analyze(c).ok).toBe(false);
  });
  it('detects loops', () => {
    const c = mk({
      nodes: [
        { id: 1, type: 'IN', x: 0, y: 0, label: 'A' },
        { id: 2, type: 'OR', x: 0, y: 0 },
        { id: 3, type: 'NOT', x: 0, y: 0 },
        { id: 4, type: 'OUT', x: 0, y: 0 },
      ],
      wires: [{ from: 1, to: 2, port: 0 }, { from: 3, to: 2, port: 1 }, { from: 2, to: 3, port: 0 }, { from: 2, to: 4, port: 0 }],
    });
    expect(analyze(c).error).toMatch(/迴圈/);
  });
});
