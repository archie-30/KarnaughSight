// 一鍵放上麵包板：把化簡後的 SOP 轉成 74HC 晶片＋DIP 開關＋LED，自動擺位並接線。
// 接線規則（照使用者的風格）：跳線貼板、只走水平／垂直，一排一條；
// 每半邊的水平線用「軌道指派」放在 5 列裡互不重疊，所以不會有線壓到別的線的端點，也不會交叉。
// 垂直線只出現在：電源軌→IC 電源腳、IC 接地腳→電源軌、跨中央溝槽的橋接、LED 引線、上下電源軌連接。
import { BX, P, railHole, stripHole, type Board, type BWire, type End, type Hole, type ICType, type Part, type PartType } from './breadboard';

export interface Lit { idx: number; neg: boolean }
export type AutoResult =
  | { ok: true; board: Board; cols: number; chips: ICType[]; partOrder: number[]; wireOrder: number[] }
  | { ok: false; error: string };

/** 跳線顏色（與工作區相同）：黑、紅留給電源 */
export const BLACK = '#3C4043', RED = '#E72324';
const SIGNAL = ['#FD8002', '#FAE005', '#45B44D', '#75CDDB', '#009CE5', '#7E3C96', '#D72A86', '#A77C51', '#979FA2'];

type Kind = 'NOT' | 'AND' | 'OR';
interface Gate { kind: Kind; ins: string[]; out: string }
const CHIP: Record<Kind, ICType> = { NOT: '7404', AND: '7408', OR: '7432' };
/** 每顆晶片的閘（腳位 1 起算）。順序＝優先使用順序：上排的閘先用（輸入與 LED 都在上半邊，少跨溝槽） */
const SLOTS: Record<Kind, { ins: number[]; out: number }[]> = {
  NOT: [{ ins: [9], out: 8 }, { ins: [11], out: 10 }, { ins: [13], out: 12 }, { ins: [1], out: 2 }, { ins: [3], out: 4 }, { ins: [5], out: 6 }],
  AND: [{ ins: [10, 9], out: 8 }, { ins: [13, 12], out: 11 }, { ins: [1, 2], out: 3 }, { ins: [4, 5], out: 6 }],
  OR: [{ ins: [10, 9], out: 8 }, { ins: [13, 12], out: 11 }, { ins: [1, 2], out: 3 }, { ins: [4, 5], out: 6 }],
};
/** IC 腳位 → (半邊, 欄)：1–7 腳在下半 e 列、8–14 腳在上半 f 列；原點在第 14 腳 */
const pinAt = (c0: number, pin: number): [0 | 1, number] => (pin <= 7 ? [1, c0 + pin - 1] : [0, c0 + 14 - pin]);

/** 由乘積項（每項是字面量列表）建出閘：多輸入的 AND／OR 用兩輸入閘串接 */
export function buildGates(n: number, terms: Lit[][]): { gates: Gate[]; out: string; nots: number[] } {
  const gates: Gate[] = [];
  const nots = [...new Set(terms.flat().filter((l) => l.neg).map((l) => l.idx))].sort((a, b) => a - b);
  for (const i of nots) gates.push({ kind: 'NOT', ins: [`in${i}`], out: `n${i}` });
  let k = 0;
  const chain = (kind: Kind, nets: string[]) => {
    let acc = nets[0];
    for (let j = 1; j < nets.length; j++) { const o = `${kind === 'AND' ? 't' : 'o'}${k++}`; gates.push({ kind, ins: [acc, nets[j]], out: o }); acc = o; }
    return acc;
  };
  const termNets = terms.map((t) => chain('AND', t.map((l) => (l.neg ? `n${l.idx}` : `in${l.idx}`))));
  void n;
  return { gates, out: chain('OR', termNets), nots };
}

const isRail = (c: number, cols: number) => c < cols - 1 && c % 6 !== 5;

interface Opts { dipTop: boolean; topFirst: Record<Kind, boolean>; gap: number; tries: number }

/**
 * 產生整塊板子。startId：零件與跳線編號從這裡開始。
 * 會試幾種配置（DIP 放上半或下半、各種閘先用上排或下排），挑第一個排得下的。
 */
