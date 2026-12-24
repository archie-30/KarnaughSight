/**
 * AI 對話側欄（左側）：
 * - 三個「AI 解說」入口（化簡結果、邏輯閘電路、麵包板）各自保留一段對話；在別的入口問完再回來按，直接打開原本的對話，不重問。
 *   題目改過時仍打開原本的對話，最後面多一張「題目已變更」卡片，按「解說新題目」才重新解說。
 * - 可以追問；AI 回覆中不能送出新問題（可按停止）。
 * - 每次回覆後給 3 個建議問題。
 * - 啟動中在對話區播大動畫（B1 走線上電）；第一個字到了動畫退場，回覆邊生成邊顯示，底部有跟著輸出節奏推進的資料匯流排。
 * - 生成中可以先在輸入框打字，回覆完才能送出。
 * 對話只存在記憶體，重新整理就清空（不寫 localStorage）。
 */
import { chat, detect, unloadOnExit, FAST, DETAIL, isLoaded, loadedModels, pickModels, preload, unload, splitSuggest, toHtml, type ChatMsg, type Detect } from './ollama';

export const AI_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M7.2 1.5h1.6l.6 2.6a4 4 0 0 0 2.5 2.5l2.6.6v1.6l-2.6.6a4 4 0 0 0-2.5 2.5l-.6 2.6H7.2l-.6-2.6a4 4 0 0 0-2.5-2.5L1.5 8.8V7.2l2.6-.6a4 4 0 0 0 2.5-2.5z"/></svg>';
const X = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m4.1 3.2 3.9 3.9 3.9-3.9.9.9L8.9 8l3.9 3.9-.9.9L8 8.9l-3.9 3.9-.9-.9L7.1 8 3.2 4.1z"/></svg>';
const SEND = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2 2.5 14.5 8 2 13.5l1.6-5.5zm2.6 4.7-.8 2.6L10.6 8z"/></svg>';
const RESET = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 1 1-5.4 6.6l1.3-.3A4.2 4.2 0 1 0 5 4.8L6.6 6.4H2.4V2.2L4 3.8A5.5 5.5 0 0 1 8 2.5z"/></svg>';
const WRESET = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3v10M13.5 3v10M5 8h6M7 6 5 8l2 2M9 6l2 2-2 2"/></svg>';
const CMD = 'setx OLLAMA_ORIGINS "https://archie-30.github.io"';

interface Shown { role: 'user' | 'assistant'; text: string; err?: boolean; secs?: string }
/** 板上元件指向：refs＝這段對話可用的代號；onRef＝滑過文字時通知板子高亮；refresh＝追問時取最新的板子資料 */
export interface AiOpts { refs?: string[]; onRef?: (ids: string[] | null) => void; refresh?: () => { text: string; refs: string[] } }
interface Prob { sig: string; title: string; intro: string; build: () => ChatMsg[]; opts: AiOpts }
interface Conv { key: string; sig: string; title: string; intro: string; build: () => ChatMsg[]; fallback: string[]; msgs: ChatMsg[]; shown: Shown[]; suggest: string[]; opts: AiOpts; refs: Set<string>; lastLayout?: string; pend?: Prob; noteNew?: boolean }

const convs = new Map<string, Conv>();
let cur: Conv | null = null;
let gen: { conv: Conv; ac: AbortController; phase: 'boot' | 'gen'; t0: number; wait: 'warm' | 'load' | 'think'; chars: number; shown: boolean; think: number; t0w?: number } | null = null;
let found: Detect | null = null;
let model = FAST;
/* 模型設定：預設 E4B；可在右上「設定」換成 26B。筆電一次只跑一個模型，所以切換時先卸載舊的、再載入新的，期間不能提問 */
export type ModelChoice = 'fast' | 'detail';
let choice: ModelChoice = 'fast';
let switching = '';
export const modelChoice = () => choice;
export const modelBusy = () => !!gen || booting || !!stopping;
const locked = () => !!switching || !!stopping;
export const modelSwitching = () => !!switching;
/** 切換模型載入中按「取消」：停止載入並卸載新模型，維持原本的設定 */
let swAc: AbortController | null = null;
export const cancelSwitch = () => swAc?.abort();
export async function switchModel(to: ModelChoice, onState: (text: string) => void): Promise<{ ok: boolean; msg: string }> {
  if (gen || booting) return { ok: false, msg: 'AI 正在回覆，等它完成或按「停止」後再切換' };
  if (stopping) return { ok: false, msg: '正在停止載入，請稍等' };
  if (switching) return { ok: false, msg: '正在切換模型，請稍等' };
  if (to === choice) return { ok: true, msg: '' };
  const say = (t: string) => { switching = t; onState(t); if (el) { setState(t ? `<span class="ai-sw">${t}</span>` : ''); syncDock(); } };
  try {
    say('正在連線 Ollama…');
    const d = await detect();
    if (!d.ok) return { ok: false, msg: '連不到你電腦上的 Ollama，先打開 Ollama 再切換' };
    const m = pickModels(d.models);
    const target = to === 'detail' ? m.detail : m.fast;
    if (!target) return { ok: false, msg: `你電腦上沒有 ${to === 'detail' ? DETAIL : FAST}，請先用 ollama pull 下載` };
    // 先把其他已載入的模型全部卸載，確定都關掉了才載入新的，避免兩個同時佔用顯示卡
    for (const old of (await loadedModels()).filter((x) => x !== target)) { say(`正在關閉 ${old}…`); await unload(old); }
    say(`正在載入 ${target}（${to === 'detail' ? '26B 較大，約 30 秒～1 分鐘' : '約 10–30 秒'}）…`);
    swAc = new AbortController();
    used.add(target);
    const ok = await preload(target, swAc.signal);
    if (swAc.signal.aborted) {
      swAc = null;
      say(`正在停止載入 ${target}…`);
      await unload(target, 120000);
      return { ok: true, msg: `已取消，維持 ${choice === 'detail' ? '26B' : 'E4B'}` };
    }
    swAc = null;
    if (!ok) return { ok: false, msg: `載入 ${target} 失敗` };
    choice = to; model = target; found = d;
    if (el) q('#ai-model').textContent = model;
    return { ok: true, msg: `已切換到 ${target}` };
  } finally {
    swAc = null;
    say('');
    if (el?.classList.contains('in') && cur && !cur.shown.length) begin(cur);
  }
}
/* 這個網頁用過的模型：關掉網頁（或分頁）時請 Ollama 卸載，不佔記憶體 */
const used = new Set<string>();
addEventListener('pagehide', () => { if (used.size) unloadOnExit([...used]); });
let tick = 0;
let booting = false; // 偵測 Ollama 中（還沒開始生成）也不能提問
let bootAc: AbortController | null = null; // 偵測中按「停止」
let stopping = ''; // 載入中按了停止：正在請 Ollama 卸載模型，期間不能提問
let el: HTMLElement | null = null;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const q = <T extends Element>(s: string) => el!.querySelector(s) as T;

