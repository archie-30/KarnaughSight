// Quine–McCluskey 化簡（SOP），支援任意項 (don't care)。n ≤ 5 時足夠快。
export interface Implicant {
  value: number; // 非 dash 位元的值
  mask: number; // 1 = 該位元已被消去（dash）
}

const pop = (x: number) => { let c = 0; while (x) { c += x & 1; x >>= 1; } return c; };
export const covers = (p: Implicant, m: number) => ((m & ~p.mask) === p.value);
export const literalCount = (p: Implicant, n: number) => n - pop(p.mask & ((1 << n) - 1));

export function primeImplicants(on: number[], dc: number[], n: number): Implicant[] {
  let cur = new Map<string, Implicant>();
  for (const m of [...on, ...dc]) cur.set(`${m}:0`, { value: m, mask: 0 });
  const primes: Implicant[] = [];
  while (cur.size) {
    const list = [...cur.values()];
    const used = new Set<string>();
    const next = new Map<string, Implicant>();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.mask !== b.mask) continue;
        const d = a.value ^ b.value;
        if (d && (d & (d - 1)) === 0) {
          const mask = a.mask | d;
          const value = a.value & ~d;
          next.set(`${value}:${mask}`, { value, mask });
          used.add(`${a.value}:${a.mask}`);
          used.add(`${b.value}:${b.mask}`);
        }
      }
    }
    for (const [k, p] of cur) if (!used.has(k)) primes.push(p);
    cur = next;
  }
  void n;
  return primes;
}

export interface Minimized {
  primes: Implicant[];
  cover: Implicant[]; // 選出的最簡覆蓋
  essential: Implicant[];
}

export function minimize(values: number[], n: number): Minimized {
  const on: number[] = [], dc: number[] = [];
  values.forEach((v, m) => { if (v === 1) on.push(m); else if (v === 2) dc.push(m); });
  if (on.length === 0) return { primes: [], cover: [], essential: [] };
  const primes = primeImplicants(on, dc, n);

  const chosen = new Set<Implicant>();
  let remaining = new Set(on);
  // 必要質含項
  for (const m of on) {
    const cs = primes.filter((p) => covers(p, m));
    if (cs.length === 1) chosen.add(cs[0]);
  }
  const essential = [...chosen];
  for (const p of chosen) for (const m of [...remaining]) if (covers(p, m)) remaining.delete(m);

  if (remaining.size) {
    const cand = primes.filter((p) => !chosen.has(p) && [...remaining].some((m) => covers(p, m)));
    const rem = [...remaining];
    const cost = (set: Implicant[]) => set.length * 100 + set.reduce((s, p) => s + literalCount(p, n), 0);
    let best: Implicant[] | null = null;
    if (cand.length <= 22) {
      const go = (idx: number, picked: Implicant[], left: number[]) => {
        if (best && cost(picked) >= cost(best)) return;
        if (left.length === 0) { best = [...picked]; return; }
        if (idx >= cand.length) return;
        const m = left[0]; // 分支：挑一個覆蓋 left[0] 的項
        for (const p of cand) {
          if (!covers(p, m)) continue;
          go(idx, [...picked, p], left.filter((x) => !covers(p, x)));
        }
      };
      go(0, [], rem);
    }
    if (!best) {
      // 貪婪備案
      const picked: Implicant[] = [];
      let left = rem;
      while (left.length) {
        const p = cand.reduce((a, b) => (left.filter((m) => covers(b, m)).length > left.filter((m) => covers(a, m)).length ? b : a));
        picked.push(p);
        left = left.filter((m) => !covers(p, m));
      }
      best = picked;
    }
    for (const p of best as Implicant[]) chosen.add(p);
  }
  remaining = new Set();
  const cover = [...chosen].sort((a, b) => a.value - b.value || a.mask - b.mask);
  return { primes, cover, essential };
}

