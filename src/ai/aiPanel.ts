/**
 * AI 對話側欄（左側）：
 * - 每個「AI 解說」按鈕對應一段對話；同一個欄位、同一題再按，直接打開原本的對話，不重問。
 * - 可以追問；AI 回覆中不能送出新問題（可按停止）。
 * - 每次回覆後給 3 個建議問題。
 * - 啟動中在對話區播大動畫（B1 走線上電）；第一個字到了動畫退場，回覆邊生成邊顯示，底部有跟著輸出節奏推進的資料匯流排。
 * - 生成中可以先在輸入框打字，回覆完才能送出。
 * 對話只存在記憶體，重新整理就清空（不寫 localStorage）。
 */
import { chat, detect, FAST, isLoaded, pickModels, splitSuggest, toHtml, type ChatMsg, type Detect } from './ollama';

const X = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m4.1 3.2 3.9 3.9 3.9-3.9.9.9L8.9 8l3.9 3.9-.9.9L8 8.9l-3.9 3.9-.9-.9L7.1 8 3.2 4.1z"/></svg>';
const SEND = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2 2.5 14.5 8 2 13.5l1.6-5.5zm2.6 4.7-.8 2.6L10.6 8z"/></svg>';
const RESET = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 1 1-5.4 6.6l1.3-.3A4.2 4.2 0 1 0 5 4.8L6.6 6.4H2.4V2.2L4 3.8A5.5 5.5 0 0 1 8 2.5z"/></svg>';
const WRESET = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3v10M13.5 3v10M5 8h6M7 6 5 8l2 2M9 6l2 2-2 2"/></svg>';
const CMD = 'setx OLLAMA_ORIGINS "https://archie-30.github.io"';

interface Shown { role: 'user' | 'assistant'; text: string; err?: boolean; secs?: string }
interface Conv { key: string; title: string; intro: string; build: () => ChatMsg[]; fallback: string[]; msgs: ChatMsg[]; shown: Shown[]; suggest: string[] }

const convs = new Map<string, Conv>();
let cur: Conv | null = null;
let gen: { conv: Conv; ac: AbortController; phase: 'boot' | 'gen'; t0: number; wait: 'warm' | 'load'; chars: number; shown: boolean } | null = null;
let found: Detect | null = null;
let model = FAST;
let tick = 0;
let booting = false; // 偵測 Ollama 中（還沒開始生成）也不能提問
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
  q('#ai-reset').addEventListener('click', () => { if (!cur || gen) return; cur.msgs = []; cur.shown = []; cur.suggest = []; begin(cur); });
  q('#ai-stop').addEventListener('click', () => gen?.ac.abort());
  const inp = q<HTMLTextAreaElement>('#ai-in');
  // 輸入框隨內容長高，最多 5 行，超過才出現捲軸
  const grow = () => { inp.style.height = 'auto'; const max = 5 * 20 + 18; inp.style.height = `${Math.min(inp.scrollHeight + 2, max)}px`; inp.style.overflowY = inp.scrollHeight + 2 > max ? 'auto' : 'hidden'; };
  inp.addEventListener('input', () => { grow(); syncDock(); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); q<HTMLFormElement>('#ai-ask').requestSubmit(); } });
  q('#ai-ask').addEventListener('submit', (e) => { e.preventDefault(); const t = inp.value.trim(); if (!t || gen || !cur) return; inp.value = ''; grow(); ask(cur, t); });
  q('#ai-sugg').addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLButtonElement>('[data-q]'); if (b && cur && !gen) ask(cur, b.dataset.q!); });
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
  el?.classList.remove('in');
  document.documentElement.classList.remove('ai-open');
}

/**
 * 打開某個欄位的 AI 對話。key 相同（同一個欄位、同一題）→ 回到原本的對話，不重新問。
 * intro：顯示在對話裡的第一句（實際送給 AI 的是 build() 產生的完整資料）。
 */
export function openAi(key: string, title: string, intro: string, build: () => ChatMsg[], fallback: string[]) {
  ensure();
  let c = convs.get(key);
  if (!c) { c = { key, title, intro, build, fallback, msgs: [], shown: [], suggest: [] }; convs.set(key, c); }
  cur = c;
  q('#ai-title').textContent = title;
  document.documentElement.classList.add('ai-open');
  void el!.offsetWidth;
  el!.classList.add('in');
  render();
  if (!c.shown.length && !gen && !booting) begin(c);
  else if (!gen) q<HTMLTextAreaElement>('#ai-in').focus({ preventScroll: true });
}

