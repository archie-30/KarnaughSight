// 麵包板電路模型與模擬（74 系列 IC、開關、LED、跳線）
export type ICType = '7400' | '7402' | '7404' | '7408' | '7432' | '7486';

export const COLS = 30;
export const IC_INFO: Record<ICType, { name: string; desc: string }> = {
  '7400': { name: '7400', desc: '四組 NAND' },
  '7402': { name: '7402', desc: '四組 NOR' },
  '7404': { name: '7404', desc: '六組 NOT' },
  '7408': { name: '7408', desc: '四組 AND' },
  '7432': { name: '7432', desc: '四組 OR' },
  '7486': { name: '7486', desc: '四組 XOR' },
};

/** 孔位：strip `s{半邊 0/1}-{欄}-{列 0..4}`；電源軌 `r{0..3}-{欄}`（0 上 +、1 上 −、2 下 +、3 下 −） */
export type Hole = string;
export const stripHole = (half: 0 | 1, col: number, row: number): Hole => `s${half}-${col}-${row}`;
export const railHole = (rail: number, col: number): Hole => `r${rail}-${col}`;

export interface IC { id: number; type: ICType; col: number }
export interface Sw { id: number; label: string; hole: Hole; v: 0 | 1 }
export interface Led { id: number; label: string; hole: Hole }
export interface BWire { id: number; a: Hole; b: Hole }
export interface Board { ics: IC[]; sws: Sw[]; leds: Led[]; wires: BWire[] }

/** IC 腳位在哪個孔：1–7 在下排（f 列），8–14 在上排（e 列），缺口朝左 */
export function pinHole(ic: IC, pin: number): Hole {
  return pin <= 7 ? stripHole(1, ic.col + pin - 1, 0) : stripHole(0, ic.col + (14 - pin), 4);
}
/** 同一欄、不被 IC 占用的鄰孔（方便在 IC 腳旁接線） */
export function tapHole(h: Hole): Hole {
  const [, half, col, row] = /^s(\d)-(\d+)-(\d)$/.exec(h)!.map(Number) as unknown as number[];
  return stripHole(half as 0 | 1, col, half === 0 ? Math.max(0, row - 1) : Math.min(4, row + 1));
}
export const netKey = (h: Hole): string => {
  const m = /^s(\d)-(\d+)-\d$/.exec(h);
  if (m) return `c${m[1]}-${m[2]}`;
  const r = /^r(\d)-\d+$/.exec(h)!;
  return +r[1] % 2 === 0 ? 'VCC' : 'GND';
};

type Gate = { ins: number[]; out: number };
const QUAD: Gate[] = [{ ins: [1, 2], out: 3 }, { ins: [4, 5], out: 6 }, { ins: [10, 9], out: 8 }, { ins: [13, 12], out: 11 }];
const GATES: Record<ICType, Gate[]> = {
  '7400': QUAD, '7408': QUAD, '7432': QUAD, '7486': QUAD,
  '7402': [{ ins: [2, 3], out: 1 }, { ins: [5, 6], out: 4 }, { ins: [8, 9], out: 10 }, { ins: [11, 12], out: 13 }],
  '7404': [{ ins: [1], out: 2 }, { ins: [3], out: 4 }, { ins: [5], out: 6 }, { ins: [9], out: 8 }, { ins: [11], out: 10 }, { ins: [13], out: 12 }],
};
const fn = (t: ICType, a: number, b: number): number => {
  switch (t) {
    case '7400': return 1 - (a & b);
    case '7402': return 1 - (a | b);
    case '7404': return 1 - a;
    case '7408': return a & b;
    case '7432': return a | b;
    default: return a ^ b;
  }
};

export type Val = 0 | 1 | null;
export interface Sim {
  net: (h: Hole) => Val;
  leds: Map<number, Val>;
  /** 沒接上電源的 IC id */
  unpowered: number[];
  errors: string[];
}

