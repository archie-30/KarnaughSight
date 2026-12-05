// 接線工作區的電路模型與模擬
export type GateType = 'IN' | 'OUT' | 'NOT' | 'AND' | 'OR' | 'NAND' | 'NOR' | 'XOR' | 'XNOR';

export interface CNode { id: number; type: GateType; x: number; y: number; label?: string }
/** 一條線：從 from 節點的輸出，接到 to 節點的第 port 個輸入 */
export interface CWire { from: number; to: number; port: number }
export interface Circuit { nodes: CNode[]; wires: CWire[] }

export const inputCount = (t: GateType): number => (t === 'IN' ? 0 : t === 'NOT' || t === 'OUT' ? 1 : 2);

const calc = (t: GateType, a: number, b: number): number => {
  switch (t) {
    case 'NOT': return 1 - a;
    case 'AND': return a & b;
    case 'OR': return a | b;
    case 'NAND': return 1 - (a & b);
    case 'NOR': return 1 - (a | b);
    case 'XOR': return a ^ b;
    case 'XNOR': return 1 - (a ^ b);
    default: return a;
  }
};

export interface SimResult {
  ok: boolean;
  /** 無法模擬的原因 */
  error?: string;
  inputs: CNode[];
  values?: number[];
  /** 每個節點在某組輸入下的輸出（供畫面顯示用） */
  eval: (inVals: number[]) => Map<number, number>;
}

/** 輸入節點依 label 排序；輸出只允許一個 */
export function analyze(c: Circuit): SimResult {
  const inputs = c.nodes.filter((n) => n.type === 'IN').sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
  const outs = c.nodes.filter((n) => n.type === 'OUT');
  const byId = new Map(c.nodes.map((n) => [n.id, n]));
  const src = (id: number, port: number) => c.wires.find((w) => w.to === id && w.port === port)?.from;
  const fail = (error: string): SimResult => ({ ok: false, error, inputs, eval: () => new Map() });
  if (!outs.length) return fail('請放一個輸出 F');
  if (outs.length > 1) return fail('目前只支援一個輸出 F');
  if (!inputs.length) return fail('請至少放一個輸入');
  if (inputs.length > 5) return fail('輸入最多 5 個');
  // 每個閘的每個輸入腳都要接線
  for (const n of c.nodes) {
    for (let p = 0; p < inputCount(n.type); p++) {
      if (src(n.id, p) === undefined) return fail(n.type === 'OUT' ? '輸出 F 還沒接線' : `${nodeName(n)} 的第 ${p + 1} 個輸入還沒接線`);
    }
  }
  // 以 DFS 檢查迴圈（組合電路不能有回授）
  const state = new Map<number, 1 | 2>();
  const dfs = (id: number): boolean => {
    if (state.get(id) === 2) return false;
    if (state.get(id) === 1) return true;
    state.set(id, 1);
    const n = byId.get(id)!;
    for (let p = 0; p < inputCount(n.type); p++) if (dfs(src(id, p)!)) return true;
    state.set(id, 2);
    return false;
  };
  if (dfs(outs[0].id)) return fail('電路中有迴圈（回授），組合電路不能繞回自己');
  const evalFn = (inVals: number[]) => {
    const memo = new Map<number, number>();
    const go = (id: number): number => {
      const hit = memo.get(id);
      if (hit !== undefined) return hit;
      const n = byId.get(id)!;
      let v: number;
      if (n.type === 'IN') v = inVals[inputs.indexOf(n)] ?? 0;
      else v = calc(n.type, go(src(id, 0)!), inputCount(n.type) > 1 ? go(src(id, 1)!) : 0);
      memo.set(id, v);
      return v;
    };
    c.nodes.forEach((n) => { if (inputCount(n.type) === 0 || src(n.id, 0) !== undefined) go(n.id); });
    return memo;
  };
  const k = inputs.length;
  const values: number[] = [];
  for (let m = 0; m < 1 << k; m++) {
    const inVals = inputs.map((_, i) => (m >> (k - 1 - i)) & 1);
    values.push(evalFn(inVals).get(outs[0].id)!);
  }
  return { ok: true, inputs, values, eval: evalFn };
}

export const nodeName = (n: CNode) => (n.type === 'IN' ? `輸入 ${n.label}` : n.type === 'OUT' ? '輸出 F' : n.type);
