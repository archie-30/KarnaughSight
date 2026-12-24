import './style.css';
import { countLiterals, ParseError, parse, toTruthTable } from './logic/parser';
import { coverToString, literalCount, minimize, termLiterals, type Implicant } from './logic/qm';
import { renderKmap, GROUP_COLORS } from './ui/kmapView';
import { renderCircuit } from './ui/circuitView';
import { renderGateLegend } from './ui/gateLegend';
import { renderProcess } from './ui/processView';
import { initBreadboard } from './ui/breadboardView';
import { download, exportPng } from './ui/exportImage';
import { rollText } from './ui/rollText';
import { AI_ICON as ICON_AI, cancelSwitch, modelBusy, modelChoice, openAi, switchModel, type ModelChoice } from './ai/aiPanel';
import { circuitPrompt, FALLBACK, simplifyPrompt } from './ai/prompts';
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
const ICON_GEAR = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M6.9 1.6h2.2l.4 1.8 1.2.7 1.7-.6 1.1 1.9-1.3 1.2v1.4l1.3 1.2-1.1 1.9-1.7-.6-1.2.7-.4 1.8H6.9l-.4-1.8-1.2-.7-1.7.6-1.1-1.9 1.3-1.2V7.4L2.5 6.2l1.1-1.9 1.7.6 1.2-.7z"/><circle cx="8" cy="8" r="2"/></svg>';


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
    <nav class="nav" aria-label="功能">
      <button class="nav-item active" id="nav-main" aria-current="page"><span class="nav-ic">▦</span>化簡與電路</button>
      <button class="nav-item" id="nav-wire" title="麵包板接線：放 IC、拉跳線，反推真值表"><span class="nav-ic">⌁</span>接線工作區</button>
      <button class="nav-item" disabled title="階段 5：本地 AI 讀圖"><span class="nav-ic">◎</span>電路圖辨識<small>即將推出</small></button>
      <span class="nav-ink" aria-hidden="true"></span>
    </nav>
    <span class="chip ver" title="目前版本">v${__APP_VERSION__}</span>
    <button id="reset-layout" class="btn" title="把所有區塊放回預設位置">恢復預設版面</button>
    <button id="reset-wire" class="btn" title="右欄寬度回預設，畫面縮放到看得到全部" hidden>恢復預設版面</button>
    <button id="undo" class="icon-btn" title="上一步（Ctrl+Z）" aria-label="上一步" disabled>${ICON_UNDO}</button>
    <button id="redo" class="icon-btn" title="下一步（Ctrl+Y）" aria-label="下一步" disabled>${ICON_REDO}</button>
    <div class="tb-menu-wrap">
      <button id="file-btn" class="icon-btn" title="設定：AI 模型、匯出圖片、儲存或開啟專案" aria-label="設定" aria-haspopup="menu" aria-expanded="false">${ICON_GEAR}</button>
      <div class="tb-menu" id="file-menu" role="menu">
        <span class="tb-menu-h">AI 模型</span>
        <button role="menuitemradio" data-model="fast" aria-checked="true">E4B<small>快速，預設</small></button>
        <button role="menuitemradio" data-model="detail" aria-checked="false">26B<small>較準確，較慢</small></button>
        <div class="tb-menu-strow"><span class="tb-menu-st" id="model-st" aria-live="polite"></span><button class="tb-menu-x" id="model-cancel" type="button">取消</button></div>
        <span class="tb-menu-sep"></span>
        <button role="menuitem" data-act="png">匯出圖片<small id="png-sub">目前頁面</small></button>
        <span class="tb-menu-sep"></span>
        <button role="menuitem" data-act="save">儲存專案檔</button>
        <button role="menuitem" data-act="open">開啟專案檔…</button>
      </div>
      <input type="file" id="file-in" accept=".json,application/json" hidden>
    </div>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <div class="body">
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
            <div class="msg-slot"><p id="err" class="err" role="alert"></p><div id="simp" class="simp" aria-live="polite"></div></div>
            <div class="row">
              <span class="hint">範例</span>
              ${EXAMPLES.map((e) => `<button class="chip btn-chip" data-ex="${esc(e)}">${esc(e)}</button>`).join('')}
            </div>
          </section>
          <section class="card panel reveal" id="p-map" style="--d:1">
            <div class="card-head">${H('卡諾圖')}<div class="actions"><button class="diff-chip" id="diff-chip" hidden title="清除標記">和接線不同：<b></b> 格<span aria-hidden="true">✕</span></button><span class="badge" id="b-map"></span></div></div>
            <div class="map-tools">
              <span class="hint">變數數量</span>
              <div class="seg" id="seg" role="group" aria-label="變數數量"><span class="seg-thumb" aria-hidden="true"></span>
                ${[2, 3, 4, 5].map((n) => `<button data-n="${n}">${n}</button>`).join('')}
              </div>
              <span id="seg-hint" class="seg-hint" aria-live="polite"></span>
              <button id="clear-map" class="btn subtle" title="把所有格子清成 0">全部清 0</button>
              <button id="fill-map" class="btn subtle" title="把所有格子設成 1">全部設 1</button>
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
let procHtml = ''; // 目前的化簡過程內容（按「化簡過程」時在彈窗裡顯示）