/** 一個乘積項的字面量清單，例如 [{v:0,neg:false},{v:2,neg:true}] 代表 A·C' */
export function termLiterals(p: Implicant, n: number): { idx: number; neg: boolean }[] {
  const out: { idx: number; neg: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    const bit = n - 1 - i;
    if ((p.mask >> bit) & 1) continue;
    out.push({ idx: i, neg: ((p.value >> bit) & 1) === 0 });
  }
  return out;
}

export function termToString(p: Implicant, vars: string[]): string {
  const lits = termLiterals(p, vars.length);
  if (lits.length === 0) return '1';
  return lits.map((l) => vars[l.idx] + (l.neg ? "'" : '')).join('');
}

export function coverToString(cover: Implicant[], vars: string[], values: number[]): string {
  if (!values.some((v) => v === 1)) return '0';
  if (cover.length === 1 && termLiterals(cover[0], vars.length).length === 0) return '1';
  return cover.map((p) => termToString(p, vars)).join('+');
}

// ───────── 化簡過程（給介面顯示用） ─────────
export interface TraceItem { value: number; mask: number; minterms: number[]; combined: boolean; pair?: [TraceItem, TraceItem] }
export interface Trace {
  on: number[];
  dc: number[];
  rounds: TraceItem[][]; // 第 k 輪的所有項（依含 1 的個數、值排序）
  primes: { imp: Implicant; minterms: number[]; essential: boolean; chosen: boolean }[];
  columns: number[]; // 質含項表的欄（只含必須覆蓋的最小項，不含任意項）
  essentialColumns: Set<number>; // 只被一個質含項覆蓋的欄
}

export const implicantBits = (p: Implicant, n: number) =>
  Array.from({ length: n }, (_, i) => { const b = n - 1 - i; return (p.mask >> b) & 1 ? '-' : String((p.value >> b) & 1); }).join('');

export function explain(values: number[], n: number): Trace {
  const on: number[] = [], dc: number[] = [];
  values.forEach((v, m) => { if (v === 1) on.push(m); else if (v === 2) dc.push(m); });
  const pop = (x: number) => { let c = 0; while (x) { c += x & 1; x >>= 1; } return c; };
  const sortItems = (a: TraceItem[]) => a.sort((x, y) => pop(x.value) - pop(y.value) || x.value - y.value || x.mask - y.mask);
  const rounds: TraceItem[][] = [];
  let cur: TraceItem[] = sortItems([...on, ...dc].map((m) => ({ value: m, mask: 0, minterms: [m], combined: false })));
  while (cur.length) {
    rounds.push(cur);
    const next = new Map<string, TraceItem>();
    for (const a of cur) {
      for (const b of cur) {
        if (a.mask !== b.mask || pop(b.value) !== pop(a.value) + 1) continue;
        const d = a.value ^ b.value;
        if (d && (d & (d - 1)) === 0) {
          const mask = a.mask | d, value = a.value & ~d;
          const key = `${value}:${mask}`;
          if (!next.has(key)) next.set(key, { value, mask, minterms: [...new Set([...a.minterms, ...b.minterms])].sort((x, y) => x - y), combined: false, pair: [a, b] });
          a.combined = true;
          b.combined = true;
        }
      }
    }
    cur = sortItems([...next.values()]);
  }
  const min = minimize(values, n);
  const chosenKeys = new Set(min.cover.map((p) => `${p.value}:${p.mask}`));
  const essKeys = new Set(min.essential.map((p) => `${p.value}:${p.mask}`));
  const primes = min.primes
    .map((imp) => ({
      imp,
      minterms: [...on, ...dc].filter((m) => covers(imp, m)),
      essential: essKeys.has(`${imp.value}:${imp.mask}`),
      chosen: chosenKeys.has(`${imp.value}:${imp.mask}`),
    }))
    .sort((a, b) => a.imp.mask - b.imp.mask || a.imp.value - b.imp.value);
  const essentialColumns = new Set(on.filter((m) => min.primes.filter((p) => covers(p, m)).length === 1));
  return { on, dc, rounds, primes, columns: on, essentialColumns };
}