/** 側欄骨架只建一次 */
function ensure(): HTMLElement {
  if (el) return el;
  el = document.createElement('aside');
  el.className = 'ai-side';
  el.setAttribute('aria-label', 'AI 對話');
  el.innerHTML = `
    <div class="ai-head"><div class="ai-ht"><b id="ai-title">AI 解說</b><small id="ai-model"></small></div>
      <button class="icon-btn" id="ai-wreset" title="側欄寬度回預設" aria-label="側欄寬度回預設" hidden>${WRESET}</button>
      <button class="icon-btn" id="ai-reset" title="清除這段對話，重新解說" aria-label="重新解說">${RESET}</button>
      <button class="icon-btn" id="ai-close" title="關閉（Esc）" aria-label="關閉">${X}</button></div>
    <div class="ai-log" id="ai-log" aria-live="polite"></div>
    <div class="ai-dock">
      <div class="ai-state" id="ai-state"><span class="ai-st"></span></div>
      <div class="ai-sugg" id="ai-sugg"></div>
      <form class="ai-ask" id="ai-ask"><textarea id="ai-in" rows="1" placeholder="問 AI 關於這題的問題…" aria-label="輸入問題"></textarea>
        <button class="ai-send" id="ai-send" type="submit" title="送出（Enter）" aria-label="送出">${SEND}</button>
        <button class="btn subtle ai-stop" id="ai-stop" type="button" hidden>停止</button></form>
      <p class="ai-foot">由你電腦上的 Ollama 產生，僅供參考；化簡、電路、模擬以程式計算為準。</p>
    </div>
    <div class="ai-grip" id="ai-grip" role="separator" aria-orientation="vertical" aria-label="拖曳調整側欄寬度" tabindex="0" title="拖曳調整寬度（雙擊恢復預設）"></div>`;
  document.body.appendChild(el);
  q('#ai-close').addEventListener('click', close);
  // 側欄寬度：拖右緣調整，雙擊或按鈕恢復預設（不存起來）
  const grip = q<HTMLElement>('#ai-grip'), wr = q<HTMLButtonElement>('#ai-wreset');
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const sx = e.clientX, w0 = aiW;
    grip.setPointerCapture(e.pointerId);
    document.documentElement.classList.add('ai-sizing');
    const mv = (ev: PointerEvent) => setAiW(w0 + ev.clientX - sx, false);
    const up = () => { document.documentElement.classList.remove('ai-sizing'); grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => setAiW(AI_W, true));
  grip.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setAiW(aiW + (e.key === 'ArrowRight' ? 20 : -20), true); } });
  wr.addEventListener('click', () => setAiW(AI_W, true));
  q('#ai-reset').addEventListener('click', () => { if (cur) restart(cur); });
  q('#ai-log').addEventListener('click', (e) => { if ((e.target as Element).closest('#ai-renew') && cur) restart(cur); });
  q('#ai-stop').addEventListener('click', () => { if (gen) gen.ac.abort(); else bootAc?.abort(); });
  const inp = q<HTMLTextAreaElement>('#ai-in');
  // 輸入框隨內容長高，最多 5 行，超過才出現捲軸
  const grow = () => { inp.style.height = 'auto'; const max = 5 * 20 + 18; inp.style.height = `${Math.min(inp.scrollHeight + 2, max)}px`; inp.style.overflowY = inp.scrollHeight + 2 > max ? 'auto' : 'hidden'; };
  inp.addEventListener('input', () => { grow(); syncDock(); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); q<HTMLFormElement>('#ai-ask').requestSubmit(); } });
  q('#ai-ask').addEventListener('submit', (e) => { e.preventDefault(); const t = inp.value.trim(); if (!t || gen || locked() || !cur) return; inp.value = ''; grow(); ask(cur, t); });
  // 滑過有標記的文字：板上對應的零件／線高亮
  const log0 = q<HTMLElement>('#ai-log');
  let hovRef = '';
  log0.addEventListener('pointerover', (e) => {
    const r = (e.target as Element).closest<HTMLElement>('.ai-ref');
    const ids = r?.dataset.ref ?? '';
    if (ids === hovRef) return;
    log0.querySelectorAll('.ai-ref.on').forEach((x) => x.classList.remove('on'));
    hovRef = ids;
    if (r) r.classList.add('on');
    cur?.opts.onRef?.(ids ? ids.split(',') : null);
  });
  log0.addEventListener('pointerleave', () => { if (hovRef) { hovRef = ''; log0.querySelectorAll('.ai-ref.on').forEach((x) => x.classList.remove('on')); cur?.opts.onRef?.(null); } });
  q('#ai-sugg').addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLButtonElement>('[data-q]'); if (b && cur && !gen && !locked()) ask(cur, b.dataset.q!); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && el?.classList.contains('in') && !document.querySelector('dialog[open]')) close(); });
  return el;
}