export function autoBuild(n: number, terms: Lit[][], startId: number): AutoResult {
  if (!terms.length) return { ok: false, error: 'F 恆為 0，不需要接電路' };
  if (terms.some((t) => t.length === 0)) return { ok: false, error: 'F 恆為 1，不需要接電路' };
  if (n > 8) return { ok: false, error: '變數太多' };
  let err = '';
  const t0 = Date.now();
  // 試多種配置，留下最整齊的（板外繞線最少、跳線最少、線最短）
  let best: AutoResult | null = null, bestScore = Infinity, found = 0;
  const score = (r: AutoResult) => (r.ok ? r.board.wires.reduce((s2, w) => s2 + 1 + (w.pts ? 6 : 0), 0) + r.cols * 0.4 : Infinity);
  const layouts: [number, number][] = [[1, 0], [2, 0], [1, 7], [2, 7], [3, 0], [3, 7]];
  for (const gap of [1, 2, 3, 4]) for (let m = 1; m < 7; m++) layouts.push([gap, m]);
  for (const [gap, mask] of layouts) {
    if (Date.now() - t0 > (found ? 800 : 4000) || found >= 3) break;
    const r = attempt(n, terms, startId, { dipTop: true, gap, tries: 60, topFirst: { NOT: !(mask & 1), AND: !(mask & 2), OR: !(mask & 4) } });
    if (r.ok) { found++; const sc = score(r); if (sc < bestScore) { best = r; bestScore = sc; } } else err = r.error;
  }
  if (best) return best;
  return { ok: false, error: err };
}

