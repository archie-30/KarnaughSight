// 一鍵放上麵包板：把化簡後的 SOP 轉成 74HC 晶片＋DIP 開關＋LED，自動擺位並接線。
// 接線規則（照使用者的風格）：跳線貼板、只走水平／垂直，一排一條；
// 每半邊的水平線用「軌道指派」放在 5 列裡互不重疊，所以不會有線壓到別的線的端點，也不會交叉。
// 垂直線只出現在：電源軌→IC 電源腳、IC 接地腳→電源軌、跨中央溝槽的橋接、LED 引線、上下電源軌連接。
import { BOARD_DY, BX, P, railHole, stripHole, type Board, type BWire, type End, type Hole, type ICType, type Part, type PartType } from './breadboard';

export interface Lit { idx: number; neg: boolean }
export type AutoResult =
  | { ok: true; board: Board; cols: number; boards: number; chips: ICType[]; partOrder: number[]; wireOrder: number[] }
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

const isRail = (c: number, cols: number) => c >= 0 && c < cols;
const railOK = (c: number) => c >= 0; // 電源軌每一欄都有孔

interface Opts { boards: 1 | 2; split: number; topFirst: Record<Kind, boolean>; gap: number; tries: number }
const BUSY = '線太密，一塊板子排不下';

/**
 * 產生板子。startId：零件與跳線編號從這裡開始。
 * 先試一塊麵包板（各種晶片間距、閘先用上排或下排）；排不下就把晶片分到上下兩塊麵包板。
 * 所有訊號線都在板上，不從板外繞。
 */
export function autoBuild(n: number, terms: Lit[][], startId: number): AutoResult {
  if (!terms.length) return { ok: false, error: 'F 恆為 0，不需要接電路' };
  if (terms.some((t) => t.length === 0)) return { ok: false, error: 'F 恆為 1，不需要接電路' };
  if (n > 8) return { ok: false, error: '變數太多' };
  const nChips = chipCount(n, terms);
  if (nChips > 10) return { ok: false, error: `需要 ${nChips} 顆晶片，兩塊麵包板也放不下` };
  const t0 = Date.now();
  let best: AutoResult | null = null, bestScore = Infinity, err = BUSY;
  const score = (r: AutoResult) => (r.ok ? r.board.wires.length + r.cols * 0.4 + (r.boards - 1) * 30 : Infinity);
  const masks = [0, 7, 2, 5];
  const plans: Opts[] = [];
  if (nChips <= 4) for (const gap of [1, 2, 3, 4, 5]) for (const m of masks) plans.push({ boards: 1, split: nChips, gap, tries: 28, topFirst: mk(m) });
  // 晶片少：上板放 NOT＋一顆 AND，板子較短；晶片多：上板只放 NOT，空出來當訊號的「匯流排」
  const nc = notChips(n, terms);
  const splits = [...new Set(nChips >= 5 ? [nc, nc + 1] : [nc + 1, nc, Math.ceil(nChips / 2)])].filter((x) => x >= 1 && x < nChips && x <= 5 && nChips - x <= 5);
  for (const sp of splits) for (const gap of sp === nc ? [5, 4, 3] : [3, 4, 5]) for (const m of masks) plans.push({ boards: 2, split: sp, gap, tries: 40, topFirst: mk(m) });
  for (const o of plans) {
    if (best && (o.boards > (best.ok ? best.boards : 2) || Date.now() - t0 > 500)) break;
    if (Date.now() - t0 > 5000) break;
    const r = attempt(n, terms, startId, o);
    if (r.ok) { const sc = score(r); if (sc < bestScore) { best = r; bestScore = sc; } } else err = r.error;
  }
  return best ?? { ok: false, error: err };
}
const mk = (mask: number): Record<Kind, boolean> => ({ NOT: !(mask & 1), AND: !(mask & 2), OR: !(mask & 4) });
function notChips(n: number, terms: Lit[][]) { return Math.ceil(buildGates(n, terms).gates.filter((g) => g.kind === 'NOT').length / 6); }
function chipCount(n: number, terms: Lit[][]) {
  const { gates } = buildGates(n, terms);
  const c = (k: Kind) => Math.ceil(gates.filter((g) => g.kind === k).length / SLOTS[k].length);
  return c('NOT') + c('AND') + c('OR');
}

