import './style.css';
import { ParseError, toTruthTable } from './logic/parser';
import { coverToString, literalCount, minimize, termLiterals, type Implicant } from './logic/qm';
import { renderKmap, GROUP_COLORS } from './ui/kmapView';
import { renderCircuit } from './ui/circuitView';
import { applyLayout, initDrag, loadLayout } from './ui/dragLayout';

const EXAMPLES = ["A'B+AB'", "AB+A'C+BC", "A(B+C)+A'B'", 'A^B^C', "ABC+ABD+CD'", "A'B+CDE+AE'"];

type Source = 'expr' | 'map' | 'table';
const SRC_NAME: Record<Source, string> = { expr: '布林式', map: '卡諾圖', table: '真值表' };

interface State {
  expr: string;
  vars: string[];
  values: number[];
  source: Source;
  error: string;
}

const state: State = { expr: "AB+A'C+BC", vars: [], values: [], source: 'expr', error: '' };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const H = (t: string) => `<h2><span class="grip" role="button" tabindex="0" title="按住拖動調整位置（或用方向鍵）" aria-label="拖動「${t}」區塊調整位置"></span>${t}</h2>`;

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
    <button id="reset-layout" class="btn" title="把所有區塊放回預設位置">恢復預設版面</button>
  </div>
  <div class="body">
    <nav class="nav" aria-label="功能">
      <button class="nav-item active" aria-current="page"><span class="nav-ic">▦</span>化簡與電路</button>
      <button class="nav-item" disabled title="階段 2：手動接線工作區"><span class="nav-ic">⌁</span>接線工作區<small>即將推出</small></button>
      <button class="nav-item" disabled title="階段 5：本地 AI 讀圖"><span class="nav-ic">◎</span>電路圖辨識<small>即將推出</small></button>
    </nav>
    <main class="main">
      <div class="cols">
        <div class="col">
          <section class="card panel reveal" id="p-expr" style="--d:0">
            <div class="card-head">${H('布林式')}<span class="badge" id="b-expr"></span></div>
            <div class="field">
              <input id="expr" type="text" spellcheck="false" autocomplete="off" aria-label="布林式" value="${esc(state.expr)}" placeholder="例如 AB+A'C+BC" />
              <button id="clear" class="btn subtle" title="清除">清除</button>
            </div>
            <p id="err" class="err" role="alert"></p>
            <div class="row">
              <span class="hint">範例</span>
              ${EXAMPLES.map((e) => `<button class="chip btn-chip" data-ex="${esc(e)}">${esc(e)}</button>`).join('')}
            </div>
            <div class="row">
              <span class="hint">或建立空白卡諾圖</span>
              <div class="seg" role="group" aria-label="變數數量">
                ${[2, 3, 4, 5].map((n) => `<button data-n="${n}">${n} 變數</button>`).join('')}
              </div>
            </div>
            <p class="hint small">寫法：<code>'</code> <code>!</code> <code>~</code> 為反相，<code>+</code> 或，<code>*</code> 或相鄰為且，<code>^</code> 互斥或。變數最多 5 個。</p>
          </section>
          <section class="card panel reveal" id="p-map" style="--d:1"></section>
          <section class="card panel reveal" id="p-tt" style="--d:2"></section>
        </div>
        <div class="col">
          <section class="card panel reveal" id="p-res" style="--d:1"></section>
          <section class="card panel reveal" id="p-circ" style="--d:2"></section>
        </div>
      </div>
      <footer class="foot">KarnaughSight v${__APP_VERSION__} · 化簡、卡諾圖、電路皆由程式計算，不使用 AI · 拖動標題左側色條可調整區塊位置；綠色「以此為準」為目前全局依據</footer>
    </main>
  </div>`;
}

let lastSig = '';
let lastSource: Source | '' = '';
let lastText = '';

function setBadge(el: HTMLElement, src: boolean, muted: string, fresh: boolean) {
  el.className = 'badge' + (src ? ' src' : ' sync') + (src && fresh ? ' fresh' : '');
  el.textContent = src ? '以此為準' : muted;
}

function renderAll(focus?: { sel: string; m: string }) {
  $('#err').textContent = state.error;
  $('#expr').toggleAttribute('aria-invalid', !!state.error);
  const changedSrc = state.source !== lastSource;
  const src = state.source;
  setBadge($('#b-expr'), src === 'expr', '同步', changedSrc);
  $('#p-expr').classList.toggle('is-source', src === 'expr');
  document.querySelectorAll<HTMLElement>('.seg button').forEach((b) =>
    b.classList.toggle('on', src !== 'expr' && +b.dataset.n! === state.vars.length),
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
  // 從卡諾圖／真值表編輯時，把最簡式回填到布林式欄位
  if (src !== 'expr') {
    state.expr = text;
    $<HTMLInputElement>('#expr').value = text;
    $('#err').textContent = '';
  }
  const sig = `${n}|${text}`;
  const play = sig !== lastSig;
  lastSig = sig;

  const simplifiedHtml = isConst !== null
    ? String(isConst)
    : res.cover.map((p, i) => `<span class="term g${i % GROUP_COLORS}t">${termHtml(p, vars)}</span>`).join('<span class="plus"> + </span>');

  const badgeHtml = (key: Source, muted: string) =>
    `<span class="badge ${src === key ? 'src' + (changedSrc ? ' fresh' : '') : 'sync'}">${src === key ? '以此為準' : muted}</span>`;
  const basis = `<span class="badge">依據：${SRC_NAME[src]}</span>`;

  for (const [id, key] of [['p-map', 'map'], ['p-tt', 'table']] as const) $('#' + id).classList.toggle('is-source', src === key);
  $('#p-res').classList.remove('is-source');
  $('#p-circ').classList.remove('is-source');

  // 卡諾圖
  $('#p-map').innerHTML = `
    <div class="card-head">${H('卡諾圖')}${badgeHtml('map', '同步')}</div>
    <div class="legend" style="margin-bottom:8px">${res.cover.map((p, i) => `<span class="lg g${i % GROUP_COLORS}t"><i></i>${termHtml(p, vars)}${res.essential.includes(p) ? '<small>必要</small>' : ''}</span>`).join('')}</div>
    ${renderKmap(vars, values, isConst === null ? res.cover : [])}
    <p class="hint small">點格子切換 0 → 1 → X（任意項）。相鄰兩格只差一個變數，上下左右邊緣也相鄰；有色框線 = 一個乘積項。</p>`;

  // 真值表（可編輯）
  const ttScroll = $('#p-tt').querySelector('.tt-wrap')?.scrollTop ?? 0;
  $('#p-tt').innerHTML = `
    <div class="card-head">${H('真值表')}${badgeHtml('table', '同步')}</div>
    <div class="tt-wrap"><table class="tt"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}<th>F</th></tr></thead><tbody>
    ${values.map((v, m) => `<tr class="${v === 1 ? 'one' : ''}">${vars.map((_, i) => `<td>${(m >> (n - 1 - i)) & 1}</td>`).join('')}<td class="f" data-m="${m}" tabindex="0" role="button" aria-label="m${m} 輸出 ${v === 2 ? 'X' : v}，按下切換">${v === 2 ? 'X' : v}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="hint small">點「F」欄切換 0 → 1 → X。</p>`;
  const tw = $('#p-tt').querySelector<HTMLElement>('.tt-wrap');
  if (tw) tw.scrollTop = ttScroll;

  // 結果
  const resChanged = text !== lastText;
  lastText = text;
  $('#p-res').innerHTML = `
    <div class="card-head">${H('化簡結果')}
      <div class="actions">${basis}
        <button id="copy" class="btn">複製</button>
        <button class="btn" disabled title="之後會接本地 AI（Ollama）">AI 解說</button>
      </div>
    </div>
    <div class="result" aria-live="polite"><span class="fx">F =</span> <span class="expr${resChanged ? ' flash' : ''}">${simplifiedHtml}</span></div>
    <p class="meta">${n} 變數 · 最小項 Σm(${on.join(', ') || '—'})${dc.length ? ` · 任意項 d(${dc.join(', ')})` : ''}${isConst === null ? ` · ${res.cover.length} 個乘積項、${lits} 個字面量` : ''}</p>`;

  // 電路
  $('#p-circ').innerHTML = `
    <div class="card-head">${H('邏輯閘電路')}${basis}</div>
    <div class="circuit-wrap ${play ? 'play' : ''}">${renderCircuit(res.cover, vars, isConst)}</div>`;

  lastSource = src;
  if (focus) {
    const el = $(focus.sel).querySelector<HTMLElement>(`[data-m="${focus.m}"]`);
    el?.focus({ preventScroll: true });
    el?.classList.add('pop');
  }

  $('#copy')?.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    try { await navigator.clipboard.writeText(`F = ${text}`); b.textContent = '已複製'; } catch { b.textContent = '複製失敗'; }
    setTimeout(() => (b.textContent = '複製'), 1200);
  });
}

