import './style.css';
import { ParseError, toTruthTable } from './logic/parser';
import { coverToString, literalCount, minimize, termLiterals, type Implicant } from './logic/qm';
import { renderKmap, GROUP_COLORS } from './ui/kmapView';
import { renderCircuit } from './ui/circuitView';

const EXAMPLES = ["A'B + AB'", "AB + A'C + BC", "A(B+C) + A'B'", 'A^B^C', "ABC + ABD + CD'", "A'B + CDE + AE'"];

interface State {
  expr: string;
  vars: string[];
  values: number[];
  source: 'expr' | 'map';
  error: string;
}

const state: State = { expr: "AB + A'C + BC", vars: [], values: [], source: 'expr', error: '' };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const letters = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));

function termHtml(p: Implicant, vars: string[]): string {
  const lits = termLiterals(p, vars.length);
  if (!lits.length) return '1';
  return lits.map((l) => (l.neg ? `<span class="ov">${vars[l.idx]}</span>` : vars[l.idx])).join('');
}

function applyExpr() {
  try {
    const { vars, values } = toTruthTable(state.expr);
    state.vars = vars;
    state.values = values;
    state.source = 'expr';
    state.error = '';
  } catch (e) {
    state.error = e instanceof ParseError ? e.message : '無法解析這個式子';
  }
}

function shell() {
  $('#app').innerHTML = `
  <div class="titlebar">
    <div class="app-icon" aria-hidden="true"><i></i><i></i><i></i><i class="on"></i></div>
    <span class="app-name">卡諾視界</span><span class="app-sub">KarnaughSight</span>
    <span class="chip ver" title="目前版本">v${__APP_VERSION__}</span>
  </div>
  <div class="body">
    <nav class="nav" aria-label="功能">
      <button class="nav-item active" aria-current="page"><span class="nav-ic">▦</span>化簡與電路</button>
      <button class="nav-item" disabled title="階段 2：手動接線工作區"><span class="nav-ic">⌁</span>接線工作區<small>即將推出</small></button>
      <button class="nav-item" disabled title="階段 5：本地 AI 讀圖"><span class="nav-ic">◎</span>電路圖辨識<small>即將推出</small></button>
    </nav>
    <main class="main">
      <section class="card input-card reveal" style="--d:0">
        <label for="expr" class="label">布林式</label>
        <div class="field">
          <input id="expr" type="text" spellcheck="false" autocomplete="off" value="${esc(state.expr)}" placeholder="例如 AB + A'C + BC" />
          <button id="clear" class="btn subtle" title="清除">清除</button>
        </div>
        <p id="err" class="err" role="alert"></p>
        <div class="row">
          <span class="hint">範例</span>
          ${EXAMPLES.map((e) => `<button class="chip btn-chip" data-ex="${esc(e)}">${esc(e)}</button>`).join('')}
        </div>
        <div class="row">
          <span class="hint">或直接編輯卡諾圖</span>
          <div class="seg" role="group" aria-label="變數數量">
            ${[2, 3, 4, 5].map((n) => `<button data-n="${n}">${n} 變數</button>`).join('')}
          </div>
        </div>
        <p class="hint small">寫法：<code>'</code> <code>!</code> <code>~</code> 為反相，<code>+</code> 或，<code>*</code> 或相鄰為且，<code>^</code> 互斥或。變數最多 5 個。</p>
      </section>
      <div id="out"></div>
      <footer class="foot">KarnaughSight v${__APP_VERSION__} · 化簡、卡諾圖、電路皆由程式計算，不使用 AI</footer>
    </main>
  </div>`;
}

let lastSig = '';

