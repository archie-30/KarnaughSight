// 麵包板電路：幾何（孔位、零件腳位）與模擬（74 系列 IC、開關、LED、電阻、電池、跳線）
export const P = 14; // 孔距（世界座標）
/** 麵包板欄數：平常 30 欄；一鍵放上板子時電路太大會自動換成更寬的板子（6 的倍數） */
export let COLS = 30;
export const BX = 34; // 第 0 欄的 x
export const GAP = 3 * P; // 中央溝槽：e 列到 f 列的距離
export const WORLD_W = 474;
/** 麵包板數量：平常 1 塊；電路太密時自動在下方加第 2 塊（板距 BOARD_DY） */
export let BOARDS = 1;
export const BOARD_DY = 300;
/** 全部麵包板的總高（世界座標） */
export let WORLD_H = 272;
const TOP_Y = [63, 77, 91, 105, 119]; // 上半 a–e
const BOT_Y = [161, 175, 189, 203, 217]; // 下半 f–j
const RAIL_Y = [21, 35, 245, 259]; // 上−、上＋、下−、下＋（與 Tinkercad 相同）

/** 孔位：`s{半邊 0/1}-{欄}-{列 0..4}` 或電源軌 `r{0..3}-{欄}`（0 上−、1 上＋、2 下−、3 下＋；偶數為−、奇數為＋） */
export type Hole = string;
/** half：0、1 是第 1 塊的上下半，2、3 是第 2 塊；rail：每塊 4 條，第 b 塊是 4b..4b+3 */
export const stripHole = (half: number, col: number, row: number): Hole => `s${half}-${col}-${row}`;
export const railHole = (rail: number, col: number): Hole => `r${rail}-${col}`;
const posCache = new Map<Hole, { x: number; y: number }>();
export function holePos(h: Hole): { x: number; y: number } {
  let q = posCache.get(h);
  if (!q) { q = holePos0(h); posCache.set(h, q); }
  return q;
}
function holePos0(h: Hole): { x: number; y: number } {
  const m = /^s(\d)-(\d+)-(\d)$/.exec(h);
  if (m) return { x: BX + +m[2] * P, y: (+m[1] % 2 === 0 ? TOP_Y : BOT_Y)[+m[3]] + (+m[1] >> 1) * BOARD_DY };
  const r = /^r(\d)-(\d+)$/.exec(h)!;
  return { x: BX + +r[2] * P, y: RAIL_Y[+r[1] % 4] + (+r[1] >> 2) * BOARD_DY };
}
/** 電源軌 5 孔一組、組間空一欄（第 1–5、7–11、13–17… 欄），最後一欄沒有 */
export const isRailCol = (c: number) => c >= 0 && c < COLS; // 照 Tinkercad：電源軌每一欄都有孔，一路連到底
export const ALL_HOLES: Hole[] = [];
let HX = new Float64Array(0), HY = new Float64Array(0);
function buildHoles() {
  ALL_HOLES.length = 0;
  posCache.clear();
  for (let c = 0; c < COLS; c++) {
    for (let h = 0; h < 2 * BOARDS; h++) for (let r = 0; r < 5; r++) ALL_HOLES.push(stripHole(h, c, r));
    if (isRailCol(c)) for (let k = 0; k < 4 * BOARDS; k++) ALL_HOLES.push(railHole(k, c));
  }
  HX = Float64Array.from(ALL_HOLES, (h) => holePos(h).x); HY = Float64Array.from(ALL_HOLES, (h) => holePos(h).y);
}
buildHoles();
/** 換板子寬度（欄數） */
export function setCols(n: number, boards = 1) {
  if (n === COLS && boards === BOARDS) return;
  COLS = n; BOARDS = boards;
  WORLD_H = 272 + (boards - 1) * BOARD_DY;
  buildHoles();
}
export function holeName(h: Hole): string {
  const m = /^s(\d)-(\d+)-(\d)$/.exec(h);
  if (m) return `${+m[1] >= 2 ? '第 2 塊 ' : ''}${(+m[1] % 2 === 0 ? 'jihgf' : 'edcba')[+m[3]]}${+m[2] + 1}`;
  const r = /^r(\d)-(\d+)$/.exec(h)!;
  return `${+r[1] >= 4 ? '第 2 塊 ' : ''}${+r[1] % 2 === 0 ? '－' : '＋'} 電源軌`;
}
/** 同一欄、同半邊的另一個孔（方便在 IC 腳旁接線） */
export function neighborHole(h: Hole): Hole {
  const m = /^s(\d)-(\d+)-(\d)$/.exec(h)!;
  const half = +m[1], col = +m[2], row = +m[3];
  return stripHole(half, col, half % 2 === 0 ? (row > 0 ? row - 1 : row + 1) : row < 4 ? row + 1 : row - 1);
}
export const netKey = (h: Hole): string => {
  const m = /^s(\d)-(\d+)-\d$/.exec(h);
  if (m) return `c${m[1]}-${m[2]}`;
  return `rail${/^r(\d)/.exec(h)![1]}`; // 上下電源軌各自獨立，要用線接起來
};

