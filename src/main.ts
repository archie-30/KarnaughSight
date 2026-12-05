import './style.css';
import { countLiterals, ParseError, parse, toTruthTable } from './logic/parser';
import { coverToString, literalCount, minimize, termLiterals, type Implicant } from './logic/qm';
import { renderKmap, GROUP_COLORS } from './ui/kmapView';
import { renderCircuit } from './ui/circuitView';
import { renderGateLegend } from './ui/gateLegend';
import { renderProcess } from './ui/processView';
import { initBreadboard } from './ui/breadboardView';
import { rollText } from './ui/rollText';
import { layoutFor } from './logic/kmap';
import { applyLayout, DUR_SMOOTH, EASE_SMOOTH, initDrag, loadLayout, reduced } from './ui/dragLayout';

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

const state: State = { expr: '1', vars: [], values: [], source: 'expr', error: '' };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const ICON_CLEAR = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M3.4 2.3 8 6.9l4.6-4.6 1.1 1.1L9.1 8l4.6 4.6-1.1 1.1L8 9.1l-4.6 4.6-1.1-1.1L6.9 8 2.3 3.4z"/></svg>';
const ICON_ENTER = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8.1 3.3 12.8 8l-4.7 4.7-.8-.8 3.3-3.4H2.5V7.5h8.1L7.3 4.1z"/></svg>';
const ICON_INFO = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm0 1a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Zm-.5 4.5h1v4.5h-1V7Zm.5-2.7a.7.7 0 1 1 0 1.4.7.7 0 0 1 0-1.4Z"/></svg>';
const ICON_UNDO = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6.3 2.8 2.1 7l4.2 4.2.9-.9L4.9 8H10a2.6 2.6 0 0 1 0 5.2H7v1.3h3A3.9 3.9 0 0 0 10 6.7H4.9l2.3-2.3z"/></svg>';
const ICON_REDO = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m9.7 2.8 4.2 4.2-4.2 4.2-.9-.9L11.1 8H6a2.6 2.6 0 0 0 0 5.2h3v1.3H6A3.9 3.9 0 0 1 6 6.7h5.1L8.8 4.4z"/></svg>';
const ICON_CHEV = '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M4.2 5.8 8 9.6l3.8-3.8.9.9L8 11.4 3.3 6.7z"/></svg>';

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
    <button id="undo" class="icon-btn" title="上一步（Ctrl+Z）" aria-label="上一步" disabled>${ICON_UNDO}</button>
    <button id="redo" class="icon-btn" title="下一步（Ctrl+Y）" aria-label="下一步" disabled>${ICON_REDO}</button>
  </div>
  <div class="body">
    <nav class="nav" aria-label="功能">
      <button class="nav-item active" id="nav-main" aria-current="page"><span class="nav-ic">▦</span>化簡與電路</button>
      <button class="nav-item" id="nav-wire" title="麵包板接線：放 IC、拉跳線，反推真值表"><span class="nav-ic">⌁</span>接線工作區</button>
      <button class="nav-item" disabled title="階段 5：本地 AI 讀圖"><span class="nav-ic">◎</span>電路圖辨識<small>即將推出</small></button>
    </nav>
    <main class="main">
      <div class="cols">
        <div class="col">
          <section class="card panel reveal" id="p-expr" style="--d:0">
            <div class="card-head">${H('布林式')}<span class="badge" id="b-expr"></span></div>
            <div class="field">
              <input id="expr" type="text" spellcheck="false" autocomplete="off" aria-label="布林式" value="${esc(state.expr)}" placeholder="輸入布林式" />
              <button id="apply-expr" class="icon-btn" title="以布林式為準（Enter）" aria-label="以布林式為準">${ICON_ENTER}</button>
              <button id="clear" class="icon-btn" title="清除" aria-label="清除布林式">${ICON_CLEAR}</button>
            </div>
            <p id="err" class="err" role="alert"></p>
            <div id="simp" class="simp" aria-live="polite"></div>
            <div class="row">
              <span class="hint">範例</span>
              ${EXAMPLES.map((e) => `<button class="chip btn-chip" data-ex="${esc(e)}">${esc(e)}</button>`).join('')}
            </div>
          </section>
          <section class="card panel reveal" id="p-map" style="--d:1">
            <div class="card-head">${H('卡諾圖')}<span class="badge" id="b-map"></span></div>
            <div class="map-tools">
              <span class="hint">變數數量</span>
              <div class="seg" id="seg" role="group" aria-label="變數數量"><span class="seg-thumb" aria-hidden="true"></span>
                ${[2, 3, 4, 5].map((n) => `<button data-n="${n}">${n}</button>`).join('')}
              </div>
              <span id="seg-hint" class="seg-hint" aria-live="polite"></span>
              <button id="clear-map" class="btn subtle" title="把所有格子清成 0">全部清 0</button>
            </div>
            <div class="legend" id="legend"></div>
            <div id="kmap-body"></div>
          </section>
          <section class="card panel reveal" id="p-tt" style="--d:2"></section>
        </div>
        <div class="col">
          <section class="card panel reveal" id="p-res" style="--d:1"></section>
          <section class="card panel reveal" id="p-circ" style="--d:2"></section>
        </div>
      </div>
      <footer class="foot">KarnaughSight v${__APP_VERSION__}</footer>
    </main>
    <main class="main" id="view-wire" hidden></main>
  </div>`;
}

let lastSig = '';
let lastN = 0;
let circTimer = 0;
let pendingAnim = false; // 範例切換：整張圖與真值表重新彈出
let gateOpen = false; // 邏輯閘圖示說明是否展開
let procOpen = false; // 「化簡過程」是否展開
const CIRC_DELAY = 500; // 卡諾圖靜止多久後才更新電路圖（毫秒）

/** 同一批 DOM 更新：被更新區塊的高度以彈簧動畫過渡；下方區塊因版面流動自然跟著位移，不另外做 FLIP（否則會重複位移而閃一下） */
function batch(ids: string[], mutate: () => void) {
  const els = ids.map((id) => $(id));
  const h0 = els.map((e) => e.offsetHeight);
  els.forEach((e) => e.getAnimations().forEach((a) => a.cancel()));
  mutate();
  if (reduced()) return;
  els.forEach((el, i) => {
    const h1 = el.offsetHeight;
    if (Math.abs(h1 - h0[i]) < 2) return;
    el.style.overflow = 'hidden';
    el.animate([{ height: `${h0[i]}px` }, { height: `${h1}px` }], { duration: DUR_SMOOTH, easing: EASE_SMOOTH }).finished
      .then(() => (el.style.overflow = ''), () => (el.style.overflow = ''));
  });
}

/** 變數數量切換器：滑動的選取塊 */
function syncSeg(n: number, instant: boolean) {
  const seg = $('#seg');
  const btn = seg.querySelector<HTMLElement>(`button[data-n="${n}"]`);
  if (!btn) return;
  seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  if (instant) seg.classList.add('no-anim');
  seg.style.setProperty('--x', `${btn.offsetLeft}px`);
  seg.style.setProperty('--w', `${btn.offsetWidth}px`);
  if (instant) { void seg.offsetWidth; seg.classList.remove('no-anim'); }
}
let lastSource: Source | '' = '';
let lastText = '';

function setBadge(el: HTMLElement, src: boolean, muted: string, fresh: boolean) {
  el.className = 'badge' + (src ? ' src' : ' sync') + (src && fresh ? ' fresh' : '');
  el.textContent = src ? '以此為準' : muted;
}

// 上一步／下一步：記錄每次有效的狀態
type Snap = { expr: string; vars: string[]; values: number[]; source: Source };
const hist: Snap[] = [];
let hpos = -1;
let hTime = 0;
let restoring = false;
function syncHistBtns() {
  $<HTMLButtonElement>('#undo').disabled = hpos <= 0;
  $<HTMLButtonElement>('#redo').disabled = hpos >= hist.length - 1;
}
function record() {
  const snap: Snap = { expr: state.expr, vars: [...state.vars], values: [...state.values], source: state.source };
  const cur = hist[hpos];
  if (cur && cur.expr === snap.expr && cur.source === snap.source && JSON.stringify(cur.values) === JSON.stringify(snap.values) && cur.vars.length === snap.vars.length) return;
  const now = Date.now();
  hist.length = hpos + 1; // 丟掉「下一步」的分支
  if (cur && cur.source === 'expr' && snap.source === 'expr' && now - hTime < 900) hist[hpos] = snap; // 連續打字合併成一步
  else { hist.push(snap); hpos++; }
  hTime = now;
  syncHistBtns();
}
function goHist(d: number) {
  const i = hpos + d;
  if (i < 0 || i >= hist.length) return;
  hpos = i;
  const sn = hist[i];
  state.expr = sn.expr; state.vars = [...sn.vars]; state.values = [...sn.values]; state.source = sn.source; state.error = '';
  $<HTMLInputElement>('#expr').value = sn.expr;
  restoring = true;
  pendingAnim = true;
  renderAll();
  pendingAnim = false;
  restoring = false;
  syncHistBtns();
}

/** 展開／收合：高度、透明度與位移同步過渡（開與關都有動畫） */
function expand(el: HTMLElement, open: boolean) {
  el.getAnimations().forEach((a) => a.cancel());
  if (reduced()) { el.hidden = !open; return; }
  if (open) el.hidden = false;
  const h = el.offsetHeight;
  const shut = { height: '0px', opacity: 0, transform: 'translateY(-10px)' };
  const full = { height: `${h}px`, opacity: 1, transform: 'none' };
  el.style.overflow = 'hidden';
  el.animate(open ? [shut, full] : [full, shut], { duration: DUR_SMOOTH, easing: EASE_SMOOTH }).finished.then(
    () => { el.style.overflow = ''; if (!open) el.hidden = true; },
    () => { el.style.overflow = ''; },
  );
}

function renderAll(focus?: { sel: string; m: string }) {
  $('#err').textContent = state.error;
  $('#expr').toggleAttribute('aria-invalid', !!state.error);
  const changedSrc = state.source !== lastSource;
  const src = state.source;
  setBadge($('#b-expr'), src === 'expr', '同步', changedSrc);
  $('#p-expr').classList.toggle('is-source', src === 'expr');
  if (!state.vars.length) return;

  const { vars, values } = state;
  const n = vars.length;
  const res = minimize(values, n);
  const text = coverToString(res.cover, vars, values);
  const on = values.flatMap((v, m) => (v === 1 ? [m] : []));
  const isConst: 0 | 1 | null = !on.length ? 0 : res.cover.length === 1 && termLiterals(res.cover[0], n).length === 0 ? 1 : null;
  // 從卡諾圖／真值表編輯時，把最簡式回填到布林式欄位
  if (src !== 'expr') {
    state.expr = text;
    $<HTMLInputElement>('#expr').value = text;
    $('#err').textContent = '';
  }
  if (!restoring && !state.error) record();
  // 布林式欄位下方：輸入的式子是否還能化簡
  const simp = $('#simp');
  const hasErr = !!state.error;
  if (src === 'expr' && !hasErr && state.expr.trim()) {
    let typed = 0;
    try { typed = countLiterals(parse(state.expr)); } catch { /* 已由錯誤提示處理 */ }
    const best = isConst !== null ? 0 : res.cover.reduce((s, p) => s + literalCount(p, n), 0);
    simp.innerHTML = typed > best
      ? `<span>可再化簡：<b class="mono">${esc(text)}</b>（字面量 ${typed} → ${best}）</span><button id="use-simp" class="btn subtle">改用最簡式</button>`
      : `<span class="ok-t">已是最簡</span>`;
  } else simp.innerHTML = '';
  const simplifiedHtml = isConst !== null
    ? String(isConst)
    : res.cover.map((p, i) => `<span class="term g${i % GROUP_COLORS}t">${termHtml(p, vars)}</span>`).join('<span class="plus"> + </span>');

  const badgeHtml = (key: Source, muted: string) =>
    `<span class="badge ${src === key ? 'src' + (changedSrc ? ' fresh' : '') : 'sync'}">${src === key ? '以此為準' : muted}</span>`;
  const basis = `<span class="badge">依據：${SRC_NAME[src]}</span>`;

  for (const [id, key] of [['p-map', 'map'], ['p-tt', 'table']] as const) $('#' + id).classList.toggle('is-source', src === key);
  $('#p-res').classList.remove('is-source');
  $('#p-circ').classList.remove('is-source');

  const nChanged = n !== lastN;
  const mapId = '#p-map';
  const apply = () => {
    // 卡諾圖
    setBadge($('#b-map'), src === 'map', '同步', changedSrc);
    $('#legend').innerHTML = res.cover.map((p, i) => `<span class="lg g${i % GROUP_COLORS}t"><i></i>${termHtml(p, vars)}</span>`).join('');
    const body = $('#kmap-body');
    const oldWrap = lastN > n && !pendingAnim ? (body.firstElementChild?.cloneNode(true) as HTMLElement | null) : null;
    body.innerHTML = renderKmap(vars, values, isConst === null ? res.cover : []);
    if (oldWrap) {
      // 變數減少：被拿掉的格子留在原位，縮小淡出後移除
      const nl = layoutFor(n), layers = n === 5 ? 2 : 1;
      oldWrap.classList.add('ghost');
      let any = false;
      oldWrap.querySelectorAll<SVGGElement>('.cell').forEach((g) => {
        if (+g.dataset.l! >= layers || +g.dataset.r! >= nl.rows || +g.dataset.c! >= nl.cols) { g.classList.add('gone'); any = true; }
      });
      if (any && !reduced()) {
        body.appendChild(oldWrap);
        window.setTimeout(() => oldWrap.remove(), 420);
      }
    }
    const wrap = body.firstElementChild as HTMLElement | null;
    if (wrap && lastN) {
      if (pendingAnim) wrap.classList.add('swap');
      else if (nChanged) {
        // 只讓比原圖新增的格子彈出
        const o = layoutFor(lastN), layers = lastN === 5 ? 2 : 1;
        wrap.classList.add('swap-new');
        wrap.querySelectorAll<SVGGElement>('.cell').forEach((g) => {
          if (+g.dataset.l! >= layers || +g.dataset.r! >= o.rows || +g.dataset.c! >= o.cols) g.classList.add('new');
        });
      }
    }
    syncSeg(n, !lastN);

    // 真值表（可編輯）
    const ttScroll = $('#p-tt').querySelector('.tt-wrap')?.scrollTop ?? 0;
    $('#p-tt').innerHTML = `
      <div class="card-head">${H('真值表')}${badgeHtml('table', '同步')}</div>
      <div class="tt-wrap"><table class="tt${pendingAnim && lastN ? ' swap' : ''}"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}<th>F</th></tr></thead><tbody>
      ${values.map((v, m) => `<tr class="${v === 1 ? 'one' : ''}" style="--k:${m}">${vars.map((_, i) => `<td>${(m >> (n - 1 - i)) & 1}</td>`).join('')}<td class="f" data-m="${m}" tabindex="0" role="button" aria-label="m${m} 輸出 ${v === 2 ? 'X' : v}，按下切換">${v === 2 ? 'X' : v}</td></tr>`).join('')}
      </tbody></table></div>`;
    const tw = $('#p-tt').querySelector<HTMLElement>('.tt-wrap');
    if (tw) tw.scrollTop = ttScroll;

    // 結果
    const resChanged = text !== lastText;
    lastText = text;
    $('#p-res').innerHTML = `
      <div class="card-head">${H('化簡結果')}
        <div class="actions">${basis}
          <button class="btn" disabled title="之後會接本地 AI（Ollama）">AI 解說</button>
        </div>
      </div>
      <div class="result" aria-live="polite"><span class="fx">F =</span> <span class="expr${resChanged ? ' flash' : ''}">${simplifiedHtml}</span></div>
      <div class="proc">
        <button class="proc-toggle" aria-expanded="${procOpen}" aria-controls="proc-body">${ICON_CHEV}<span>化簡過程</span></button>
        <div class="proc-body" id="proc-body" ${procOpen ? '' : 'hidden'}>${renderProcess(vars, values, `<span class="expr">${simplifiedHtml}</span>`)}</div>
      </div>`;
  };
  if (lastN) batch([mapId, '#p-tt', '#p-res'], apply); else apply();

  // 電路：等卡諾圖靜止一小段時間才更新（避免連點時一直在動），更新時下方區塊平滑讓位
  const circ = () => {
    const sig = `${n}|${text}`;
    const play = sig !== lastSig;
    lastSig = sig;
    const draw = () => {
      $('#p-circ').innerHTML = `
        <div class="card-head">${H('邏輯閘電路')}<div class="actions">${basis}<button class="icon-btn" id="gate-help" aria-expanded="${gateOpen}" aria-controls="gate-body" title="邏輯閘圖示說明" aria-label="邏輯閘圖示說明">${ICON_INFO}</button></div></div>
        <div class="gate-body" id="gate-body" ${gateOpen ? '' : 'hidden'}>${renderGateLegend()}</div>
        <div class="circuit-wrap ${play ? 'play' : ''}">${renderCircuit(res.cover, vars, isConst)}</div>`;
    };
    if (lastN) batch(['#p-circ'], draw); else draw();
  };
  clearTimeout(circTimer);
  if (!lastN) circ(); else circTimer = window.setTimeout(circ, CIRC_DELAY);
  lastN = n;

  lastSource = src;
  if (focus) {
    const el = $(focus.sel).querySelector<HTMLElement>(`[data-m="${focus.m}"]`);
    el?.focus({ preventScroll: true });
    el?.classList.add('pop');
  }

}

/** 切換變數數量並盡量保留原函數：增加變數 → 新變數不影響輸出；減少變數 → 取被去掉變數 = 0 的部分 */
function changeVars(n: number) {
  const old = state.vars.length;
  if (n === old) return;
  const k = Math.abs(n - old);
  state.values = Array.from({ length: 1 << n }, (_, m) => state.values[n > old ? m >> k : m << k]);
  state.vars = letters(n);
  state.source = 'map';
  state.error = '';
  renderAll();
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
  const commitExpr = () => {
    clearTimeout(timer);
    state.expr = $<HTMLInputElement>('#expr').value;
    if (state.expr.trim()) { applyExpr(); renderAll(); }
    $<HTMLInputElement>('#expr').focus();
  };
  $('#p-expr').addEventListener('click', (e) => {
    if (!(e.target as Element).closest('#use-simp')) return;
    const text = coverToString(minimize(state.values, state.vars.length).cover, state.vars, state.values);
    state.expr = text;
    rollText($<HTMLInputElement>('#expr'), text, reduced());
    applyExpr();
    renderAll();
  });
  $('#apply-expr').addEventListener('click', commitExpr);
  $('#expr').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); commitExpr(); } });
  $('#p-res').addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('.proc-toggle');
    if (!t) return;
    batch(['#p-res'], () => {
      procOpen = !procOpen;
      t.setAttribute('aria-expanded', String(procOpen));
      const pb = $('#proc-body');
      pb.classList.remove('show');
      pb.hidden = !procOpen;
      if (procOpen) {
        // 內容一行一行依序出現
        pb.querySelectorAll<HTMLElement>('.step-no, h3, .eq, .round-t, .lead-p, .result, p').forEach((el, i) => el.style.setProperty('--k', String(Math.min(i, 24))));
        void pb.offsetWidth;
        pb.classList.add('show');
      }
    });
  });
  $('#p-circ').addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('#gate-help');
    if (!t) return;
    gateOpen = !gateOpen;
    t.setAttribute('aria-expanded', String(gateOpen));
    expand($('#gate-body'), gateOpen);
  });
  $('#clear').addEventListener('click', () => {
    state.expr = '';
    const i = $<HTMLInputElement>('#expr');
    rollText(i, '', reduced());
    state.error = '';
    i.focus();
  });
  document.querySelectorAll<HTMLElement>('[data-ex]').forEach((b) =>
    b.addEventListener('click', () => {
      state.expr = b.dataset.ex!;
      rollText($<HTMLInputElement>('#expr'), state.expr, reduced());
      applyExpr();
      pendingAnim = true;
      renderAll();
      pendingAnim = false;
    }),
  );
  // 切換大小要連按兩次：第一下只提示，3 秒內沒再按同一顆或點了別處就取消
  let armed: HTMLElement | null = null;
  let armTimer = 0;
  const disarm = () => {
    armed?.classList.remove('armed');
    armed = null;
    clearTimeout(armTimer);
    $('#seg-hint').classList.remove('on');
  };
  document.querySelectorAll<HTMLElement>('#seg button').forEach((b) =>
    b.addEventListener('click', () => {
      const nn = +b.dataset.n!;
      if (nn === state.vars.length) { disarm(); return; }
      if (armed === b) { disarm(); changeVars(nn); return; }
      disarm();
      armed = b;
      b.classList.add('armed');
      const h = $('#seg-hint');
      h.textContent = `再按一次以切換成 ${nn} 個變數`;
      h.classList.add('on');
      armTimer = window.setTimeout(disarm, 3000);
    }),
  );
  document.addEventListener('click', (e) => {
    if (armed && (e.target as Element).closest('#seg button') !== armed) disarm();
  });
  $('#undo').addEventListener('click', () => goHist(-1));
  $('#redo').addEventListener('click', () => goHist(1));
  addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || (e.target as Element).closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); goHist(e.shiftKey ? 1 : -1); }
    else if (k === 'y') { e.preventDefault(); goHist(1); }
  });
  $('#clear-map').addEventListener('click', () => {
    state.values = state.values.map(() => 0);
    state.source = 'map';
    state.error = '';
    renderAll();
  });
  addEventListener('resize', () => syncSeg(state.vars.length, true));
  document.fonts?.ready.then(() => syncSeg(state.vars.length, true));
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
{
  // 兩個頁面切換：化簡與電路／接線工作區
  const views = [['#nav-main', '.main:not(#view-wire)'], ['#nav-wire', '#view-wire']] as const;
  const show = (i: 0 | 1) => {
    views.forEach(([nav, v], j) => {
      const el = $(v);
      document.querySelector(nav)!.classList.toggle('active', j === i);
      if (j === i) { el.hidden = false; el.classList.remove('view-in'); void el.offsetWidth; if (!reduced()) el.classList.add('view-in'); }
      else el.hidden = true;
    });
    $('#reset-layout').hidden = i === 1;
    if (i === 0) syncSeg(state.vars.length, true);
  };
  const ws = initBreadboard($('#view-wire'), {
    reduced,
    getMain: () => ({ vars: state.vars, values: state.values }),
    sendExpr: (expr: string) => {
      state.expr = expr;
      $<HTMLInputElement>('#expr').value = expr;
      applyExpr();
      show(0);
      renderAll();
    },
  });
  $('#nav-main').addEventListener('click', () => show(0));
  $('#nav-wire').addEventListener('click', () => { show(1); ws.refresh(); });
}
applyLayout(loadLayout());
initDrag();
applyExpr();
bind();
renderAll();
document.body.classList.add('intro');
setTimeout(() => document.body.classList.remove('intro'), 1100);