export function attempt(n: number, terms: Lit[][], startId: number, o: Opts): AutoResult {
  const { gates, out } = buildGates(n, terms);
  const slots = (k: Kind) => { const s = SLOTS[k]; const top = s.filter((x) => x.out >= 8), bot = s.filter((x) => x.out < 8); return o.topFirst[k] ? [...top, ...bot] : [...bot, ...top]; };

  // ---- 晶片與閘的分配 ----
  type Chip = { type: ICType; kind: Kind; gates: Gate[]; slots: { ins: number[]; out: number }[]; c0: number; bd: number };
  const chips: Chip[] = [];
  for (const kind of ['NOT', 'AND', 'OR'] as Kind[]) {
    const gs = gates.filter((g) => g.kind === kind);
    const sl = slots(kind);
    for (let i = 0; i < gs.length; i += sl.length) chips.push({ type: CHIP[kind], kind, gates: gs.slice(i, i + sl.length), slots: sl, c0: 0, bd: 0 });
  }
  const B = o.boards, H = 2 * B;
  chips.forEach((ch, i) => { ch.bd = i < o.split ? 0 : 1; });

  // ---- 欄位：第 1 塊＝DIP、晶片、LED；第 2 塊＝其餘晶片。晶片之間留 gap 欄空欄（當轉接點） ----
  const dipCount = Math.ceil(n / 4);
  const dips = Array.from({ length: dipCount }, (_, i) => i * 6);
  const place = (start: number, list: Chip[]) => {
    let col = start;
    for (const ch of list) {
      col += o.gap;
      while (!(railOK(col) && railOK(col + 6))) col++;
      ch.c0 = col; col += 7;
    }
    return col;
  };
  // 一塊板：LED 在第 1 塊右上方（電阻插上方 − 軌）；兩塊板：輸入在第 1 塊左上、LED 在第 2 塊右下（電阻插下方 − 軌）
  const ledB = B - 1;
  let col = place(dips[dipCount - 1] + 4, chips.filter((c) => c.bd === 0));
  const col2 = place(1, chips.filter((c) => c.bd === 1));
  let cl = (ledB ? col2 : col) + Math.max(1, o.gap);
  const rc = (c: number) => (ledB ? c - 1 : c + 1); // 電阻那一欄
  while (!railOK(rc(cl))) cl++;
  const last = Math.max(cl + 1, col, col2);
  let cols = 30;
  while (cols - 2 <= last) cols += 6;
  // 照 Tinkercad：最後兩欄用來連上下電源軌（倒數第 2 欄黑線接 −、最後一欄紅線接 +）
  const Rp = cols - 1, Rm = cols - 2, NC = Rm;
  if (!isRail(Rp, cols) || !isRail(Rm, cols) || !isRail(rc(cl), cols)) return { ok: false, error: '板子配置失敗' };

  // ---- 每個網路的腳 ----
  type Pin = { h: number; c: number };
  const pins = new Map<string, Pin[]>();
  const addPin = (net: string, p: Pin) => { if (!pins.has(net)) pins.set(net, []); pins.get(net)!.push(p); };
  for (let i = 0; i < n; i++) addPin(`in${i}`, { h: 0, c: dips[Math.floor(i / 4)] + (i % 4) });
  addPin(out, { h: ledB ? 3 : 0, c: cl });
  chips.forEach((ch) => ch.gates.forEach((g, s) => {
    const sl = ch.slots[s];
    g.ins.forEach((net, j) => { const [h, c] = pinAt(ch.c0, sl.ins[j]); addPin(net, { h: h + 2 * ch.bd, c }); });
    const [h, c] = pinAt(ch.c0, sl.out); addPin(g.out, { h: h + 2 * ch.bd, c });
  }));
  const netList = [...pins.keys()];
  // 快速估計：單塊板上，每顆晶片上下各只剩 3 列可以「整段跨過」；要跨過的網路超過 6 條就一定排不下
  if (B === 1) for (const ch of chips) {
    let need = 0;
    for (const ps of pins.values()) if (ps.some((p) => p.c < ch.c0) && ps.some((p) => p.c > ch.c0 + 6)) need++;
    if (need > 6) return { ok: false, error: BUSY };
  }

  // ---- 板上格子：occ0[半邊][列][欄]（'#' 擋住）、own0[半邊][欄]（這一欄 5 孔屬於哪個網路；'-' 不能用） ----
  const FREE = '', BLK = '#';
  const occ0: string[][][] = Array.from({ length: H }, () => Array.from({ length: 5 }, () => Array.from({ length: cols }, (_, c) => (c >= NC ? BLK : FREE))));
  const own0: string[][] = Array.from({ length: H }, () => Array.from({ length: cols }, (_, c) => (c >= NC ? BLK : FREE)));
  for (const ch of chips) {
    const t = 2 * ch.bd;
    for (let c = ch.c0; c < ch.c0 + 7; c++) { occ0[t][4][c] = BLK; occ0[t + 1][0][c] = BLK; own0[t][c] = '-'; own0[t + 1][c] = '-'; }
    occ0[t][0][ch.c0] = BLK; occ0[t + 1][4][ch.c0 + 6] = BLK; // VCC、GND 線
  }
  for (const d of dips) for (let c = d; c < d + 4; c++) { occ0[0][0][c] = BLK; occ0[0][1][c] = BLK; own0[0][c] = '-'; }
  if (ledB) occ0[3][4][cl] = BLK; else occ0[0][0][cl] = BLK;
  for (const [net, ps] of pins) for (const p of ps) own0[p.h][p.c] = net;
  // 兩塊板之間的直線會壓過第 1 塊下方電源軌、第 2 塊上方電源軌的孔：接地線、VCC 線用到的欄不能走
  const interBad = new Set<number>([0, ...chips.filter((c) => c.bd === 0).map((c) => c.c0 + 6), ...chips.filter((c) => c.bd === 1).map((c) => c.c0)]);
  // 列的偏好（越小越好）：靠近 IC 的列優先，f/e 列最後
  const PREF = [[1.5, 1, 0.5, 0, 2], [2, 0, 0.5, 1, 1.5]];
  /** 這一半可以接到哪一半：[對面半邊, 這邊用的列, 對面用的列, 額外代價] */
  const links = (h: number): [number, number, number, number][] => {
    const r: [number, number, number, number][] = [];
    if (h % 2 === 0) r.push([h + 1, 4, 0, 12]); else r.push([h - 1, 0, 4, 12]); // 跨中央溝槽
    if (h % 2 === 1 && h + 1 < H) r.push([h + 1, 4, 0, 16]); // 往下一塊板
    if (h % 2 === 0 && h > 0) r.push([h - 1, 0, 4, 16]);
    return r;
  };

  type HW = { net: string; h: number; r: number; a: number; b: number } | { net: string; c: number; h: number; h2: number; r1: number; r2: number; v: true };
  // 協商式佈線（PathFinder）：每輪把所有網路重繞；共用同一個孔／同一欄的代價逐輪加重，直到沒有衝突
  const NHc = H * 5 * cols, NS = H * cols;
  const ci = (h: number, r: number, c: number) => (h * 5 + r) * cols + c;
  const si = (h: number, c: number) => h * cols + c;
  const hist = new Float64Array(NHc + NS), use = new Int32Array(NHc + NS);
  const resOf = (w: HW): number[] => ('v' in w
    ? [ci(w.h, w.r1, w.c), ci(w.h2, w.r2, w.c), NHc + si(w.h, w.c), NHc + si(w.h2, w.c)]
    : [...Array.from({ length: w.b - w.a + 1 }, (_, i) => ci(w.h, w.r, w.a + i)), NHc + si(w.h, w.a), NHc + si(w.h, w.b)]);
  const netRes = (ws: HW[]) => { const set = new Set<number>(); for (const w of ws) for (const x of resOf(w)) set.add(x); return set; };
  let pres = 0.5;
  // 狀態＝(半邊, 欄, 進來時用掉的列)；用 typed array 與時間戳記，避免每次重設
  const SK = H * cols * 8;
  const key = (h: number, c: number, rin: number) => (h * cols + c) * 8 + rin + 1;
  const dist = new Float64Array(SK), stamp = new Int32Array(SK), prevK = new Int32Array(SK), prevR1 = new Int8Array(SK);
  let curStamp = 0;
  const hd = new Float64Array(1 << 16), hk = new Int32Array(1 << 16);
  let hn = 0;
  const hpush = (d: number, k: number) => { let i = hn++; while (i > 0) { const j = (i - 1) >> 1; if (hd[j] <= d) break; hd[i] = hd[j]; hk[i] = hk[j]; i = j; } hd[i] = d; hk[i] = k; };
  const hpop = () => { const k = hk[0]; const d = hd[--hn], kk = hk[hn]; let i = 0; for (;;) { const l = 2 * i + 1; if (l >= hn) break; const m = l + 1 < hn && hd[l + 1] < hd[l] ? l + 1 : l; if (hd[m] >= d) break; hd[i] = hd[m]; hk[i] = hk[m]; i = m; } hd[i] = d; hk[i] = kk; return k; };
  const blk = new Uint8Array(NHc); // 固定擋住的孔
  for (let h = 0; h < H; h++) for (let r = 0; r < 5; r++) for (let c = 0; c < cols; c++) if (occ0[h][r][c] !== FREE) blk[ci(h, r, c)] = 1;
  const mineM = new Int32Array(NHc), treeM = new Int32Array(NS), banM = new Int32Array(NHc);
  let netStamp = 0, banStamp = 0;

  const routeNet = (net: string): HW[] | null => {
    const ps = pins.get(net)!;
    netStamp++;
    const ns = netStamp;
    treeM[si(ps[0].h, ps[0].c)] = ns;
    const ws: HW[] = [];
    const rest = ps.slice(1).sort((x, y) => Math.abs(x.h - ps[0].h) * 50 + Math.abs(x.c - ps[0].c) - Math.abs(y.h - ps[0].h) * 50 - Math.abs(y.c - ps[0].c));
    const cCost = (x: number) => (use[x] ? (1 + hist[x]) * pres * use[x] * 10 : hist[x]);
    const sCost = (h: number, c: number) => { const ow = own0[h][c]; if (ow === net) return 0; if (ow !== FREE) return Infinity; if (treeM[si(h, c)] === ns) return 0; return cCost(NHc + si(h, c)); };
    const bad = (x: number) => blk[x] === 1 || mineM[x] === ns || banM[x] === banStamp;
    for (const tgt of rest) {
      if (treeM[si(tgt.h, tgt.c)] === ns) continue;
      banStamp++;
      for (let attempt2 = 0; ; attempt2++) {
        curStamp++;
        hn = 0;
        const k0 = key(tgt.h, tgt.c, -1);
        dist[k0] = 0; stamp[k0] = curStamp; hpush(0, k0);
        let goal = -1;
        while (hn) {
          const d0 = hd[0], k = hpop();
          if (d0 > dist[k]) continue;
          const rin = (k % 8) - 1, hc = (k - rin - 1) / 8, h = Math.floor(hc / cols), c = hc % cols;
          if (k !== k0 && treeM[hc] === ns) { goal = k; break; }
          const relax = (nk: number, nd: number, r1: number) => { if (stamp[nk] !== curStamp || nd < dist[nk]) { stamp[nk] = curStamp; dist[nk] = nd; prevK[nk] = k; prevR1[nk] = r1; if (hn < hd.length) hpush(nd, nk); } };
          for (let r = 0; r < 5; r++) {
            const x0 = ci(h, r, c);
            if (r === rin || bad(x0)) continue;
            const pref = PREF[h % 2][r], c0x = cCost(x0);
            for (let dir = -1; dir <= 1; dir += 2) {
              let acc = c0x;
              for (let c2 = c + dir; c2 >= 0 && c2 < NC; c2 += dir) {
                const x = ci(h, r, c2);
                if (bad(x)) break;
                acc += cCost(x);
                const sc = sCost(h, c2);
                if (sc < Infinity) relax(key(h, c2, r), d0 + 10 + Math.abs(c2 - c) * 0.15 + pref + acc + sc, -1);
              }
            }
          }
          for (const [h2, r1, r2, base] of links(h)) {
            if (Math.floor(h / 2) !== Math.floor(h2 / 2) && interBad.has(c)) continue;
            const xa = ci(h, r1, c), xb = ci(h2, r2, c);
            if (rin === r1 || bad(xa) || bad(xb)) continue;
            const sc = sCost(h2, c);
            if (sc < Infinity) relax(key(h2, c, r2), d0 + base + cCost(xa) + cCost(xb) + sc, r1);
          }
        }
        if (goal < 0) return null;
        // 回溯成跳線
        const path: HW[] = [], seen = new Set<number>();
        let clash = false;
        for (let k = goal; k !== k0; k = prevK[k]) {
          const pk = prevK[k];
          const rin = (k % 8) - 1, hc = (k - rin - 1) / 8, h = Math.floor(hc / cols), c = hc % cols;
          const prin = (pk % 8) - 1, phc = (pk - prin - 1) / 8, ph = Math.floor(phc / cols), pc = phc % cols;
          const w: HW = ph !== h ? { net, c, h: ph, h2: h, r1: prevR1[k], r2: rin, v: true } : { net, h, r: rin, a: Math.min(c, pc), b: Math.max(c, pc) };
          path.push(w);
          for (const x of resOf(w)) if (x < NHc) { if (seen.has(x)) { banM[x] = banStamp; clash = true; } seen.add(x); }
        }
        if (clash) { if (attempt2 < 6) continue; return null; }
        for (const w of path) {
          for (const x of resOf(w)) if (x < NHc) mineM[x] = ns;
          if ('v' in w) { treeM[si(w.h, w.c)] = ns; treeM[si(w.h2, w.c)] = ns; } else { treeM[si(w.h, w.a)] = ns; treeM[si(w.h, w.b)] = ns; }
          ws.push(w);
        }
        break;
      }
      treeM[si(tgt.h, tgt.c)] = ns;
    }
    return ws;
  };

  const span = (net: string) => { const cs = pins.get(net)!.map((p) => p.c + p.h * 3); return Math.max(...cs) - Math.min(...cs); };
  const order = [...netList].sort((a, b) => span(b) - span(a));
  const paths = new Map<string, HW[]>();
  let routed: HW[] | null = null;
  let seed = 11 + o.gap * 7 + o.split;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let it = 0; it < o.tries && !routed; it++) {
    let over = 0;
    // 前幾輪照長度排序；之後每輪打亂順序，避免兩個網路一直互搶同一段
    const ord = it < 3 ? order : [...order].sort(() => rnd() - 0.5);
    for (const net of ord) {
      const old = paths.get(net);
      if (old) for (const x of netRes(old)) use[x]--;
      const ws = routeNet(net);
      if (!ws) { over++; paths.delete(net); continue; }
      paths.set(net, ws);
      for (const x of netRes(ws)) use[x]++;
    }
    for (let x = 0; x < use.length; x++) if (use[x] > 1) { over++; hist[x] += 0.5 * (use[x] - 1); }
    if (!over) routed = order.flatMap((net) => paths.get(net)!);
    // 明顯排不下就早點放棄，換下一種配置
    if (o.tries < 100 && ((it >= 6 && over > 12) || (it >= 14 && over > 4))) break;
    pres *= 1.3;
  }
  if (!routed) return { ok: false, error: BUSY };

  // ---- 產生零件與跳線 ----
  let id = startId;
  const parts: Part[] = [], wires: BWire[] = [];
  const partOrder: number[] = [], wireOrder: number[] = [];
  const mkPart = (type: PartType, q: { x: number; y: number }, extra: Partial<Part> = {}) => {
    const p: Part = { id: id++, type, x: q.x, y: q.y, rot: 0, ...extra };
    parts.push(p); partOrder.push(p.id);
    return p;
  };
  const hp = (h: Hole) => { const m = /^r(\d)-(\d+)$/.exec(h); if (m) return { x: BX + +m[2] * P, y: [21, 35, 245, 259][+m[1] % 4] + (+m[1] >> 2) * BOARD_DY }; const s = /^s(\d)-(\d+)-(\d)$/.exec(h)!; return { x: BX + +s[2] * P, y: (+s[1] % 2 === 0 ? [63, 77, 91, 105, 119] : [161, 175, 189, 203, 217])[+s[3]] + (+s[1] >> 1) * BOARD_DY }; };
  const W = (a: End, b2: End, color: string, extra: Partial<BWire> = {}) => { const w: BWire = { id: id++, a, b: b2, color, ...extra }; wires.push(w); wireOrder.push(w.id); return w; };
  const S = (h: number, c: number, r: number): End => ({ h: stripHole(h, c, r) });
  const R = (k: number, c: number): End => ({ h: railHole(k, c) });

  const psu = mkPart('BAT', { x: BX - 125, y: 200 });
  for (const d of dips) mkPart('DIP', hp(railHole(1, d)), { bits: 0 });
  for (const ch of chips) mkPart(ch.type, hp(stripHole(2 * ch.bd, ch.c0, 4)));
  const led = ledB
    ? mkPart('LED', { x: BX + cl * P, y: BOARD_DY + 301 }, { label: 'F', color: '#E72324', rot: 180 })
    : mkPart('LED', { x: BX + cl * P, y: -35 }, { label: 'F', color: '#E72324' });
  mkPart('RES', ledB ? hp(railHole(6, cl - 1)) : { x: BX + (cl + 1) * P, y: -35 }, { ohms: 220, rot: 90 });

  // 電源：供應器 → 每塊板的下方電源軌（先往下再往右），下方 → 上方電源軌，再到每顆 IC
  for (let k = 0; k < B; k++) {
    W({ p: psu.id, n: 0 }, R(4 * k + 3, 0), RED, { thick: true, pts: [{ x: psu.x, y: 259 + k * BOARD_DY }] });
    W({ p: psu.id, n: 1 }, R(4 * k + 2, 0), BLACK, { thick: true, pts: [{ x: psu.x + P, y: 245 + k * BOARD_DY }] });
    W(R(4 * k + 3, Rp), R(4 * k + 1, Rp), RED);
    W(R(4 * k + 2, Rm), R(4 * k, Rm), BLACK);
  }
  for (const ch of chips) { const k = ch.bd; W(R(4 * k + 1, ch.c0), S(2 * k, ch.c0, 0), RED); W(S(2 * k + 1, ch.c0 + 6, 4), R(4 * k + 2, ch.c0 + 6), BLACK); }
  // 訊號：每個網路一種顏色（輪流），依資料流順序：輸入 → NOT → AND → OR → 輸出
  const nets = [...new Set([...Array.from({ length: n }, (_, i) => `in${i}`), ...gates.map((g) => g.out)])];
  const color = new Map(nets.map((net, i) => [net, SIGNAL[i % SIGNAL.length]]));
  const rank = (net: string) => nets.indexOf(net);
  for (const w of [...routed].sort((x, y) => rank(x.net) - rank(y.net) || ('v' in x ? 1 : 0) - ('v' in y ? 1 : 0))) {
    if ('v' in w) { const [hA, rA, hB, rB] = w.h < w.h2 ? [w.h, w.r1, w.h2, w.r2] : [w.h2, w.r2, w.h, w.r1]; W(S(hA, w.c, rA), S(hB, w.c, rB), color.get(w.net)!); }
    else W(S(w.h, w.a, w.r), S(w.h, w.b, w.r), color.get(w.net)!);
  }
  W(ledB ? S(3, cl, 4) : S(0, cl, 0), { p: led.id, n: 1 }, color.get(out) ?? SIGNAL[0]);
  return { ok: true, board: { parts, wires, cols, boards: B }, cols, boards: B, chips: chips.map((c) => c.type), partOrder, wireOrder };
}