export type ICType = '7400' | '7402' | '7404' | '7408' | '7432' | '7486';
export type PartType = ICType | 'LED' | 'RES' | 'SW' | 'DIP' | 'BAT';
export const IC_INFO: Record<ICType, { desc: string }> = {
  '7400': { desc: '四組 NAND' }, '7402': { desc: '四組 NOR' }, '7404': { desc: '六組 NOT' },
  '7408': { desc: '四組 AND' }, '7432': { desc: '四組 OR' }, '7486': { desc: '四組 XOR' },
};
export const isIC = (t: PartType): t is ICType => t in IC_INFO;

export interface Part {
  id: number; type: PartType; x: number; y: number; rot: number; // 順時針角度，每次 30 度
  label?: string; v?: 0 | 1; color?: string; ohms?: number; bits?: number;
  flip?: boolean; // 左右鏡射（先鏡射、再旋轉）
}
export type End = { h: Hole } | { p: number; n: number };
export interface BWire { id: number; a: End; b: End; color: string; pts?: { x: number; y: number }[]; thick?: boolean }
export interface Board { parts: Part[]; wires: BWire[]; cols?: number; boards?: number }

export interface PinDef { name: string; dx: number; dy: number }
const IC_NAMES: Record<ICType, string[]> = {
  '7400': ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'],
  '7408': ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'],
  '7432': ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'],
  '7486': ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'],
  '7402': ['1Y', '1A', '1B', '2Y', '2A', '2B', 'GND', '3A', '3B', '3Y', '4A', '4B', '4Y', 'VCC'],
  '7404': ['1A', '1Y', '2A', '2Y', '3A', '3Y', 'GND', '4Y', '4A', '5Y', '5A', '6Y', '6A', 'VCC'],
};
/** 零件腳位（未旋轉、相對於零件原點） */
export function pinDefs(t: PartType): PinDef[] {
  if (isIC(t)) {
    const out: PinDef[] = [];
    for (let p = 1; p <= 14; p++) out.push({ name: `${p} · ${IC_NAMES[t][p - 1]}`, dx: p <= 7 ? (p - 1) * P : (14 - p) * P, dy: p <= 7 ? GAP : 0 });
    return out;
  }
  switch (t) {
    case 'LED': return [{ name: '陰極 (−，短腳)', dx: P, dy: 0 }, { name: '陽極 (+，長腳)', dx: 0, dy: 0 }];
    case 'DIP': return [0, 1, 2, 3].map((k) => ({ name: `開關 ${k + 1}（下）`, dx: k * P, dy: GAP })).concat([0, 1, 2, 3].map((k) => ({ name: `開關 ${k + 1}（上）`, dx: k * P, dy: 0 })));
    case 'RES': return [{ name: '接腳 1', dx: 0, dy: 0 }, { name: '接腳 2', dx: 4 * P, dy: 0 }];
    case 'SW': return [{ name: '左（撥到左時接 COM）', dx: 0, dy: 0 }, { name: 'COM（共同端）', dx: P, dy: 0 }, { name: '右（撥到右時接 COM）', dx: 2 * P, dy: 0 }];
    default: return [{ name: '＋ 5V', dx: 0, dy: 0 }, { name: '－ GND', dx: P, dy: 0 }];
  }
}
/** 鏡射的對稱軸：所有腳 x 的最小＋最大（x → W − x） */
export function flipW(t: PartType): number {
  const xs = pinDefs(t).map((d) => d.dx);
  return Math.min(...xs) + Math.max(...xs);
}
/** 零件座標系裡第 n 隻腳的位置（已套用鏡射，還沒旋轉） */
export function localPin(p: Part, n: number): { dx: number; dy: number } {
  const d = pinDefs(p.type)[n];
  return p.flip ? { dx: flipW(p.type) - d.dx, dy: d.dy } : { dx: d.dx, dy: d.dy };
}
export function pinPos(p: Part, n: number): { x: number; y: number } {
  const d = localPin(p, n);
  const a = (p.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { x: r(p.x + d.dx * c - d.dy * s), y: r(p.y + d.dx * s + d.dy * c) };
}
export function nearestHole(x: number, y: number, max: number, skip?: Set<Hole>): Hole | null {
  let best: Hole | null = null, bd = max * max;
  for (let i = 0; i < ALL_HOLES.length; i++) {
    const dx = HX[i] - x, dy = HY[i] - y, d = dx * dx + dy * dy;
    if (d < bd && !skip?.has(ALL_HOLES[i])) { bd = d; best = ALL_HOLES[i]; }
  }
  return best;
}
/** 可以只插一隻腳的零件（腳是軟的） */
const LOOSE = new Set<PartType>(['LED', 'RES', 'BAT']);
/** 零件各腳插在哪個孔；IC 與開關要全部對準才算插上，LED／電阻可只插一隻腳 */
export function insertion(p: Part, taken?: Set<Hole>): (Hole | null)[] | null {
  if (((p.rot % 90) + 90) % 90 !== 0) return null; // 斜放時腳離開孔，不算插上
  const hs: (Hole | null)[] = [];
  for (let n = 0; n < pinDefs(p.type).length; n++) {
    const q = pinPos(p, n);
    const h = nearestHole(q.x, q.y, 2.5, taken);
    if (!h || hs.includes(h)) { if (!LOOSE.has(p.type)) return null; hs.push(null); continue; }
    hs.push(h);
  }
  return hs.some((h) => h) ? hs : null;
}
export function insertedHoles(b: Board): Map<number, (Hole | null)[]> {
  const m = new Map<number, (Hole | null)[]>();
  const taken = new Set<Hole>();
  for (const p of b.parts) {
    const hs = insertion(p, taken);
    if (hs) { m.set(p.id, hs); hs.forEach((h) => h && taken.add(h)); }
  }
  return m;
}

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
export type LedState = 'off' | 'on' | 'burnt' | 'unknown';
export interface Sim {
  leds: Map<number, { v: Val; state: LedState }>;
  unpowered: number[];
  errors: string[];
  /** 估計電源輸出電流（mA）：每顆亮的 LED 以 (5V − 2V) ÷ 串聯電阻估算 */
  mA: number;
}

export function simulate(b: Board, override?: Map<string, 0 | 1>): Sim {
  const ins = insertedHoles(b);
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, c: string) => { const ra = find(a), rc = find(c); if (ra !== rc) parent.set(ra, rc); };
  const pinNode = (id: number, n: number): string => {
    const hs = ins.get(id);
    const h = hs?.[n];
    return h ? netKey(h) : `p${id}:${n}`;
  };
  const endNode = (e: End): string => ('h' in e ? netKey(e.h) : pinNode(e.p, e.n));
  for (const w of b.wires) union(endNode(w.a), endNode(w.b));
  // 沒插進孔的腳若互相碰在一起（例如 LED 腳接電阻腳）視為相連
  const free: { n: string; x: number; y: number }[] = [];
  for (const p of b.parts) for (let n = 0; n < pinDefs(p.type).length; n++) if (!ins.get(p.id)?.[n]) free.push({ n: `p${p.id}:${n}`, ...pinPos(p, n) });
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (Math.hypot(free[i].x - free[j].x, free[i].y - free[j].y) < 2) union(free[i].n, free[j].n);
  const resNets = new Set<string>();
  for (const p of b.parts) {
    if (p.type === 'RES') union(pinNode(p.id, 0), pinNode(p.id, 1));
    if (p.type === 'SW') union(pinNode(p.id, 1), pinNode(p.id, (override?.get(String(p.id)) ?? p.v ?? 0) ? 2 : 0));
    if (p.type === 'DIP') for (let k = 0; k < 4; k++) if (override?.get(`${p.id}:${k}`) ?? ((p.bits ?? 0) >> k) & 1) union(pinNode(p.id, k), pinNode(p.id, k + 4));
  }
  const resOhm = new Map<string, number>();
  for (const p of b.parts) if (p.type === 'RES') { resNets.add(find(pinNode(p.id, 0))); resOhm.set(find(pinNode(p.id, 0)), p.ohms ?? 220); }
  const base: [string, number][] = [];
  const errors: string[] = [];
  for (const p of b.parts) if (p.type === 'BAT') base.push([find(pinNode(p.id, 0)), 1], [find(pinNode(p.id, 1)), 0]);
  const val = new Map<string, Val>();
  let conflict = false;
  const setDrivers = (list: [string, number][]) => {
    const d = new Map<string, Set<number>>();
    for (const [n, v] of list) { if (!d.has(n)) d.set(n, new Set()); d.get(n)!.add(v); }
    val.clear();
    conflict = false;
    for (const [n, s] of d) { if (s.size > 1) conflict = true; val.set(n, s.size === 1 ? ([...s][0] as 0 | 1) : null); }
  };
  setDrivers(base);
  const baseVal = new Map(val);
  const ics = b.parts.filter((p): p is Part & { type: ICType } => isIC(p.type));
  const powered = ics.filter((ic) => baseVal.get(find(pinNode(ic.id, 13))) === 1 && baseVal.get(find(pinNode(ic.id, 6))) === 0);
  const unpowered = ics.filter((ic) => !powered.includes(ic)).map((ic) => ic.id);
  // DIP 開關內建下拉：沒有其他來源時讀為 0
  const pulls = [...new Set(b.parts.filter((p) => p.type === 'DIP').flatMap((p) => [0, 1, 2, 3].map((k) => find(pinNode(p.id, k)))))];
  for (let iter = 0; iter < 24; iter++) {
    const list = [...base];
    for (const ic of powered) {
      for (const g of GATES[ic.type]) {
        const iv = g.ins.map((p) => val.get(find(pinNode(ic.id, p - 1))) ?? null);
        if (iv.some((v) => v === null)) continue;
        list.push([find(pinNode(ic.id, g.out - 1)), fn(ic.type, iv[0]!, iv[1] ?? 0)]);
      }
    }
    for (const n of pulls) if (!list.some(([x]) => x === n)) list.push([n, 0]);
    const prev = JSON.stringify([...val]);
    setDrivers(list);
    if (JSON.stringify([...val]) === prev) break;
    if (iter === 23) errors.push('電路沒有穩定（可能有回授迴圈）');
  }
  if (conflict) errors.push('有兩個輸出（或電源與地）接在同一條線上且電位不同，短路了');
  const leds = new Map<number, { v: Val; state: LedState }>();
  let mA = 0;
  for (const p of b.parts) {
    if (p.type !== 'LED') continue;
    const kn = find(pinNode(p.id, 0)), an = find(pinNode(p.id, 1));
    const vk = val.get(kn) ?? null, va = val.get(an) ?? null;
    if (va === null || vk === null) { leds.set(p.id, { v: null, state: 'unknown' }); continue; }
    const lit = va === 1 && vk === 0;
    const hasRes = resNets.has(an) || resNets.has(kn);
    leds.set(p.id, { v: lit ? 1 : 0, state: lit ? (hasRes ? 'on' : 'burnt') : 'off' });
    if (lit && hasRes) mA += 3000 / (resOhm.get(an) ?? resOhm.get(kn) ?? 220);
    if (lit && !hasRes) errors.push(`LED ${p.label ?? ''} 沒有串聯電阻，實際會燒壞`);
  }
  return { leds, unpowered, errors, mA };
}