/** 第一次：偵測 Ollama → 送出題目資料 */
async function begin(c: Conv) {
  c.shown = [{ role: 'user', text: c.intro }];
  booting = true;
  bootConv = c;
  bootT0 = performance.now();
  render();
  startTick();
  found = await detect();
  booting = false;
  if (cur !== c) { stopTick(); c.shown = []; render(); return; }
  if (!found.ok) { c.shown = []; showHelp(found.reason); return; }
  const m = pickModels(found.models);
  if (!m.fast) { c.shown = []; showHelp('nomodel'); return; }
  model = m.fast;
  q('#ai-model').textContent = model;
  c.msgs = c.build();
  run(c);
}

function ask(c: Conv, text: string) {
  if (!found?.ok) { begin(c); return; }
  c.suggest = [];
  c.shown.push({ role: 'user', text });
  c.msgs.push({ role: 'user', content: text });
  render();
  run(c);
}

async function run(c: Conv) {
  const ac = new AbortController();
  const t0 = performance.now();
  gen = { conv: c, ac, phase: 'boot', t0, wait: 'warm', chars: 0, shown: false };
  const me = gen;
  const reply: Shown = { role: 'assistant', text: '' };
  c.shown.push(reply);
  render();
  startTick();
  // 模型還沒載入（第一次用、或閒置被卸載）→ 啟動要 10–30 秒
  const loaded = await isLoaded(model);
  if (loaded === false) me.wait = 'load';
  let raf = 0;
  const paint = () => { raf = 0; if (cur === c) render(true); };
  try {
    await chat(model, c.msgs, (d) => {
      reply.text += d;
      me.chars = splitSuggest(reply.text).body.replace(/\s/g, '').length;
      pushBits(d);
      if (me.phase === 'boot') { me.phase = 'gen'; startBus(); void showReply(me); return; }
      if (!raf) raf = requestAnimationFrame(paint);
    }, ac.signal);
  } catch (e) {
    if (!ac.signal.aborted) {
      const msg = (e as Error).message || '';
      if (/fetch|network|load failed/i.test(msg)) { c.shown = c.shown.filter((s) => s !== reply); cancelAnimationFrame(raf); finish(); showHelp('offline'); return; }
      reply.err = true;
      reply.text = `產生失敗：${msg}${/not found/i.test(msg) ? `\n這個模型還沒下載，可在 PowerShell 執行 \`ollama pull ${model}\`。` : ''}`;
    }
  }
  cancelAnimationFrame(raf);
  if (!reply.err) {
    const { body, qs } = splitSuggest(reply.text);
    reply.text = body + (ac.signal.aborted ? (body ? '\n\n（已停止）' : '（已停止）') : '');
    reply.secs = ((performance.now() - t0) / 1000).toFixed(1);
    c.msgs.push({ role: 'assistant', content: body });
    c.suggest = (qs.length >= 2 ? qs : c.fallback).slice(0, 3);
  }
  // 還沒出字就結束（停止／出錯）：載入動畫照樣先退場，結果再淡入
  if (!me.shown) { reveal = reply; if (cur === c) await leaveStage(); }
  while (showing) await sleep(30);
  finish();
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
  stopBus();
  render();
  reveal = null;
  // 生成時切到了另一個還沒開始的對話 → 現在輪到它
  if (cur && !cur.shown.length && el?.classList.contains('in')) { begin(cur); return; }
  if (el?.classList.contains('in')) q<HTMLTextAreaElement>('#ai-in').focus({ preventScroll: true });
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

/* 輸出速率條：每 120ms 推進一格，高度 = 這段時間收到的字數（模型停頓時只剩一個小點），舊的往左淡出 */
const BUS = 26;
let bus: number[] = [];
let got = 0;
let busTimer = 0;
function pushBits(d: string) { got += d.replace(/\s/g, '').length; }
function startBus() { window.clearInterval(busTimer); bus = Array(BUS).fill(0); got = 0; busTimer = window.setInterval(stepBus, 120); }
function stopBus() { window.clearInterval(busTimer); }
const barH = (v: number | undefined) => (v === undefined ? 0 : v <= 0 ? 2 : Math.min(12, 3 + v * 1.6));
function busHtml() {
  const cells = Array.from({ length: BUS }, (_, i) => `<i style="height:${barH(bus[i - (BUS - bus.length)])}px"></i>`).join('');
  return `<span class="ai-bus" aria-hidden="true"><span class="ai-bus-row">${cells}</span></span><span class="ai-bus-t"></span>`;
}
function stepBus() {
  bus.push(got);
  got = 0;
  if (bus.length > BUS) bus.shift();
  const row = el?.querySelector<HTMLElement>('.ai-msg.live .ai-bus-row');
  if (!row) return;
  const cells = row.children as HTMLCollectionOf<HTMLElement>;
  for (let i = 0; i < BUS; i++) cells[i].style.height = `${barH(bus[i - (BUS - bus.length)])}px`;
  if (reduced()) return;
  // 整排往左滑一格（等速，跟下一格無縫接上），最新一格從底部長出來
  row.animate([{ transform: 'translateX(5px)' }, { transform: 'none' }], { duration: 120, easing: 'linear' });
  cells[BUS - 1].animate([{ transform: 'scaleY(0)' }, { transform: 'none' }], { duration: 160, easing: EASE_IN });
}

function paintState() {
  if (!el) return;
  syncStage();
  // 生成中：回覆框底部的秒數與字數
  const bt = el.querySelector<HTMLElement>('.ai-msg.live .ai-bus-t');
  if (bt && gen) bt.innerHTML = `正在寫… ${((performance.now() - gen.t0) / 1000).toFixed(1)} 秒 · <b>${gen.chars}</b> 字`;
  if (!stage || leaving) return;
  const t0 = Number(stage.dataset.t0);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const ph = stage.querySelector<HTMLElement>('.ai-ph')!;
  const sub = stage.querySelector<HTMLElement>('.ai-sub')!;
  const w = gen && gen.conv === cur ? gen.wait : 'find';
  const list = BOOT_TXT[w];
  sub.innerHTML = `${w === 'load' ? '首次啟動約 10–30 秒 · ' : ''}<b>${secs}</b> 秒`;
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
  inp.disabled = !found?.ok && !busy;
  inp.placeholder = busy ? '可以先打字，AI 回覆完再送出…' : found?.ok ? '問 AI 關於這題的問題…' : '連上 Ollama 後才能提問';
  q<HTMLButtonElement>('#ai-send').hidden = busy;
  q<HTMLButtonElement>('#ai-send').disabled = busy || !inp.value.trim() || !found?.ok;
  q<HTMLButtonElement>('#ai-stop').hidden = !busy;
  q<HTMLButtonElement>('#ai-reset').disabled = busy || !cur?.shown.length;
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
const tidy = (t: string) => { let x = t.replace(/(^|\n)[-*#\d.\s]*$/, '$1'); if ((x.match(/\*\*/g) || []).length % 2) x += '**'; if ((x.match(/`/g) || []).length % 2) x += '`'; return x.replace(/\*\*\*\*$/, ''); };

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
    const body = isLive ? tidy(splitSuggest(s.text).body) : s.text;
    const foot = isLive ? `<div class="ai-foot-l">${busHtml()}</div>` : s.secs ? `<div class="ai-foot-l"><small class="ai-meta">${s.secs} 秒 · ${esc(model)}</small></div>` : '';
    return `<div class="ai-msg a${s.err ? ' err' : ''}${isLive ? ' live' : ''}"><div class="ai-md">${toHtml(body)}</div>${foot}</div>`;
  };
  if (streaming) {
    const md = box.querySelector<HTMLElement>('.ai-msg.live .ai-md');
    if (md && live) md.innerHTML = toHtml(tidy(splitSuggest(live.text).body));
    if (stick) log.scrollTop = log.scrollHeight;
    return;
  }
  const had = box.childElementCount;
  const wasLive = box.querySelector('.ai-msg.live .ai-foot-l');
  box.innerHTML = list.map((s, i) => bubble(s, i)).join('');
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
  sg.innerHTML = qs.length ? `<span class="ai-sl">你可以接著問</span>${qs.map((x, i) => `<button class="ai-chip" data-q="${esc(x)}" style="--i:${i}">${esc(x)}</button>`).join('')}` : '';
  if (!gen && !booting) setState('');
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