const AI_W = 400;
let aiW = AI_W;
function setAiW(w: number, animate: boolean) {
  const max = Math.max(340, Math.min(760, innerWidth - 520));
  aiW = Math.round(Math.min(max, Math.max(320, w)));
  const root = document.documentElement;
  if (!animate) root.classList.add('ai-sizing');
  root.style.setProperty('--ai-w', `${aiW}px`);
  if (animate) root.classList.remove('ai-sizing');
  const wr = q<HTMLButtonElement>('#ai-wreset');
  const off = aiW !== AI_W;
  if (off && wr.hidden) { wr.hidden = false; if (!matchMedia('(prefers-reduced-motion: reduce)').matches) wr.animate([{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'cubic-bezier(0.1, 0.9, 0.2, 1)' }); }
  else if (!off && !wr.hidden) wr.hidden = true;
}

function close() {
  cur?.opts.onRef?.(null);
  el?.classList.remove('in');
  document.documentElement.classList.remove('ai-open');
}

/**
 * 打開某個入口的 AI 對話。key＝入口（simp／circ／board），每個入口只有一段對話：
 * 再按一次（中間去別的入口問過也一樣）→ 打開原本的對話，不重新問。
 * sig＝題目；題目跟對話開始時不同 → 對話照舊，最後面出現「題目已變更」卡片，由使用者決定要不要重新解說。
 * intro：顯示在對話裡的第一句（實際送給 AI 的是 build() 產生的完整資料）。
 */
export function openAi(key: string, sig: string, title: string, intro: string, build: () => ChatMsg[], fallback: string[], opts: AiOpts = {}) {
  ensure();
  let c = convs.get(key);
  const p: Prob = { sig, title, intro, build, opts };
  if (!c) { c = { key, sig, title, intro, build, fallback, msgs: [], shown: [], suggest: [], opts, refs: new Set(opts.refs ?? []), lastLayout: opts.refresh ? opts.refresh().text : undefined }; convs.set(key, c); }
  else if (!c.shown.length) adopt(c, p);
  else {
    if (opts.onRef) c.opts = { ...c.opts, onRef: opts.onRef };
    const was = c.pend?.sig;
    c.pend = sig === c.sig ? undefined : p;
    c.noteNew = !!c.pend && c.pend.sig !== was;
  }
  cur = c;
  q('#ai-title').textContent = title;
  document.documentElement.classList.add('ai-open');
  void el!.offsetWidth;
  el!.classList.add('in');
  render();
  if (!c.shown.length && !gen && !booting && !locked()) begin(c);
  else if (!gen) q<HTMLTextAreaElement>('#ai-in').focus({ preventScroll: true });
}

/** 換成新題目（對話清空） */
function adopt(c: Conv, p: Prob) {
  Object.assign(c, { sig: p.sig, title: p.title, intro: p.intro, build: p.build, opts: p.opts, refs: new Set(p.opts.refs ?? []), lastLayout: p.opts.refresh ? p.opts.refresh().text : undefined, pend: undefined, noteNew: false });
  c.msgs = []; c.shown = []; c.suggest = [];
}

/** 重新解說：有新題目就換成新題目，沒有就照原題重問 */
function restart(c: Conv) {
  if (gen || booting || locked()) return;
  if (c.pend) adopt(c, c.pend); else { c.msgs = []; c.shown = []; c.suggest = []; }
  if (cur === c) q('#ai-title').textContent = c.title;
  begin(c);
}

/** 第一次：偵測 Ollama → 送出題目資料 */
async function begin(c: Conv) {
  c.shown = [{ role: 'user', text: c.intro }];
  booting = true;
  bootConv = c;
  bootT0 = performance.now();
  render();
  startTick();
  const bac = (bootAc = new AbortController());
  const d = await detect(2500, bac.signal);
  bootAc = null;
  booting = false;
  // 偵測中按了停止：留下「已停止」，之後可按重新解說
  if (bac.signal.aborted) {
    c.shown.push({ role: 'assistant', text: '（已停止）' });
    reveal = c.shown[c.shown.length - 1];
    bootConv = null;
    if (cur === c) await leaveStage();
    finish();
    return;
  }
  found = d;
  // 偵測時切到別的入口：這段照樣繼續跑完（回來時就是完整的對話），輪到的那段等它結束再開始
  if (!found.ok) { c.shown = []; bootConv = null; if (cur === c) showHelp(found.reason); else next(); return; }
  const m = pickModels(found.models);
  if (!m.fast) { c.shown = []; bootConv = null; if (cur === c) showHelp('nomodel'); else next(); return; }
  model = choice === 'detail' && m.detail ? m.detail : m.fast;
  q('#ai-model').textContent = model;
  c.msgs = c.build();
  run(c);
}

function ask(c: Conv, text: string) {
  if (!found?.ok) { begin(c); return; }
  c.suggest = [];
  c.shown.push({ role: 'user', text });
  // 板子在對話之後改過：把最新的零件與接線一起附上（使用者看不到這段）
  let extra = '';
  if (c.opts.refresh) {
    const now = c.opts.refresh();
    if (now.text !== c.lastLayout) { c.lastLayout = now.text; c.refs = new Set(now.refs); extra = `\n\n（電路板已更新，最新的配置如下，代號以這份為準）\n${now.text}`; }
  }
  c.msgs.push({ role: 'user', content: text + extra });
  render();
  run(c);
}

async function run(c: Conv) {
  const ac = new AbortController();
  const t0 = performance.now();
  gen = { conv: c, ac, phase: 'boot', t0, wait: 'warm', chars: 0, shown: false, think: 0 };
  const me = gen;
  const reply: Shown = { role: 'assistant', text: '' };
  c.shown.push(reply);
  render();
  startTick();
  // 模型還沒載入（第一次用、或閒置被卸載）→ 啟動要 10–30 秒
  used.add(model);
  const loaded = await isLoaded(model);
  // 載入中：每 1.5 秒看一次 /api/ps，載好了就改顯示「讀取題目」，不會一直停在「載入中」
  let poll = 0;
  if (loaded === false) {
    me.wait = 'load';
    poll = window.setInterval(async () => { if (me.wait === 'load' && (await isLoaded(model))) { me.wait = 'warm'; me.t0w = performance.now(); } }, 1500);
  }
  try {
    await chat(model, c.msgs, (d) => {
      reply.text += d;
      me.chars = splitSuggest(reply.text).body.replace(/\s/g, '').length;
      if (me.phase === 'boot') { me.phase = 'gen'; startFlow(reply); void showReply(me); }
    }, ac.signal, (n) => { me.think += n; me.wait = 'think'; });
  } catch (e) {
    if (!ac.signal.aborted) {
      const msg = (e as Error).message || '';
      if (/fetch|network|load failed/i.test(msg)) { c.shown = c.shown.filter((s) => s !== reply); stopFlow(); finish(); showHelp('offline'); return; }
      reply.err = true;
      reply.text = `產生失敗：${msg}${/not found/i.test(msg) ? `\n這個模型還沒下載，可在 PowerShell 執行 \`ollama pull ${model}\`。` : ''}`;
    }
  }
  window.clearInterval(poll);
  // 文字照穩定的速度顯示完（收到的比顯示的快時會加速追上），再收尾
  if (!reply.err && !ac.signal.aborted) await drain(reply);
  stopFlow();
  if (!reply.err) {
    const { body, qs } = splitSuggest(reply.text);
    reply.text = body + (ac.signal.aborted ? (body ? '\n\n（已停止）' : '（已停止）') : '');
    reply.secs = ((performance.now() - t0) / 1000).toFixed(1);
    c.msgs.push({ role: 'assistant', content: body });
    c.suggest = (qs.length >= 2 ? qs : c.fallback).slice(0, 2);
  }
  // 還沒出字就結束（停止／出錯）：載入動畫照樣先退場，結果再淡入
  if (!me.shown) { reveal = reply; if (cur === c) await leaveStage(); }
  while (showing) await sleep(30);
  // 模型還在載入時按停止：斷線不會讓 Ollama 停下來，要請它把這次載入的模型卸載，確認卸掉才解鎖
  const halt = ac.signal.aborted && !me.chars && loaded === false;
  if (halt) { stopping = `正在停止載入 ${model}…`; setState(`<span class="ai-sw">${stopping}</span>`); }
  finish();
  if (halt) {
    await unload(model, 120000);
    stopping = '';
    if (el) { setState(''); syncDock(); }
    next();
  }
}

/** 第一個字到了：載入動畫等到停頓點退場，回覆框接著出現，之後邊生成邊顯示 */
let showing = false;
async function showReply(me: NonNullable<typeof gen>) {
  showing = true;
  const c = me.conv;
  if (cur === c) await leaveStage();
  me.shown = true;
  showing = false;
  if (gen !== me) return;
  if (cur === c) { revealNext = true; render(); }
}

function finish() {
  stopTick();
  gen = null;
  stopFlow();
  render();
  reveal = null;
  if (next()) return;
  if (el?.classList.contains('in')) q<HTMLTextAreaElement>('#ai-in').focus({ preventScroll: true });
}

/** 生成時切到了另一個還沒開始的對話 → 現在輪到它 */
function next() {
  if (cur && !cur.shown.length && el?.classList.contains('in') && !gen && !booting && !locked()) { begin(cur); return true; }
  if (cur) render();
  return false;
}

/* ───────── 動畫 ─────────
 * 載入中 B1：對話區的大動畫「走線上電」（訊號沿走線依序進晶片，腳一根根亮，核心通電，停頓後淡出；沒有任何旋轉）。
 * 生成中：文字邊生成邊顯示；回覆框底部是一條「資料匯流排」——每收到一段文字，就把它的位元從右邊推進一格，
 *   節奏跟著模型實際的輸出速度走（模型停頓它就停），旁邊是秒數與字數。
 * 進場 250ms 減速、退場 160ms 加速；載入動畫等到循環停頓點（最多 600ms）才退場，回覆框再逐行淡入。 */
const EASE_IN = 'cubic-bezier(0.1, 0.9, 0.2, 1)'; // 進場／減速
const EASE_OUT = 'cubic-bezier(0.9, 0.1, 1, 0.2)'; // 退場／加速
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** B1 走線上電：三條走線依序把訊號送進晶片 → 左腳亮 → 其餘腳一根根亮 → 核心通電 → 輸出線 → 停一下 → 一起淡出 */
const B1 = `<svg class="b1" viewBox="0 0 220 120" aria-hidden="true">
  <g class="base"><path d="M16 24H62V45H112M16 60H112M16 96H62V75H112"/><path d="M188 45H204M188 60H204M188 75H204"/></g>
  <g class="tm"><circle cx="16" cy="24" r="3"/><circle cx="16" cy="60" r="3"/><circle cx="16" cy="96" r="3"/></g>
  <g class="lit"><path class="tr" pathLength="100" d="M16 24H62V45H112"/><path class="tr" pathLength="100" d="M16 60H112"/><path class="tr" pathLength="100" d="M16 96H62V75H112"/>
    <path class="out" pathLength="100" d="M188 45H204"/><path class="out" pathLength="100" d="M188 60H204"/><path class="out" pathLength="100" d="M188 75H204"/></g>
  <g class="tmo"><circle cx="16" cy="24" r="3"/><circle cx="16" cy="60" r="3"/><circle cx="16" cy="96" r="3"/></g>
  <g class="pins">${[45, 60, 75].map((y) => `<path d="M112 ${y}H120"/>`).join('')}${[135, 150, 165].map((x) => `<path d="M${x} 30V22"/>`).join('')}${[45, 60, 75].map((y) => `<path d="M180 ${y}H188"/>`).join('')}${[165, 150, 135].map((x) => `<path d="M${x} 90V98"/>`).join('')}</g>
  <g class="pino">${[45, 60, 75].map((y) => `<path d="M112 ${y}H120"/>`).join('')}${[135, 150, 165].map((x) => `<path d="M${x} 30V22"/>`).join('')}${[45, 60, 75].map((y) => `<path d="M180 ${y}H188"/>`).join('')}${[165, 150, 135].map((x) => `<path d="M${x} 90V98"/>`).join('')}</g>
  <rect class="cbody" x="120" y="30" width="60" height="60" rx="6"/><rect class="core" x="134" y="44" width="32" height="32" rx="3"/>
  <text class="lbl" x="150" y="64">E4B</text></svg>`;
const T = 3600; // 一圈 3.6 秒：0–2.4s 上電、2.4–2.9s 停住、2.9–3.2s 淡出、3.2–3.6s 空白
function powerUp(svg: Element) {
  if (reduced()) { svg.classList.add('still'); return; }
  const cur = 'cubic-bezier(0.33, 0, 0.67, 1)';
  const run = (n: Element, at: number, dur: number, off: Keyframe, on: Keyframe, easing = cur) => n.animate([
    { ...off, opacity: 1, offset: 0 }, { ...off, opacity: 1, offset: at / T, easing }, { ...on, opacity: 1, offset: (at + dur) / T },
    { ...on, opacity: 1, offset: 2900 / T, easing: 'cubic-bezier(0.9, 0.1, 1, 0.2)' }, { ...on, opacity: 0, offset: 3200 / T }, { ...on, opacity: 0, offset: 1 },
  ], { duration: T, iterations: Infinity });
  const tr = svg.querySelectorAll('.tr'), tm = svg.querySelectorAll('.tmo circle'), pins = svg.querySelectorAll('.pino path'), outs = svg.querySelectorAll('.out');
  // 三條線錯開 350ms 出發，各走 550ms；到了就點亮對應的左腳
  tr.forEach((p, i) => {
    const at = 150 + i * 350;
    run(tm[i], at, 120, { fillOpacity: 0 }, { fillOpacity: 1 });
    run(p, at, 550, { strokeDashoffset: 100 }, { strokeDashoffset: 0 });
    run(pins[i], at + 550, 120, { strokeOpacity: 0 }, { strokeOpacity: 1 });
  });
  // 其餘 9 支腳順時針一根根亮（上 → 右 → 下），每根差 70ms
  for (let k = 3; k < 12; k++) run(pins[k], 1450 + (k - 3) * 70, 120, { strokeOpacity: 0 }, { strokeOpacity: 1 });
  // 核心通電（減速淡入）、輸出線往外走
  run(svg.querySelector('.core')!, 2100, 250, { fillOpacity: 0, transform: 'scale(.9)' }, { fillOpacity: 1, transform: 'none' }, 'cubic-bezier(0.1, 0.9, 0.2, 1)');
  outs.forEach((o, i) => run(o, 2250 + i * 60, 220, { strokeDashoffset: 100 }, { strokeDashoffset: 0 }));
}

const BOOT_TXT: Record<string, string[]> = {
  find: ['正在找你電腦上的 Ollama'],
  load: ['讀取模型檔', '載入至記憶體', '預熱模型'],
  warm: ['讀取題目', '準備回覆'],
  think: ['模型正在思考'],
};

let stage: HTMLElement | null = null;
let leaving = false;
let reveal: Shown | null = null;
let revealNext = false;
let phIdx = -1;
let bootConv: Conv | null = null;
let bootT0 = 0;

function startTick() { window.clearInterval(tick); tick = window.setInterval(paintState, 200); }
function stopTick() { window.clearInterval(tick); }

/** 現在對話區要不要播載入動畫 */
function wantBoot(): boolean {
  if (gen && gen.conv === cur) return !gen.shown && gen.phase === 'boot';
  return booting && bootConv === cur;
}

/** 到循環的停頓點還要多久（超過 600ms 就不等） */
function untilPause(): number {
  if (!stage || reduced()) return 0;
  const a = stage.querySelector('.ai-art')!.getAnimations({ subtree: true })[0];
  const t = Number(a?.currentTime ?? 0);
  const w = T - (t % T); // 上電一圈 3.6s 的結尾是停頓
  return w <= 600 ? w : 0;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enter = (n: Element) => n.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: EASE_IN, fill: 'backwards' });
const exit = (n: Element) => n.animate(reduced() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }], { duration: 160, easing: EASE_OUT, fill: 'forwards' });

function dropStage() { stage?.remove(); stage = null; phIdx = -1; }

/** 依目前狀態放上／拿掉載入動畫（退場中不動它） */
function syncStage() {
  if (!el || leaving) return;
  const log = q<HTMLElement>('#ai-log');
  if (!wantBoot()) { if (!(gen && gen.conv === cur && !gen.shown)) dropStage(); return; }
  if (stage && stage.isConnected) return;
  stage = document.createElement('div');
  stage.className = 'ai-wait';
  stage.setAttribute('role', 'status');
  stage.dataset.t0 = String(booting && bootConv === cur ? bootT0 : gen?.t0 ?? performance.now());
  stage.innerHTML = `<div class="ai-art">${B1}</div><div class="ai-cap"><span class="ai-ph"></span><small class="ai-sub"></small></div>`;
  log.appendChild(stage);
  powerUp(stage.querySelector('.b1')!);
  phIdx = -1;
  enter(stage);
  log.scrollTop = log.scrollHeight;
}

/** 載入動畫退場：等停頓點 → 160ms 加速淡出；100ms 後就讓文字開始進場（重疊 60ms） */
async function leaveStage() {
  if (!stage || !stage.isConnected) return;
  leaving = true;
  await sleep(untilPause());
  const s = stage;
  // 退場時浮在原位，讓下面的回覆直接接上，不跳版面
  s.style.top = `${s.offsetTop}px`;
  s.style.left = `${s.offsetLeft}px`;
  s.style.width = `${s.offsetWidth}px`;
  s.classList.add('out');
  exit(s).finished.then(() => s.remove(), () => s.remove());
  stage = null;
  await sleep(reduced() ? 0 : 100);
  leaving = false;
}

/* 平順輸出：
 * 模型的文字是一陣一陣到的；畫面上改成每一幀依「還沒顯示的字數」調整速度、穩定地一個字一個字長出來，不會一次跳一大段。
 * 回覆框底部的速率線：每 100ms 取樣一次「這段時間顯示的字數」，平滑後畫成一條持續往左流動的細線（不是一格一格跳）。 */
let vis = 0; // 已顯示的字數
let flowRaf = 0;
let flowLast = 0;
let rate = 0; // 平滑後的每秒字數
let samples: number[] = [];
let sampleAt = 0;
let sampleAcc = 0;
let flowReply: Shown | null = null;
const SPARK_N = 36, SPARK_W = 120, SPARK_H = 14;
function liveBody(r: Shown) { return splitSuggest(r.text).body; }
function startFlow(r: Shown) {
  stopFlow();
  flowReply = r; vis = 0; rate = 0; samples = Array(SPARK_N).fill(0); sampleAcc = 0;
  flowLast = sampleAt = performance.now();
  flowRaf = requestAnimationFrame(flow);
}
function stopFlow() { cancelAnimationFrame(flowRaf); flowRaf = 0; flowReply = null; }
function flow(t: number) {
  flowRaf = requestAnimationFrame(flow);
  const r = flowReply!;
  const dt = Math.min(0.1, (t - flowLast) / 1000);
  flowLast = t;
  const total = liveBody(r).length;
  const back = total - vis;
  if (back > 0) {
    const speed = reduced() ? Infinity : Math.min(900, Math.max(28, back * 6)); // 落後越多跑越快
    const step = Math.min(back, speed * dt);
    vis += step; sampleAcc += step;
  }
  while (t - sampleAt >= 100) { samples.push(sampleAcc * 10); samples.shift(); sampleAcc = 0; sampleAt += 100; }
  rate += (samples[samples.length - 1] - rate) * Math.min(1, dt * 6);
  if (gen?.shown && cur === gen.conv) { render(true); drawSpark((t - sampleAt) / 100); }
}
/** 等畫面把收到的字都顯示完（最多再等 1.5 秒） */
async function drain(r: Shown) {
  const t0 = performance.now();
  while (flowReply === r && vis < liveBody(r).length - 0.5 && performance.now() - t0 < 1500) await sleep(30);
}
function sparkHtml() {
  return `<svg class="ai-spark" viewBox="0 0 ${SPARK_W} ${SPARK_H}" aria-hidden="true"><path class="a"/><path class="l"/></svg><span class="ai-bus-t"></span>`;
}
function drawSpark(frac: number) {
  const sv = el?.querySelector('.ai-msg.live .ai-spark');
  if (!sv) return;
  const max = Math.max(60, ...samples);
  const dx = SPARK_W / (SPARK_N - 2);
  // 每 100ms 往左平移一格，用小數位移讓整條線連續流動
  const pts = samples.map((v, i) => [ (i - frac) * dx, SPARK_H - 1.5 - (v / max) * (SPARK_H - 3) ]);
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; const mx = (x0 + x1) / 2; d += `C${mx.toFixed(1)} ${y0.toFixed(1)} ${mx.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`; }
  sv.querySelector('.l')!.setAttribute('d', d);
  sv.querySelector('.a')!.setAttribute('d', `${d}L${pts[pts.length - 1][0].toFixed(1)} ${SPARK_H}L${pts[0][0].toFixed(1)} ${SPARK_H}Z`);
}

/* 指向板上元件：[文字](#U1,W3) → 可滑過的高亮文字；回覆裡單獨出現的代號（U1、W3…）也一樣 */
const RS = '\u0001', RM = '\u0002', RE = '\u0003';
function withRefs(text: string, refs: Set<string>): string {
  if (!refs.size) return toHtml(text);
  const pre = text.replace(/\[([^\]\n]+)\]\(#?([A-Za-z0-9, ]+)\)/g, (_, t, ids) => `${RS}${ids.replace(/\s/g, '')}${RM}${t}${RE}`);
  let html = toHtml(pre).replace(new RegExp(`${RS}([^${RM}]*)${RM}([\\s\\S]*?)${RE}`, 'g'), (_, ids: string, t: string) => {
    const ok = ids.split(',').filter((x) => refs.has(x.toUpperCase()));
    return ok.length ? `<span class="ai-ref" data-ref="${ok.join(',').toUpperCase()}">${t}</span>` : t;
  });
  // 單獨出現的代號（不在標籤或已標記的文字裡）
  let depth = 0;
  html = html.split(/(<[^>]+>)/).map((seg) => {
    if (seg.startsWith('<')) { if (seg.startsWith('<span class="ai-ref"')) depth++; else if (seg === '</span>' && depth) depth--; return seg; }
    if (depth) return seg;
    return seg.replace(/\b(U\d+|W\d+|SW\d+|LED\d+|R\d+|PS\d+|S\d+)\b/g, (m) => (refs.has(m) ? `<span class="ai-ref" data-ref="${m}">${m}</span>` : m));
  }).join('');
  return html;
}

function paintState() {
  if (!el) return;
  syncStage();
  // 生成中：回覆框底部的秒數與字數
  const bt = el.querySelector<HTMLElement>('.ai-msg.live .ai-bus-t');
  if (bt && gen) bt.innerHTML = `正在寫… ${((performance.now() - gen.t0) / 1000).toFixed(1)} 秒 · <b>${Math.round(rate)}</b> 字／秒`;
  if (!stage || leaving) return;
  const t0 = Number(stage.dataset.t0);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const ph = stage.querySelector<HTMLElement>('.ai-ph')!;
  const sub = stage.querySelector<HTMLElement>('.ai-sub')!;
  const w = gen && gen.conv === cur ? gen.wait : 'find';
  const list = BOOT_TXT[w];
  const g = gen && gen.conv === cur ? gen : null;
  sub.innerHTML = `${w === 'load' ? '首次啟動約 10–30 秒 · ' : w === 'think' && g ? `已想了 ${g.think} 字 · ` : w === 'warm' && g?.t0w ? '模型已載入 · ' : ''}<b>${secs}</b> 秒`;
  // 狀態文字每 2.5 秒換一句，300ms 淡出淡入
  const i = Math.floor((performance.now() - t0) / 2500) % list.length;
  const key = list[i];
  if (ph.dataset.k === key) return;
  const first = !ph.dataset.k || phIdx < 0;
  ph.dataset.k = key;
  phIdx = i;
  if (first || reduced()) { ph.textContent = `${key}…`; return; }
  ph.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: EASE_OUT }).finished.then(() => {
    ph.textContent = `${key}…`;
    ph.animate([{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: EASE_IN });
  }, () => {});
}

/** 警告（連不上）顯示在輸入框上方那一行 */
function setState(html: string) {
  const s = q<HTMLElement>('#ai-state');
  s.className = `ai-state${html ? ' on' : ''}`;
  s.innerHTML = `<span class="ai-st">${html}</span>`;
}

/** 生成中也可以先打字，只是要等回覆完才能送出 */
function syncDock() {
  const busy = !!gen || booting;
  const inp = q<HTMLTextAreaElement>('#ai-in');
  inp.disabled = locked() || (!found?.ok && !busy);
  inp.placeholder = stopping ? '正在停止載入，完成後才能提問…' : switching ? '正在切換模型，完成後才能提問…' : busy ? '可以先打字，AI 回覆完再送出…' : found?.ok ? '問 AI 關於這題的問題…' : '連上 Ollama 後才能提問';
  q<HTMLButtonElement>('#ai-send').hidden = busy;
  q<HTMLButtonElement>('#ai-send').disabled = busy || locked() || !inp.value.trim() || !found?.ok;
  q<HTMLButtonElement>('#ai-stop').hidden = !busy;
  q<HTMLElement>('#ai-sugg').classList.toggle('off', locked());
  q<HTMLButtonElement>('#ai-reset').disabled = busy || locked() || !cur?.shown.length;
}

/** 回覆框出現：區塊（段落／清單項目）逐行減速淡入，每行差 50ms，最多錯開 6 行 */
function revealLines(b: HTMLElement) {
  b.classList.add('seen');
  if (reduced()) { b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); return; }
  b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_IN, fill: 'backwards' });
  const md = b.querySelector('.ai-md')!;
  const lines: Element[] = [];
  for (const n of md.children) { if (n.matches('ul, ol')) lines.push(...n.children); else lines.push(n); }
  const meta = b.querySelector('.ai-meta, .ai-foot-l');
  if (meta) lines.push(meta);
  lines.forEach((n, i) => n.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: Math.min(i, 5) * 50, easing: EASE_IN, fill: 'backwards' }));
}

/** 串流中：還沒收尾的 ** 或 ` 先補上，不讓符號露出來 */
const tidy = (t: string) => { let x = t.replace(/(^|\n)[-*#\d.\s]*$/, '$1').replace(/\[([^\]\n]*)(\]\(#?[^)\n]*)?$/, '$1'); if ((x.match(/\*\*/g) || []).length % 2) x += '**'; if ((x.match(/`/g) || []).length % 2) x += '`'; return x.replace(/\*\*\*\*$/, ''); };

/** 畫出目前對話；streaming=true 時只更新正在生成的那一則（文字邊生成邊顯示） */
function render(streaming = false) {
  if (!el || !cur) return;
  const log = q<HTMLElement>('#ai-log');
  let box = log.querySelector<HTMLElement>('#ai-msgs');
  if (!box) { log.innerHTML = '<div class="ai-msgs" id="ai-msgs"></div>'; box = log.querySelector<HTMLElement>('#ai-msgs')!; stage = null; }
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const n = cur.shown.length;
  const liveOn = !!gen && gen.conv === cur;
  const live = liveOn ? cur.shown[n - 1] : null;
  const hide = liveOn && !gen!.shown ? live : null; // 載入動畫還在：先不放回覆框
  const list = cur.shown.filter((s) => s !== hide);
  const bubble = (s: Shown, i: number) => {
    if (s.role === 'user') return `<div class="ai-msg u${i === 0 ? ' first' : ''}">${esc(s.text)}</div>`;
    const isLive = s === live;
    const body = isLive ? tidy(liveBody(s).slice(0, Math.floor(vis))) : s.text;
    const foot = isLive ? `<div class="ai-foot-l">${sparkHtml()}</div>` : s.secs ? `<div class="ai-foot-l"><small class="ai-meta">${s.secs} 秒 · ${esc(model)}</small></div>` : '';
    return `<div class="ai-msg a${s.err ? ' err' : ''}${isLive ? ' live' : ''}"><div class="ai-md">${withRefs(body, cur!.refs)}</div>${foot}</div>`;
  };
  if (streaming) {
    const md = box.querySelector<HTMLElement>('.ai-msg.live .ai-md');
    if (md && live) {
      const html = withRefs(tidy(liveBody(live).slice(0, Math.floor(vis))), cur.refs);
      if (md.dataset.h !== html) { md.innerHTML = html; md.dataset.h = html; }
    }
    if (stick) log.scrollTop = log.scrollHeight;
    return;
  }
  const had = box.childElementCount;
  const wasLive = box.querySelector('.ai-msg.live .ai-foot-l');
  // 題目改過：對話照舊，最後面放一張卡片讓使用者決定要不要解說新題目
  const pend = cur.pend;
  const note = pend ? `<div class="ai-note${cur.noteNew ? ' new' : ''}"><span>${cur.key === 'board' ? '電路板已改過，追問時會附上最新的接線。' : `題目已改成 ${esc(pend.intro.replace(/^請解說[^：]*：/, ''))}，這段對話是原本的題目。`}</span><button class="btn subtle" id="ai-renew"${gen || booting || locked() ? ' disabled' : ''}>${cur.key === 'board' ? '重新解說目前的電路' : '解說新題目'}</button></div>` : '';
  cur.noteNew = false;
  box.innerHTML = list.map((s, i) => bubble(s, i)).join('') + note;
  [...box.children].forEach((c, i) => {
    if ((reveal && list[i] === reveal) || (revealNext && list[i] === live)) revealLines(c as HTMLElement);
    else if (i < had) c.classList.add('seen');
  });
  // 生成完：底部的匯流排換成「x 秒 · 模型」，同一個高度，淡入
  if (wasLive && !live && !reveal) { const m = box.lastElementChild?.querySelector('.ai-meta'); m?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: EASE_IN }); }
  revealNext = false;
  syncStage();
  log.scrollTop = log.scrollHeight;
  const sg = q<HTMLElement>('#ai-sugg');
  const qs = gen ? [] : cur.suggest;
  sg.innerHTML = qs.length ? `${qs.slice(0, 2).map((x, i) => `<button class="ai-chip" data-q="${esc(x)}" style="--i:${i}">${esc(x)}</button>`).join('')}` : '';
  if (!gen && !booting && !locked()) setState('');
  syncDock();
  paintState();
}

/** 連不上時的設定教學（顯示在對話區） */
function showHelp(reason: string) {
  if (!el) return;
  stopTick();
  dropStage();
  syncDock();
  setState(`<span class="ai-warn">${reason === 'denied' ? '瀏覽器擋住了連到 Ollama 的連線' : reason === 'nomodel' ? `Ollama 有開，但沒有 ${FAST}` : '連不到你電腦上的 Ollama'}</span>`);
  q<HTMLElement>('#ai-sugg').innerHTML = '';
  q<HTMLElement>('#ai-log').innerHTML = `<div class="ai-help">
    <p>請照順序檢查，做完按「重新偵測」：</p>
    <ol>
      <li${reason === 'nomodel' ? ' class="hl"' : ''}><b>Ollama 有開、有模型</b>：工作列右下角要有 Ollama 圖示；PowerShell 執行 <code>ollama list</code> 要看到 <code>${FAST}</code>（沒有就執行 <code>ollama pull ${FAST}</code>）。</li>
      <li${reason === 'offline' || reason === 'timeout' ? ' class="hl"' : ''}><b>允許這個網站連到 Ollama</b>：PowerShell 執行（只要一次）：
        <div class="ai-cmd"><code>${esc(CMD)}</code><button class="btn subtle" id="ai-copy">複製</button></div>
        再到右下角 Ollama 圖示按右鍵 →「Quit Ollama」，從開始選單重開。</li>
      <li${reason === 'denied' ? ' class="hl"' : ''}><b>瀏覽器權限</b>：Chrome／Edge 問「允許存取區域網路上的裝置」時按允許。按過封鎖的話：網址列左邊圖示 → 網站設定 →「本機網路存取」改成允許，再重新整理。</li>
    </ol>
    <div class="ai-help-act"><button class="btn" id="ai-redetect">重新偵測</button><span class="ai-copied" aria-live="polite"></span></div></div>`;
  q('#ai-copy').addEventListener('click', async () => {
    const tip = q<HTMLElement>('.ai-copied');
    try { await navigator.clipboard.writeText(CMD); tip.textContent = '已複製指令'; } catch { tip.textContent = '無法自動複製，請手動選取'; }
    tip.classList.remove('on'); void tip.offsetWidth; tip.classList.add('on');
  });
  q('#ai-redetect').addEventListener('click', () => { if (cur) begin(cur); });
}