export function attempt(n: number, terms: Lit[][], startId: number, o: Opts): AutoResult {
  const { gates, out } = buildGates(n, terms);
  const slots = (k: Kind) => { const s = SLOTS[k]; const top = s.filter((x) => x.out >= 8), bot = s.filter((x) => x.out < 8); return o.topFirst[k] ? [...top, ...bot] : [...bot, ...top]; };

  // ---- 晶片與閘的分配 ----
  type Chip = { type: ICType; kind: Kind; gates: Gate[]; slots: { ins: number[]; out: number }[]; c0: number };
  const chips: Chip[] = [];
  for (const kind of ['NOT', 'AND', 'OR'] as Kind[]) {
    const gs = gates.filter((g) => g.kind === kind);
    const sl = slots(kind);
    for (let i = 0; i < gs.length; i += sl.length) chips.push({ type: CHIP[kind], kind, gates: gs.slice(i, i + sl.length), slots: sl, c0: 0 });
  }
  if (chips.length > 6) return { ok: false, error: `需要 ${chips.length} 顆晶片，板子放不下（最多 6 顆）` };
  const inHalf: 0 | 1 = o.dipTop ? 0 : 1;

  // ---- 欄位配置：每顆晶片（和 LED）前面留 G 欄空欄，當作跨溝槽的橋 ----
  // DIP 在上半：上排腳插上方＋軌、下排腳插 i 列；在下半：上排腳插 a 列、下排腳插下方＋軌（從第 2 欄起，第 1 欄留給電源線）
  const dipCount = Math.ceil(n / 4);
  const d0 = o.dipTop ? 0 : 1;
  const dips = Array.from({ length: dipCount }, (_, i) => d0 + i * 6);
  const isRailOK = (c: number) => c % 6 !== 5; // 欄數最後會再加大，所以這裡只看 5 孔分組
  let col = dips[dipCount - 1] + 4;
  const pools: number[][] = []; // pools[i]：第 i 顆晶片前的空欄；最後一組在 LED 前
  for (const ch of chips) {
    const pool: number[] = [];
    for (let g = 0; g < o.gap; g++) pool.push(col++);
    while (!(isRailOK(col) && isRailOK(col + 6))) pool.push(col++);
    pools.push(pool);
    ch.c0 = col;
    col += 7;
  }
  const ledPool: number[] = [];
  for (let g = 0; g < Math.max(1, o.gap); g++) ledPool.push(col++);
  let cl = col;
  while (!isRailOK(cl + 1)) ledPool.push(cl++);
  pools.push(ledPool);
  const last = cl + 1;
  let cols = 30;
  while (cols - 3 <= last) cols += 6;
  const Rp = cols - 3, Rm = cols - 2; // 上下電源軌的連接線（＋、−）
  if (!isRail(Rp, cols) || !isRail(Rm, cols) || !isRail(cl + 1, cols)) return { ok: false, error: '板子配置失敗' };

  // ---- 每個網路的腳：(半邊, 欄, 屬於第幾組＝哪顆晶片／LED) ----
  // 每隻腳：(半邊, 欄, 跨溝槽時用哪一組空欄)。閘的輸入用「該晶片前」的空欄，輸出用「該晶片後」的空欄
  type Pin = { h: 0 | 1; c: number; pool: number };
  const pins = new Map<string, Pin[]>();
  const addPin = (net: string, p: Pin) => { if (!pins.has(net)) pins.set(net, []); pins.get(net)!.push(p); };
  // 輸入可以直接在自己的 DIP 欄跨溝槽（f 列 → e 列，DIP 本體不蓋這兩列），就像範例那樣
  for (let i = 0; i < n; i++) { const c = dips[Math.floor(i / 4)] + (i % 4); pools.push([c]); addPin(`in${i}`, { h: inHalf, c, pool: pools.length - 1 }); }
  addPin(out, { h: 0, c: cl, pool: chips.length });
  chips.forEach((ch, ci) => ch.gates.forEach((g, s) => {
    const sl = ch.slots[s];
    g.ins.forEach((net, j) => { const [h, c] = pinAt(ch.c0, sl.ins[j]); addPin(net, { h, c, pool: ci }); });
    const [h, c] = pinAt(ch.c0, sl.out); addPin(g.out, { h, c, pool: ci + 1 });
  }));
  const netList = [...pins.keys()];

  // ---- 迷宮式佈線 ----
  // 板子上每個「半邊的一欄」(5 個孔) 是一個電氣節點。跳線只能：同一列水平連兩欄，或在空欄的 f↔e 列跨中央溝槽。
  // 每個孔只能插一條線；水平線蓋過的孔也不能再插。沒被用到的空欄可以當「轉接點」讓線換列（狗腿）。
  const NC = Rp;
  const FREE = '', BLK = '#';
  type Grid = string[][][]; // [半邊][列][欄]
  const occ0: Grid = [0, 1].map(() => Array.from({ length: 5 }, () => Array.from({ length: cols }, (_, c) => (c >= NC ? BLK : FREE))));
  const own0: string[][] = [0, 1].map(() => Array.from({ length: cols }, (_, c) => (c >= NC ? BLK : FREE)));
  for (const ch of chips) for (let c = ch.c0; c < ch.c0 + 7; c++) { occ0[0][4][c] = BLK; occ0[1][0][c] = BLK; own0[0][c] = '-'; own0[1][c] = '-'; }
  for (const ch of chips) { occ0[0][0][ch.c0] = BLK; occ0[1][4][ch.c0 + 6] = BLK; }
  for (const d of dips) for (let c = d; c < d + 4; c++) {
    if (o.dipTop) { occ0[0][0][c] = BLK; occ0[0][1][c] = BLK; own0[0][c] = '-'; } else { occ0[1][4][c] = BLK; own0[1][c] = '-'; }
  }
  occ0[0][0][cl] = BLK;
  for (const [net, ps] of pins) for (const p of ps) own0[p.h][p.c] = net;
  const brRow = (h: number) => (h === 0 ? 4 : 0);
  const PREF = [[1.5, 1, 0.5, 0, 2], [2, 0, 0.5, 1, 1.5]]; // 列的偏好（越小越好）：靠近 IC 的列優先，f/e 列最後

  // k：走板外的「匯流排」第 k 道（上方或下方），只在板上排不下時才用
  type HW = { net: string; h: 0 | 1; r: number; a: number; b: number; k?: number } | { net: string; c: number; v: true };



  // 協商式佈線（PathFinder）：每輪把所有網路重繞；共用同一個孔／同一個空欄的代價逐輪加重，直到沒有衝突
  const NH = 2 * 5 * cols, NS = 2 * cols, NL = 6;
  const li = (h: number, k: number, c: number) => NH + NS + (h * NL + k) * cols + c;
  // 板外走線的直線段會壓過電源軌的孔：被電源線、DIP 腳、電阻用到的欄不能走
  const riserBad = [new Set<number>([...chips.map((ch) => ch.c0), cl, cl + 1, cl - 1, ...(o.dipTop ? dips.flatMap((d) => [d, d + 1, d + 2, d + 3]) : [])]), new Set<number>([0, ...chips.map((ch) => ch.c0 + 6), ...(o.dipTop ? [] : dips.flatMap((d) => [d, d + 1, d + 2, d + 3]))])];
  const laneMax = [cl - 2, NC - 1];
  const ci = (h: number, r: number, c: number) => (h * 5 + r) * cols + c;
  const si = (h: number, c: number) => h * cols + c;
  const hist = new Float64Array(NH + NS + 2 * NL * cols);
  const use = new Int32Array(NH + NS + 2 * NL * cols); // 被幾個網路用到
  const paths = new Map<string, HW[]>();
  const resOf = (w: HW): number[] => {
    if ('v' in w) return [ci(0, 4, w.c), ci(1, 0, w.c), NH + si(0, w.c), NH + si(1, w.c)];
    const ends = [NH + si(w.h, w.a), NH + si(w.h, w.b)];
    if (w.k === undefined) return [...Array.from({ length: w.b - w.a + 1 }, (_, i) => ci(w.h, w.r, w.a + i)), ...ends];
    const xs = [ci(w.h, w.r, w.a), ci(w.h, w.r, w.b), ...ends];
    for (let c = w.a; c <= w.b; c++) xs.push(li(w.h, w.k, c));
    for (let j = 0; j < w.k; j++) xs.push(li(w.h, j, w.a), li(w.h, j, w.b)); // 直線段穿過內側的匯流排道
    return xs;
  };
  const netRes = (ws: HW[]) => { const set = new Set<number>(); for (const w of ws) for (const x of resOf(w)) set.add(x); return set; };
  let pres = 0.5;

  const dist = new Float64Array(16 * 1024), prevK = new Int32Array(16 * 1024);
  const routeNet = (net: string): HW[] | null => {
    const ps = pins.get(net)!;
    const mine = new Set<number>(); // 這個網路已經用掉的孔（自己也不能重複插）
    const tree = new Set<number>([si(ps[0].h, ps[0].c)]);
    const ws: HW[] = [];
    const rest = ps.slice(1).sort((x, y) => Math.abs(x.c - ps[0].c) - Math.abs(y.c - ps[0].c));
    const sCost = (h: number, c: number) => { const ow = own0[h][c]; if (ow === net) return 0; if (ow !== FREE) return Infinity; if (tree.has(si(h, c))) return 0; const x = NH + si(h, c); return use[x] ? (1 + hist[x]) * pres * use[x] * 10 : hist[x]; };
    const cCost = (x: number) => (use[x] ? (1 + hist[x]) * pres * use[x] * 10 : hist[x]);
    for (const tgt of rest) {
      if (tree.has(si(tgt.h, tgt.c))) continue;
      const key = (h: number, c: number, rin: number) => (h * 1000 + c) * 8 + rin + 1;
      dist.fill(Infinity); const prevW: (HW | undefined)[] = [];
      const heap: [number, number][] = [];
      const push = (d: number, k: number) => { heap.push([d, k]); let i = heap.length - 1; while (i > 0) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
      const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
      const k0 = key(tgt.h, tgt.c, -1);
      dist[k0] = 0; push(0, k0);
      let goal = -1;
      while (heap.length) {
        const [d, k] = pop();
        if (d > dist[k]) continue;
        const rin = (k % 8) - 1, hc = (k - rin - 1) / 8, h = Math.floor(hc / 1000) as 0 | 1, c = hc % 1000;
        if (k !== k0 && tree.has(si(h, c))) { goal = k; break; }
        const relax = (nk: number, nd: number, w: HW) => { if (nd < dist[nk]) { dist[nk] = nd; prevK[nk] = k; prevW[nk] = w; push(nd, nk); } };
        for (let r = 0; r < 5; r++) {
          const x0 = ci(h, r, c);
          if (r === rin || occ0[h][r][c] !== FREE || mine.has(x0)) continue;
          for (const dir of [-1, 1]) {
            let acc = cCost(x0);
            for (let c2 = c + dir; c2 >= 0 && c2 < NC; c2 += dir) {
              const x = ci(h, r, c2);
              if (occ0[h][r][c2] !== FREE || mine.has(x)) break;
              acc += cCost(x);
              const sc = sCost(h, c2);
              if (sc < Infinity) relax(key(h, c2, r), d + 10 + Math.abs(c2 - c) * 0.15 + PREF[h][r] + acc + sc, { net, h, r, a: Math.min(c, c2), b: Math.max(c, c2) });
            }
          }
        }
        // 板外匯流排：從最外側那列（上半 j、下半 a）往板外拉出去，繞一段再回來
        const er = h === 0 ? 0 : 4;
        const xe = ci(h, er, c);
        if (rin !== er && occ0[h][er][c] === FREE && !mine.has(xe) && !riserBad[h].has(c) && c <= laneMax[h]) {
          for (let kk = 0; kk < NL; kk++) {
            let base = cCost(xe), bad = mine.has(li(h, kk, c));
            for (let j = 0; j < kk; j++) { base += cCost(li(h, j, c)); if (mine.has(li(h, j, c))) bad = true; }
            if (bad) continue;
            for (const dir of [-1, 1]) {
              let acc = base + cCost(li(h, kk, c));
              for (let c2 = c + dir; c2 >= 0 && c2 <= laneMax[h]; c2 += dir) {
                if (mine.has(li(h, kk, c2))) break;
                acc += cCost(li(h, kk, c2));
                const x2 = ci(h, er, c2);
                if (occ0[h][er][c2] !== FREE || mine.has(x2) || riserBad[h].has(c2)) continue;
                const sc = sCost(h, c2);
                if (sc === Infinity) continue;
                let rc = cCost(x2);
                for (let j = 0; j < kk; j++) { rc += cCost(li(h, j, c2)); if (mine.has(li(h, j, c2))) rc = Infinity; }
                if (rc === Infinity) continue;
                relax(key(h, c2, er), d + 40 + kk * 4 + Math.abs(c2 - c) * 0.15 + acc + rc + sc, { net, h, r: er, a: Math.min(c, c2), b: Math.max(c, c2), k: kk });
              }
            }
          }
        }
        const h2 = (1 - h) as 0 | 1;
        const xa = ci(h, brRow(h), c), xb = ci(h2, brRow(h2), c);
        if (rin !== brRow(h) && occ0[h][brRow(h)][c] === FREE && occ0[h2][brRow(h2)][c] === FREE && !mine.has(xa) && !mine.has(xb)) {
          const sc = sCost(h2, c);
          if (sc < Infinity) relax(key(h2, c, brRow(h2)), d + 12 + cCost(xa) + cCost(xb) + sc, { net, c, v: true });
        }
      }
      if (goal < 0) return null;
      for (let k = goal; k !== k0;) {
        const pk = prevK[k], w = prevW[k]!;
        for (const x of resOf(w)) { if (x < NH || x >= NH + NS) { if (mine.has(x)) return null; mine.add(x); } }
        if ('v' in w) { tree.add(si(0, w.c)); tree.add(si(1, w.c)); } else { tree.add(si(w.h, w.a)); tree.add(si(w.h, w.b)); }
        ws.push(w);
        k = pk;
      }
      tree.add(si(tgt.h, tgt.c));
    }
    return ws;
  };

  const span = (net: string) => { const cs = pins.get(net)!.map((p) => p.c); return Math.max(...cs) - Math.min(...cs); };
  const order = [...netList].sort((a, b) => span(b) - span(a));
  let routed: HW[] | null = null;
  for (let it = 0; it < o.tries && !routed; it++) {
    let fails = 0;
    for (const net of order) {
      const old = paths.get(net);
      if (old) for (const x of netRes(old)) use[x]--;
      const ws = routeNet(net);
      if (!ws) { fails++; paths.delete(net); continue; }
      paths.set(net, ws);
      for (const x of netRes(ws)) use[x]++;
    }
    let over = fails;
    for (let x = 0; x < use.length; x++) if (use[x] > 1) { over++; hist[x] += 0.8 * (use[x] - 1); }
    if (!over) routed = order.flatMap((net) => paths.get(net)!);
    pres *= 1.35;
  }
  if (!routed) return { ok: false, error: '線太密，這塊板子排不下（式子太複雜）' };

  // ---- 產生零件與跳線 ----
  let id = startId;
  const parts: Part[] = [], wires: BWire[] = [];
  const partOrder: number[] = [], wireOrder: number[] = [];
  const mk = (type: PartType, q: { x: number; y: number }, extra: Partial<Part> = {}) => {
    const p: Part = { id: id++, type, x: q.x, y: q.y, rot: 0, ...extra };
    parts.push(p); partOrder.push(p.id);
    return p;
  };
  const hp = (h: Hole) => { const m = /^r(\d)-(\d+)$/.exec(h); if (m) return { x: BX + +m[2] * P, y: [21, 35, 245, 259][+m[1]] }; const s = /^s(\d)-(\d+)-(\d)$/.exec(h)!; return { x: BX + +s[2] * P, y: (s[1] === '0' ? [63, 77, 91, 105, 119] : [161, 175, 189, 203, 217])[+s[3]] }; };
  const W = (a: End, b2: End, color: string, extra: Partial<BWire> = {}) => { const w: BWire = { id: id++, a, b: b2, color, ...extra }; wires.push(w); wireOrder.push(w.id); return w; };
  const S = (h: 0 | 1, c: number, r: number): End => ({ h: stripHole(h, c, r) });
  const R = (k: number, c: number): End => ({ h: railHole(k, c) });

  const psu = mk('BAT', { x: BX - 125, y: 200 });
  for (const d of dips) mk('DIP', hp(o.dipTop ? railHole(1, d) : stripHole(1, d, 4)), { bits: 0 });
  for (const ch of chips) mk(ch.type, hp(stripHole(0, ch.c0, 4)));
  const led = mk('LED', { x: BX + cl * P, y: -35 }, { label: 'F', color: '#E72324' });
  mk('RES', { x: BX + (cl + 1) * P, y: -35 }, { ohms: 220, rot: 90 });

  // 電源：供應器 → 下方電源軌（先往下再往右），下方 → 上方電源軌，再到每顆 IC
  W({ p: psu.id, n: 0 }, R(3, 0), RED, { thick: true, pts: [{ x: psu.x, y: 259 }] });
  W({ p: psu.id, n: 1 }, R(2, 0), BLACK, { thick: true, pts: [{ x: psu.x + P, y: 245 }] });
  W(R(3, Rp), R(1, Rp), RED);
  W(R(2, Rm), R(0, Rm), BLACK);
  for (const ch of chips) { W(R(1, ch.c0), S(0, ch.c0, 0), RED); W(S(1, ch.c0 + 6, 4), R(2, ch.c0 + 6), BLACK); }
  // 訊號：每個網路一種顏色（輪流），依資料流順序：輸入 → NOT → AND → OR → 輸出
  const nets = [...new Set([...Array.from({ length: n }, (_, i) => `in${i}`), ...gates.map((g) => g.out)])];
  const color = new Map(nets.map((net, i) => [net, SIGNAL[i % SIGNAL.length]]));
  const rank = (net: string) => nets.indexOf(net);
  for (const w of [...routed].sort((x, y) => rank(x.net) - rank(y.net) || ('v' in x ? 1 : 0) - ('v' in y ? 1 : 0))) {
    if ('v' in w) W(S(0, w.c, 4), S(1, w.c, 0), color.get(w.net)!);
    else if (w.k !== undefined) {
      const y = w.h === 0 ? -8 - w.k * 10 : 288 + w.k * 10;
      W(S(w.h, w.a, w.r), S(w.h, w.b, w.r), color.get(w.net)!, { pts: [{ x: BX + w.a * P, y }, { x: BX + w.b * P, y }] });
    } else W(S(w.h, w.a, w.r), S(w.h, w.b, w.r), color.get(w.net)!);
  }
  W(S(0, cl, 0), { p: led.id, n: 1 }, color.get(out) ?? SIGNAL[0]);
  return { ok: true, board: { parts, wires, cols }, cols, chips: chips.map((c) => c.type), partOrder, wireOrder };
}