export function simulate(b: Board, override?: Map<number, 0 | 1>): Sim {
  // 併查集：欄、軌、跳線
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    let p = parent.get(x)!;
    while (p !== parent.get(p)!) { parent.set(p, parent.get(parent.get(p)!)!); p = parent.get(p)!; }
    return p;
  };
  const union = (a: string, b2: string) => { const ra = find(a), rb = find(b2); if (ra !== rb) parent.set(ra, rb); };
  for (const w of b.wires) union(netKey(w.a), netKey(w.b));
  const nk = (h: Hole) => find(netKey(h));
  const errors: string[] = [];
  const vcc = nk(railHole(0, 0)), gnd = nk(railHole(1, 0));
  if (vcc === gnd) errors.push('電源（+）與地（−）被跳線短路了');

  const unpowered: number[] = [];
  const val = new Map<string, Val>();
  let conflict = false;
  const drive = new Map<string, Set<number>>();
  const setDrivers = (list: [string, number][]) => {
    drive.clear();
    for (const [n, v] of list) { if (!drive.has(n)) drive.set(n, new Set()); drive.get(n)!.add(v); }
    val.clear();
    conflict = false;
    for (const [n, s] of drive) { if (s.size > 1) conflict = true; val.set(n, s.size === 1 ? ([...s][0] as 0 | 1) : null); }
  };
  const base: [string, number][] = [[vcc, 1], [gnd, 0]];
  for (const s of b.sws) base.push([nk(s.hole), override?.get(s.id) ?? s.v]);
  const powered = b.ics.filter((ic) => nk(pinHole(ic, 14)) === vcc && nk(pinHole(ic, 7)) === gnd);
  for (const ic of b.ics) if (!powered.includes(ic)) unpowered.push(ic.id);

  setDrivers(base);
  for (let iter = 0; iter < 24; iter++) {
    const list = [...base];
    for (const ic of powered) {
      for (const g of GATES[ic.type]) {
        const ins = g.ins.map((p) => val.get(nk(pinHole(ic, p))) ?? null);
        if (ins.some((v) => v === null)) continue;
        list.push([nk(pinHole(ic, g.out)), fn(ic.type, ins[0]!, ins[1] ?? 0)]);
      }
    }
    const prev = JSON.stringify([...val]);
    setDrivers(list);
    if (JSON.stringify([...val]) === prev) break;
    if (iter === 23) errors.push('電路沒有穩定（可能有回授迴圈）');
  }
  if (conflict) errors.push('有兩個輸出接在同一條線上且電位不同（短路）');
  const leds = new Map<number, Val>();
  for (const l of b.leds) leds.set(l.id, val.get(nk(l.hole)) ?? null);
  return { net: (h) => val.get(nk(h)) ?? null, leds, unpowered, errors };
}

/** 逐一撥動所有開關，記錄 LED 輸出；只有輸出都確定時才成功 */
export function derive(b: Board): { ok: boolean; error?: string; switches: Sw[]; leds: Led[]; rows: Val[][] } {
  const switches = [...b.sws].sort((a, c) => a.label.localeCompare(c.label));
  const leds = [...b.leds].sort((a, c) => a.label.localeCompare(c.label));
  const fail = (error: string) => ({ ok: false, error, switches, leds, rows: [] as Val[][] });
  if (!switches.length) return fail('請放至少一個輸入開關');
  if (!leds.length) return fail('請放一個 LED 當輸出');
  const k = switches.length;
  const rows: Val[][] = [];
  for (let m = 0; m < 1 << k; m++) {
    const ov = new Map<number, 0 | 1>(switches.map((s, i) => [s.id, ((m >> (k - 1 - i)) & 1) as 0 | 1]));
    const sim = simulate(b, ov);
    if (sim.errors.length) return fail(sim.errors[0]);
    rows.push(leds.map((l) => sim.leds.get(l.id) ?? null));
  }
  if (rows.some((r) => r.some((v) => v === null))) return fail('LED 的電位不明：請檢查電源（每顆 IC 的 14 腳接 +、7 腳接 −）、閘的輸入有沒有接好，以及 LED 有沒有接在閘的輸出上');
  return { ok: true, switches, leds, rows };
}