function cycleCell(m: number, from: Exclude<Source, 'expr'>) {
  state.values[m] = (state.values[m] + 1) % 3; // 0 → 1 → X → 0
  state.source = from;
  state.error = '';
  renderAll({ sel: from === 'map' ? '#p-map' : '#p-tt', m: String(m) });
}

function bind() {
  let timer = 0;
  $<HTMLInputElement>('#expr').addEventListener('input', (e) => {
    state.expr = (e.target as HTMLInputElement).value;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!state.expr.trim()) { state.error = ''; renderAll(); return; }
      applyExpr();
      renderAll();
    }, 100);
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
      renderAll();
    }),
  );
  document.querySelectorAll<HTMLElement>('.seg button').forEach((b) =>
    b.addEventListener('click', () => {
      const n = +b.dataset.n!;
      state.vars = letters(n);
      state.values = new Array(1 << n).fill(0);
      state.source = 'map';
      state.error = '';
      renderAll();
    }),
  );
  const hit = (e: Event) => {
    const t = e.target as Element;
    const c = t.closest<HTMLElement>('#p-map .cell');
    if (c) return { m: +c.dataset.m!, from: 'map' as const };
    const f = t.closest<HTMLElement>('#p-tt td.f');
    if (f) return { m: +f.dataset.m!, from: 'table' as const };
    return null;
  };
  const main = $('.main');
  main.addEventListener('click', (e) => { const h = hit(e); if (h) cycleCell(h.m, h.from); });
  main.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    const h = hit(e);
    if (h && (k === 'Enter' || k === ' ')) { e.preventDefault(); cycleCell(h.m, h.from); }
  });
}

shell();
applyLayout(loadLayout());
initDrag();
applyExpr();
bind();
renderAll();
document.body.classList.add('intro');
setTimeout(() => document.body.classList.remove('intro'), 1100);