function renderOut(focusM?: string) {
  const out = $('#out');
  $('#err').textContent = state.error;
  $('#expr').toggleAttribute('aria-invalid', !!state.error);
  document.querySelectorAll<HTMLElement>('.seg button').forEach((b) =>
    b.classList.toggle('on', state.source === 'map' && +b.dataset.n! === state.vars.length),
  );
  if (!state.vars.length) return;

  const { vars, values } = state;
  const n = vars.length;
  const res = minimize(values, n);
  const text = coverToString(res.cover, vars, values);
  const on = values.flatMap((v, m) => (v === 1 ? [m] : []));
  const dc = values.flatMap((v, m) => (v === 2 ? [m] : []));
  const isConst: 0 | 1 | null = !on.length ? 0 : res.cover.length === 1 && termLiterals(res.cover[0], n).length === 0 ? 1 : null;
  const lits = res.cover.reduce((s, p) => s + literalCount(p, n), 0);
  const sig = `${n}|${text}`;
  const play = sig !== lastSig;
  lastSig = sig;

  const simplifiedHtml = isConst !== null
    ? String(isConst)
    : res.cover.map((p, i) => `<span class="term g${i % GROUP_COLORS}t">${termHtml(p, vars)}</span>`).join('<span class="plus"> + </span>');

  out.innerHTML = `
  ${state.source === 'map' ? `<div class="notice reveal" style="--d:0">目前以<b>卡諾圖編輯</b>為準。點格子可切換 0 → 1 → X（任意項）。</div>` : ''}
  <section class="card reveal" style="--d:1">
    <div class="card-head"><h2>化簡結果</h2>
      <div class="actions">
        <button id="copy" class="btn">複製</button>
        <button class="btn" disabled title="之後會接本地 AI（Ollama）">AI 解說</button>
      </div>
    </div>
    <div class="result" aria-live="polite"><span class="fx">F =</span> <span class="expr">${simplifiedHtml}</span></div>
    <p class="meta">${n} 變數 · 最小項 Σm(${on.join(', ') || '—'})${dc.length ? ` · 任意項 d(${dc.join(', ')})` : ''}${isConst === null ? ` · ${res.cover.length} 個乘積項、${lits} 個字面量` : ''}</p>
  </section>
  <section class="card reveal" style="--d:2">
    <div class="card-head"><h2>卡諾圖</h2>
      <div class="legend">${res.cover.map((p, i) => `<span class="lg g${i % GROUP_COLORS}t"><i></i>${termHtml(p, vars)}${res.essential.includes(p) ? '<small>必要</small>' : ''}</span>`).join('')}</div>
    </div>
    ${renderKmap(vars, values, isConst === null ? res.cover : [])}
    <p class="hint small">相鄰兩格只差一個變數；上下左右邊緣也相鄰（環繞）。有色框線 = 一個乘積項的圈組。</p>
  </section>
  <section class="card reveal" style="--d:3">
    <div class="card-head"><h2>邏輯閘電路</h2></div>
    <div class="circuit-wrap ${play ? 'play' : ''}">${renderCircuit(res.cover, vars, isConst)}</div>
  </section>
  <section class="card reveal" style="--d:4">
    <details>
      <summary>真值表（${1 << n} 列）</summary>
      <div class="tt-wrap"><table class="tt"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}<th>F</th></tr></thead><tbody>
      ${values.map((v, m) => `<tr class="${v === 1 ? 'one' : ''}">${vars.map((_, i) => `<td>${(m >> (n - 1 - i)) & 1}</td>`).join('')}<td>${v === 2 ? 'X' : v}</td></tr>`).join('')}
      </tbody></table></div>
    </details>
  </section>`;

  if (focusM !== undefined) out.querySelector<SVGElement>(`.cell[data-m="${focusM}"]`)?.focus();

  $('#copy')?.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    try { await navigator.clipboard.writeText(`F = ${text}`); b.textContent = '已複製'; } catch { b.textContent = '複製失敗'; }
    setTimeout(() => (b.textContent = '複製'), 1400);
  });
}

function cycleCell(m: number) {
  state.values[m] = (state.values[m] + 1) % 3; // 0 → 1 → X → 0
  state.source = 'map';
  state.error = '';
  renderOut(String(m));
}

function bind() {
  let timer = 0;
  $<HTMLInputElement>('#expr').addEventListener('input', (e) => {
    state.expr = (e.target as HTMLInputElement).value;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!state.expr.trim()) { state.error = ''; renderOut(); return; }
      applyExpr();
      renderOut();
    }, 140);
  });
  $('#clear').addEventListener('click', () => {
    state.expr = '';
    const i = $<HTMLInputElement>('#expr');
    i.value = '';
    state.error = '';
    i.focus();
  });
  document.querySelectorAll<HTMLElement>('[data-ex]').forEach((b) =>
    b.addEventListener('click', () => {
      state.expr = b.dataset.ex!;
      $<HTMLInputElement>('#expr').value = state.expr;
      applyExpr();
      renderOut();
    }),
  );
  document.querySelectorAll<HTMLElement>('.seg button').forEach((b) =>
    b.addEventListener('click', () => {
      const n = +b.dataset.n!;
      state.vars = letters(n);
      state.values = new Array(1 << n).fill(0);
      state.source = 'map';
      state.error = '';
      renderOut();
    }),
  );
  const out = $('#out');
  out.addEventListener('click', (e) => {
    const c = (e.target as Element).closest<SVGElement>('.cell');
    if (c) cycleCell(+c.dataset.m!);
  });
  out.addEventListener('keydown', (e) => {
    const c = (e.target as Element).closest<SVGElement>('.cell');
    if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); cycleCell(+c.dataset.m!); }
  });
}

shell();
applyExpr();
bind();
renderOut();
document.body.classList.add('intro');
setTimeout(() => document.body.classList.remove('intro'), 1000);