export interface InputRef { key: string; label: string }
/** 板上的輸入：撥動開關，以及有接線的 DIP 開關位置（依位置自動命名 A、B、C…） */
export function inputsOf(b: Board): InputRef[] {
  const out: InputRef[] = b.parts.filter((p) => p.type === 'SW').map((p) => ({ key: String(p.id), label: p.label ?? '?' }));
  const ins = insertedHoles(b);
  const wired = new Set<string>();
  for (const w of b.wires) for (const e of [w.a, w.b]) if ('h' in e) wired.add(netKey(e.h));
  const used = new Set(out.map((o) => o.label));
  const next = () => { const l = 'ABCDEFGH'.split('').find((c) => !used.has(c))!; used.add(l); return l; };
  // DIP 位置依序固定對應 A、B、C…（到最後一個有接線的位置為止；後面的 DIP 有接線時，前面的 DIP 四個位置都算）
  const dips = b.parts.filter((q) => q.type === 'DIP' && ins.get(q.id)).sort((x, y) => x.x - y.x);
  const lastWired = dips.map((p) => { const hs = ins.get(p.id)!; let m = -1; for (let k = 0; k < 4; k++) if (hs[k] && wired.has(netKey(hs[k]!))) m = k; return m; });
  const lastDip = lastWired.reduce((a, m, i) => (m >= 0 ? i : a), -1);
  dips.forEach((p, i) => {
    const cnt = i < lastDip ? 4 : i === lastDip ? lastWired[i] + 1 : 0;
    for (let k = 0; k < cnt; k++) out.push({ key: `${p.id}:${k}`, label: next() });
  });
  return out.sort((x, y) => x.label.localeCompare(y.label));
}
/** 逐一撥動所有開關，記錄 LED 輸出 */
export function derive(b: Board): { ok: boolean; error?: string; switches: InputRef[]; leds: Part[]; rows: Val[][]; burnt: boolean } {
  const switches = inputsOf(b);
  const leds = b.parts.filter((p) => p.type === 'LED').sort((a, c) => (a.label ?? '').localeCompare(c.label ?? ''));
  const fail = (error: string) => ({ ok: false, error, switches, leds, rows: [] as Val[][], burnt: false });
  if (!switches.length) return fail('請放一個 DIP 開關（或撥動開關）並接線當輸入');
  if (!leds.length) return fail('請放一個 LED 當輸出');
  const k = switches.length;
  const rows: Val[][] = [];
  let burnt = false;
  for (let m = 0; m < 1 << k; m++) {
    const ov = new Map<string, 0 | 1>(switches.map((s, i) => [s.key, ((m >> (k - 1 - i)) & 1) as 0 | 1]));
    const sim = simulate(b, ov);
    if (sim.errors.length) return fail(sim.errors[0]);
    rows.push(leds.map((l) => sim.leds.get(l.id)?.v ?? null));
    if (leds.some((l) => sim.leds.get(l.id)?.state === 'burnt')) burnt = true;
  }
  if (rows.some((r) => r.some((v) => v === null))) return fail('LED 的電位不明：請檢查電源有沒有接到電源軌、每顆 IC 的 VCC 與 GND、閘的輸入有沒有接好，以及 LED 兩腳');
  return { ok: true, switches, leds, rows, burnt };
}