/** 彈窗：淡入＋0.96 放大進場，Esc、點背景或右上 × 關閉 */
function openModal(title: string, html: string, bodyClass = '') {
  let dlg = document.querySelector<HTMLDialogElement>('#modal');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'modal';
    dlg.className = 'modal';
    document.body.appendChild(dlg);
    const d = dlg;
    const close = () => { d.classList.remove('in'); window.setTimeout(() => { d.close(); document.documentElement.classList.remove('modal-open'); }, reduced() ? 0 : 180); };
    d.addEventListener('click', (e) => { if (e.target === d || (e.target as Element).closest('.modal-x')) close(); });
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  }
  dlg.innerHTML = `<div class="modal-card"><div class="modal-head"><h2>${title}</h2><button class="icon-btn modal-x" aria-label="關閉">${ICON_CLEAR}</button></div><div class="modal-body ${bodyClass}">${html}</div></div>`;
  document.documentElement.classList.add('modal-open'); // 彈窗開著時背景不跟著滾
  dlg.showModal();
  void dlg.offsetWidth;
  dlg.classList.add('in');
  return dlg;
}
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
/** 目前顯示的頁面：0 化簡與電路、1 接線工作區；標題列的上一步／下一步作用在目前頁面 */
let view: 0 | 1 = 0;
let wireHist = { u: false, r: false };
type WireApi = { undo: () => void; redo: () => void; syncHist: () => void; exportImage: () => Promise<void>; getBoard: () => unknown; loadBoard: (b: never) => void };
let wireApi: WireApi | null = null;
let toastT = 0;
function toast(t: string, err = false) {
  const el = $('#toast');
  el.textContent = t;
  el.classList.toggle('err', err);
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = window.setTimeout(() => el.classList.remove('on'), 2400);
}
/** 接線頁送來的「和接線不同」的格子；主畫面的函數一改就自動清掉 */
let diffMarks: { ms: Set<number>; sig: string } | null = null;
const valSig = () => `${state.vars.length}|${state.values.join('')}`;
function applyDiff() {
  if (diffMarks && diffMarks.sig !== valSig()) diffMarks = null;
  document.querySelectorAll<SVGGElement>('#kmap-body .cell').forEach((g) => g.classList.toggle('diff', !!diffMarks?.ms.has(+g.dataset.m!)));
  const chip = document.querySelector<HTMLElement>('#diff-chip');
  if (!chip) return;
  chip.hidden = !diffMarks;
  if (diffMarks) chip.querySelector('b')!.textContent = String(diffMarks.ms.size);
}
const ICON_BOARD = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2 3.5h12v9H2zm1.2 1.2v6.6h9.6V4.7zM4.5 6h1.2v1.2H4.5zm2.3 0H8v1.2H6.8zm2.3 0h1.2v1.2H9.1zm2.3 0h1.2v1.2h-1.2zM4.5 8.8h1.2V10H4.5zm2.3 0H8V10H6.8zm2.3 0h1.2V10H9.1zm2.3 0h1.2V10h-1.2z"/></svg>';
function syncHistBtns() {
  $<HTMLButtonElement>('#undo').disabled = view === 1 ? !wireHist.u : hpos <= 0;
  $<HTMLButtonElement>('#redo').disabled = view === 1 ? !wireHist.r : hpos >= hist.length - 1;
}
function histStep(d: -1 | 1) {
  if (view === 1) { if (d < 0) wireApi?.undo(); else wireApi?.redo(); }
  else goHist(d);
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
      ? `<span>可再化簡：<b class="mono">${esc(text)}</b>（字面量 ${typed} → ${best}）</span><button id="use-simp" class="btn subtle">改用最簡式</button><button class="btn subtle proc-open" aria-haspopup="dialog">查看化簡過程</button>`
      : `<span class="ok-t">已是最簡</span><button class="btn subtle proc-open" aria-haspopup="dialog">查看化簡過程</button>`;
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
    applyDiff();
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
        window.setTimeout(() => oldWrap.remove(), 340);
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
          <button class="btn ai-btn" id="ai-simp" ${isConst !== null ? 'disabled title="F 是常數，沒有需要解說的化簡"' : 'title="用你電腦上的本地 AI（Ollama）白話解釋化簡結果"'}>${ICON_AI}<span>AI 解說</span></button>
        </div>
      </div>
      <div class="result" aria-live="polite"><span class="fx">F =</span> <span class="expr${resChanged ? ' flash' : ''}">${simplifiedHtml}</span></div>
      <div class="proc">
        <button class="btn subtle proc-open" aria-haspopup="dialog">查看化簡過程</button>
      </div>`;
    procHtml = renderProcess(vars, values, `<span class="expr">${simplifiedHtml}</span>`);
  };
  if (lastN) batch([mapId, '#p-tt', '#p-res'], apply); else apply();

  // 電路：等卡諾圖靜止一小段時間才更新（避免連點時一直在動），更新時下方區塊平滑讓位
  const circ = () => {
    const sig = `${n}|${text}`;
    const play = sig !== lastSig;
    lastSig = sig;
    const draw = () => {
      $('#p-circ').innerHTML = `
        <div class="card-head">${H('邏輯閘電路')}<div class="actions">${basis}<button class="btn" id="to-board" ${isConst !== null ? 'disabled title="F 是常數，不需要接電路"' : 'title="用 74HC 晶片在麵包板上自動擺好、接好線"'}>${ICON_BOARD}<span>放到麵包板</span></button><button class="btn ai-btn" id="ai-circ" ${isConst !== null ? 'disabled title="F 是常數，不需要電路"' : 'title="用本地 AI 解釋電路為什麼這樣接"'}>${ICON_AI}<span>AI 解說</span></button><button class="icon-btn" id="gate-help" aria-haspopup="dialog" title="邏輯閘圖示說明" aria-label="邏輯閘圖示說明">${ICON_INFO}</button></div></div>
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
  // 括號自動配對：打「(」自動補「)」（有選字就把選字包起來）；在「)」前面打「)」只跳過；刪「(」時一起刪掉緊接的「)」
  $<HTMLInputElement>('#expr').addEventListener('keydown', (e) => {
    const el = e.currentTarget as HTMLInputElement, k = e.key;
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = el.selectionStart ?? 0, z = el.selectionEnd ?? a, v = el.value;
    const put = (text: string, caretA: number, caretZ = caretA) => {
      e.preventDefault();
      el.value = text;
      el.setSelectionRange(caretA, caretZ);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (k === '(') put(`${v.slice(0, a)}(${v.slice(a, z)})${v.slice(z)}`, a + 1, z + 1);
    else if (k === ')' && a === z && v[a] === ')') { e.preventDefault(); el.setSelectionRange(a + 1, a + 1); }
    else if (k === 'Backspace' && a === z && a > 0 && v[a - 1] === '(' && v[a] === ')') put(v.slice(0, a - 1) + v.slice(a + 1), a - 1);
  });
  // AI 解說：只把程式算好的結果交給本地 AI
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('#ai-simp, #ai-circ');
    if (!b || b.disabled || !state.vars.length) return;
    const { vars, values } = state;
    const res = minimize(values, vars.length);
    const expr = coverToString(res.cover, vars, values);
    // 每個入口一段對話；sig＝題目（變數與函數值），題目改過時對話裡會提示可解說新題目
    const sig = `${vars.join('')}:${values.join('')}`;
    if (b.id === 'ai-simp') openAi('simp', sig, '化簡結果', `請解說化簡結果：F = ${expr}`, () => simplifyPrompt(vars, values, expr, false), FALLBACK.simp);
    else openAi('circ', sig, '邏輯閘電路', `請解說這個電路：F = ${expr}`, () => circuitPrompt(vars, res.cover, expr, false), FALLBACK.circ);
  });
  for (const id of ['#p-expr', '#p-res']) $(id).addEventListener('click', (e) => { if ((e.target as Element).closest('.proc-open')) openProc(); });
  function openProc() {
    const dlg = openModal('化簡過程', procHtml, 'proc-body');
    // 內容一行一行依序出現
    const pb = dlg.querySelector<HTMLElement>('.proc-body')!;
    pb.querySelectorAll<HTMLElement>('.step-no, h3, .eq, .round-t, .lead-p, .result, p').forEach((el, i) => el.style.setProperty('--k', String(Math.min(i, 24))));
    void pb.offsetWidth;
    pb.classList.add('show');
  }
  $('#p-circ').addEventListener('click', (e) => {
    if (!(e.target as Element).closest('#gate-help')) return;
    openModal('邏輯閘圖示說明', renderGateLegend(), 'gate-body');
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
  $('#undo').addEventListener('click', () => histStep(-1));
  $('#redo').addEventListener('click', () => histStep(1));
  addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || (e.target as Element).closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); histStep(e.shiftKey ? 1 : -1); }
    else if (k === 'y') { e.preventDefault(); histStep(1); }
  });
  const setAll = (v: number) => () => {
    state.values = state.values.map(() => v);
    state.source = 'map';
    state.error = '';
    renderAll();
  };
  $('#clear-map').addEventListener('click', setAll(0));
  $('#fill-map').addEventListener('click', setAll(1));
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
  // 分頁底線：一條墨水線滑到目前分頁
  const ink = $<HTMLElement>('.nav-ink');
  const placeInk = (anim: boolean) => {
    const a = document.querySelector<HTMLElement>('.nav-item.active')!;
    ink.classList.toggle('no-anim', !anim || reduced());
    ink.style.setProperty('--x', `${a.offsetLeft + 14}px`);
    ink.style.setProperty('--w', `${a.offsetWidth - 28}px`);
  };
  const show = (i: 0 | 1) => {
    const prev = view;
    views.forEach(([nav, v], j) => {
      const el = $(v);
      const btn = document.querySelector(nav)!;
      btn.classList.toggle('active', j === i);
      if (j === i) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
      if (j === i) {
        el.hidden = false;
        el.classList.remove('view-in', 'from-r', 'from-l'); void el.offsetWidth;
        if (!reduced() && prev !== i) el.classList.add('view-in', i > prev ? 'from-r' : 'from-l');
      } else el.hidden = true;
    });
    placeInk(true);
    $('#reset-layout').hidden = i === 1;
    $('#reset-wire').hidden = i === 0;
    view = i;
    if (i === 0) syncSeg(state.vars.length, true);
    else wireApi?.syncHist();
    syncHistBtns();
  };
  const ws = initBreadboard($('#view-wire'), {
    reduced,
    histChanged: (u, r) => { wireHist = { u, r }; if (view === 1) syncHistBtns(); },
    getMain: () => ({ vars: state.vars, values: state.values }),
    markDiff: (ms: number[]) => {
      diffMarks = { ms: new Set(ms), sig: valSig() };
      show(0);
      applyDiff();
      document.querySelector('#p-map')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'nearest' });
    },
    sendExpr: (expr: string) => {
      state.expr = expr;
      $<HTMLInputElement>('#expr').value = expr;
      applyExpr();
      show(0);
      renderAll();
    },
  });
  wireApi = ws;
  $('#reset-wire').addEventListener('click', () => ws.resetLayout());
  // 「放到麵包板」：先切到接線頁，下一格再排線（排線可能要零點幾秒，先讓畫面換過去）
  document.addEventListener('click', (e) => {
    if ((e.target as Element).closest?.('#diff-chip')) { diffMarks = null; applyDiff(); return; }
    if (!(e.target as Element).closest?.('#to-board')) return;
    const n = state.vars.length;
    const terms = minimize(state.values, n).cover.map((p) => termLiterals(p, n));
    show(1); ws.refresh();
    ws.place(n, terms);
  });
  // ---- 檔案選單：匯出圖片、儲存／開啟專案檔（只在按下時才讀寫，不自動保存） ----
  const fileBtn = $<HTMLButtonElement>('#file-btn'), fileMenu = $('#file-menu'), fileIn = $<HTMLInputElement>('#file-in');
  const modelSt = $('#model-st');
  const paintModel = () => fileMenu.querySelectorAll<HTMLElement>('[data-model]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.model === modelChoice())));
  const setMenu = (on: boolean) => {
    if (!on && modelSt.dataset.busy) return; // 切換模型中，選單留著顯示進度
    fileMenu.classList.toggle('open', on); fileBtn.setAttribute('aria-expanded', String(on));
    if (on) { $('#png-sub').textContent = view === 1 ? '麵包板' : '邏輯閘電路'; paintModel(); modelSt.textContent = modelBusy() ? 'AI 回覆中，完成後才能切換模型' : ''; }
  };
  fileMenu.addEventListener('click', async (e) => {
    const mb = (e.target as Element).closest<HTMLElement>('[data-model]');
    if (!mb) return;
    e.stopPropagation();
    const to = mb.dataset.model as ModelChoice;
    if (to === modelChoice() || modelSt.dataset.busy) return;
    if (modelBusy()) { modelSt.textContent = 'AI 正在回覆，等它完成或按「停止」後再切換'; modelSt.classList.add('warn'); return; }
    modelSt.classList.remove('warn');
    modelSt.dataset.busy = '1';
    fileMenu.classList.add('busy');
    // 載入新模型時才能取消（關閉舊模型那段很快，不給取消）
    const r = await switchModel(to, (t) => { if (t) modelSt.textContent = t; fileMenu.classList.toggle('can-x', t.startsWith('正在載入')); });
    fileMenu.classList.remove('can-x');
    delete modelSt.dataset.busy;
    fileMenu.classList.remove('busy');
    paintModel();
    modelSt.textContent = r.msg;
    modelSt.classList.toggle('warn', !r.ok);
    if (r.msg) toast(r.msg, !r.ok);
  });
  $('#model-cancel').addEventListener('click', (e) => { e.stopPropagation(); cancelSwitch(); fileMenu.classList.remove('can-x'); });
  fileBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(!fileMenu.classList.contains('open')); });
  document.addEventListener('click', (e) => { if (!(e.target as Element).closest('.tb-menu-wrap')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  fileMenu.addEventListener('click', async (e) => {
    const act = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    setMenu(false);
    try {
      if (act === 'png') {
        if (view === 1) await ws.exportImage();
        else {
          const svg = document.querySelector<SVGSVGElement>('#p-circ svg.circuit');
          if (!svg) { toast('目前沒有電路可以匯出', true); return; }
          await exportPng(svg, '卡諾視界-邏輯閘電路.png');
          toast('已匯出邏輯閘電路圖片');
        }
      } else if (act === 'save') {
        const data = { app: 'KarnaughSight', format: 1, version: __APP_VERSION__, main: { expr: state.expr, vars: state.vars, values: state.values, source: state.source }, board: ws.getBoard() };
        download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), '卡諾視界專案.json');
        toast('已儲存專案檔');
      } else if (act === 'open') { fileIn.value = ''; fileIn.click(); }
    } catch (err) { toast(`失敗：${(err as Error).message}`, true); }
  });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d?.app !== 'KarnaughSight' || !d.main || !Array.isArray(d.main.values)) throw new Error('這不是卡諾視界的專案檔');
      state.expr = String(d.main.expr ?? ''); state.vars = [...d.main.vars]; state.values = [...d.main.values]; state.source = d.main.source ?? 'expr'; state.error = '';
      $<HTMLInputElement>('#expr').value = state.expr;
      pendingAnim = true; renderAll(); pendingAnim = false;
      record();
      if (d.board) ws.loadBoard(d.board as never);
      toast(`已開啟「${f.name}」`);
    } catch (err) { toast(`開不了：${(err as Error).message}`, true); }
  });
  placeInk(false);
  addEventListener('resize', () => placeInk(false));
  document.fonts?.ready.then(() => placeInk(false));
  $('#nav-main').addEventListener('click', () => show(0));
  $('#nav-wire').addEventListener('click', () => { show(1); ws.refresh(); });
}
applyLayout(loadLayout());
initDrag();
applyExpr();
bind();
renderAll();
document.body.classList.add('intro');
setTimeout(() => document.body.classList.remove('intro'), 500);
