// 布林式解析：! ~ ' 為 NOT；* & · 或相鄰為 AND；+ | 為 OR；^ ⊕ 為 XOR；0 / 1 為常數
export type Expr =
  | { t: 'const'; v: 0 | 1 }
  | { t: 'var'; name: string }
  | { t: 'not'; a: Expr }
  | { t: 'and' | 'or' | 'xor'; a: Expr; b: Expr };

export class ParseError extends Error {}

type Tok = { k: 'var' | 'const' | 'not' | 'and' | 'or' | 'xor' | 'lp' | 'rp' | 'post'; v?: string; s: string };

const MAX_VARS = 5;

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  for (const ch of src) {
    if (/\s/.test(ch)) continue;
    if (/[A-Za-z]/.test(ch)) out.push({ k: 'var', v: ch.toUpperCase(), s: ch });
    else if (ch === '0' || ch === '1') out.push({ k: 'const', v: ch, s: ch });
    else if (ch === '!' || ch === '~' || ch === '¬') out.push({ k: 'not', s: ch });
    else if (ch === "'" || ch === '’' || ch === '′') out.push({ k: 'post', s: ch });
    else if (ch === '*' || ch === '&' || ch === '·' || ch === '∧' || ch === '.') out.push({ k: 'and', s: ch });
    else if (ch === '+' || ch === '|' || ch === '∨') out.push({ k: 'or', s: ch });
    else if (ch === '^' || ch === '⊕') out.push({ k: 'xor', s: ch });
    else if (ch === '(' || ch === '（') out.push({ k: 'lp', s: ch });
    else if (ch === ')' || ch === '）') out.push({ k: 'rp', s: ch });
    else throw new ParseError(`「${ch}」不是可用的符號，只能用字母、0、1 和 ' ! ~ + * ^ ( )`);
  }
  return out;
}

export function parse(src: string): Expr {
  const toks = tokenize(src);
  if (toks.length === 0) throw new ParseError('請輸入布林式');
  let i = 0;
  const peek = () => toks[i];

  const startsPrimary = (t?: Tok) => !!t && (t.k === 'var' || t.k === 'const' || t.k === 'lp' || t.k === 'not');

  function parseOr(): Expr {
    let a = parseXor();
    while (peek()?.k === 'or') {
      i++;
      a = { t: 'or', a, b: parseXor() };
    }
    return a;
  }
  function parseXor(): Expr {
    let a = parseAnd();
    while (peek()?.k === 'xor') {
      i++;
      a = { t: 'xor', a, b: parseAnd() };
    }
    return a;
  }
  function parseAnd(): Expr {
    let a = parseUnary();
    for (;;) {
      const t = peek();
      if (t?.k === 'and') {
        i++;
        a = { t: 'and', a, b: parseUnary() };
      } else if (startsPrimary(t)) {
        a = { t: 'and', a, b: parseUnary() }; // 相鄰即 AND
      } else break;
    }
    return a;
  }
  function parseUnary(): Expr {
    const t = peek();
    if (t?.k === 'not') {
      i++;
      return { t: 'not', a: parseUnary() };
    }
    let e = parsePrimary();
    while (peek()?.k === 'post') {
      i++;
      e = { t: 'not', a: e };
    }
    return e;
  }
  function parsePrimary(): Expr {
    const t = toks[i++];
    if (!t) throw new ParseError(`式子沒寫完：「${toks[toks.length - 1].s}」後面還需要一個變數或括號`);
    if (t.k === 'var') return { t: 'var', name: t.v! };
    if (t.k === 'const') return { t: 'const', v: t.v === '1' ? 1 : 0 };
    if (t.k === 'lp') {
      const e = parseOr();
      if (toks[i++]?.k !== 'rp') throw new ParseError('有「(」沒有對應的「)」');
      return e;
    }
    throw new ParseError(`「${t.s}」的位置不對：它前面或後面缺少變數`);
  }

  const e = parseOr();
  if (i < toks.length) throw new ParseError(toks[i].k === 'rp' ? '多出一個「)」，找不到對應的「(」' : `「${toks[i].s}」出現在不對的位置`);
  return e;
}

/** 式子中字面量（變數出現次數）的總數 */
export function countLiterals(e: Expr): number {
  switch (e.t) {
    case 'const': return 0;
    case 'var': return 1;
    case 'not': return countLiterals(e.a);
    default: return countLiterals(e.a) + countLiterals(e.b);
  }
}

export function collectVars(e: Expr, acc = new Set<string>()): string[] {
  if (e.t === 'var') acc.add(e.name);
  else if (e.t === 'not') collectVars(e.a, acc);
  else if (e.t !== 'const') {
    collectVars(e.a, acc);
    collectVars(e.b, acc);
  }
  return [...acc].sort();
}

export function evaluate(e: Expr, env: Record<string, 0 | 1>): 0 | 1 {
  switch (e.t) {
    case 'const': return e.v;
    case 'var': return env[e.name];
    case 'not': return evaluate(e.a, env) ? 0 : 1;
    case 'and': return evaluate(e.a, env) & evaluate(e.b, env) ? 1 : 0;
    case 'or': return evaluate(e.a, env) | evaluate(e.b, env) ? 1 : 0;
    case 'xor': return evaluate(e.a, env) ^ evaluate(e.b, env) ? 1 : 0;
  }
}

/** 解析並產生真值表。變數依字母排序，第一個變數為最高位。至少補成 2 個變數。 */
export function toTruthTable(src: string): { vars: string[]; values: number[] } {
  const e = parse(src);
  let vars = collectVars(e);
  if (vars.length > MAX_VARS) throw new ParseError(`目前最多支援 ${MAX_VARS} 個變數（偵測到 ${vars.length} 個）`);
  for (let c = 65; vars.length < 2; c++) {
    const L = String.fromCharCode(c);
    if (!vars.includes(L)) vars = [...vars, L].sort();
  }
  const n = vars.length;
  const values: number[] = [];
  for (let m = 0; m < 1 << n; m++) {
    const env: Record<string, 0 | 1> = {};
    vars.forEach((v, idx) => (env[v] = ((m >> (n - 1 - idx)) & 1) as 0 | 1));
    values.push(evaluate(e, env));
  }
  return { vars, values };
}
