/**
 * AI 對話側欄（左側）：
 * - 每個「AI 解說」按鈕對應一段對話；同一個欄位、同一題再按，直接打開原本的對話，不重問。
 * - 可以追問；AI 回覆中不能送出新問題（可按停止）。
 * - 每次回覆後給 3 個建議問題。
 * - 啟動中（B1 走線上電）與生成中（G2 邏輯分析儀波形）在對話區播大動畫；生成完動畫先退場，文字才逐行淡入。
 * 對話只存在記憶體，重新整理就清空（不寫 localStorage）。
 */
import { chat, detect, FAST, isLoaded, pickModels, splitSuggest, toHtml, type ChatMsg, type Detect } from './ollama';

const X = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m4.1 3.2 3.9 3.9 3.9-3.9.9.9L8.9 8l3.9 3.9-.9.9L8 8.9l-3.9 3.9-.9-.9L7.1 8 3.2 4.1z"/></svg>';
const SEND = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2 2.5 14.5 8 2 13.5l1.6-5.5zm2.6 4.7-.8 2.6L10.6 8z"/></svg>';
const RESET = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 1 1-5.4 6.6l1.3-.3A4.2 4.2 0 1 0 5 4.8L6.6 6.4H2.4V2.2L4 3.8A5.5 5.5 0 0 1 8 2.5z"/></svg>';
const CMD = 'setx OLLAMA_ORIGINS "https://archie-30.github.io"';

interface Shown { role: 'user' | 'assistant'; text: string; err?: boolean; secs?: string }
interface Conv { key: string; title: string; intro: string; build: () => ChatMsg[]; fallback: string[]; msgs: ChatMsg[]; shown: Shown[]; suggest: string[] }

const convs = new Map<string, Conv>();
let cur: Conv | null = null;
let gen: { conv: Conv; ac: AbortController; phase: 'boot' | 'gen'; t0: number; wait: 'warm' | 'load'; chars: number } | null = null;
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
    </div>`;
  document.body.appendChild(el);
  q('#ai-close').addEventListener('click', close);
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
  gen = { conv: c, ac, phase: 'boot', t0, wait: 'warm', chars: 0 };
  const me = gen;
  const reply: Shown = { role: 'assistant', text: '' };
  c.shown.push(reply);
  render();
  startTick();
  // 模型還沒載入（第一次用、或閒置被卸載）→ 啟動要 10–30 秒
  const loaded = await isLoaded(model);
  if (loaded === false) me.wait = 'load';
  try {
    await chat(model, c.msgs, (d) => {
      if (me.phase === 'boot') { me.phase = 'gen'; paintState(); }
      reply.text += d;
      me.chars = splitSuggest(reply.text).body.replace(/\s/g, '').length;
    }, ac.signal);
  } catch (e) {
    if (!ac.signal.aborted) {
      const msg = (e as Error).message || '';
      if (/fetch|network|load failed/i.test(msg)) { c.shown = c.shown.filter((s) => s !== reply); finish(); showHelp('offline'); return; }
      reply.err = true;
      reply.text = `產生失敗：${msg}${/not found/i.test(msg) ? `\n這個模型還沒下載，可在 PowerShell 執行 \`ollama pull ${model}\`。` : ''}`;
    }
  }
  if (!reply.err) {
    const { body, qs } = splitSuggest(reply.text);
    reply.text = body + (ac.signal.aborted ? (body ? '\n\n（已停止）' : '（已停止）') : '');
    reply.secs = ((performance.now() - t0) / 1000).toFixed(1);
    c.msgs.push({ role: 'assistant', content: body });
    c.suggest = (qs.length >= 2 ? qs : c.fallback).slice(0, 3);
  }
  // 動畫先退場，退到一半（重疊 60ms）文字才逐行淡入
  reveal = reply;
  if (cur === c) await leaveStage();
  finish();
}

function finish() {
  stopTick();
  gen = null;
  render();
  reveal = null;
  // 生成時切到了另一個還沒開始的對話 → 現在輪到它
  if (cur && !cur.shown.length && el?.classList.contains('in')) { begin(cur); return; }
  if (el?.classList.contains('in')) q<HTMLTextAreaElement>('#ai-in').focus({ preventScroll: true });
}

/* ───────── 對話區的大動畫 ─────────
 * 載入中 B1：走線上電（訊號沿走線依序進晶片，腳一根根亮，核心通電，停頓後淡出；沒有任何旋轉）。
 * 生成中 G2：邏輯分析儀波形 A／B／Y（Y = A⊕B，A B 依格雷碼 00→01→11→10），3.2s 等速捲動。
 * 進場 250ms 減速、退場 160ms 加速；生成完先等循環到停頓點（最多 600ms）再退場，然後文字逐行淡入。 */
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
  <rect class="body" x="120" y="30" width="60" height="60" rx="6"/><rect class="core" x="134" y="44" width="32" height="32" rx="3"/>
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

function wave(bits: number[], top: number, delay = 0): string {
  const lv = (b: number) => (b ? top : top + 16);
  let d = `M-360 ${lv(bits[bits.length - 1])}`;
  for (let i = -8; i < 17; i++) d += `H${i * 40 + delay}V${lv(bits[((i % 8) + 8) % 8])}`;
  return `${d}H700`;
}
const G2 = (() => {
  const A = [0, 0, 1, 1, 0, 0, 1, 1], B = [0, 1, 1, 0, 0, 1, 1, 0], Y = A.map((a, i) => a ^ B[i]);
  let grid = '';
  for (let x = -320; x <= 640; x += 40) grid += `M${x} 4V112`;
  return `<svg class="g2" viewBox="0 0 342 116" aria-hidden="true"><defs><linearGradient id="ai-g2f"><stop offset="0" stop-color="#000"/><stop offset=".13" stop-color="#fff"/><stop offset=".87" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="ai-g2m"><rect x="22" y="0" width="320" height="116" fill="url(#ai-g2f)"/></mask></defs>
    <g class="lb"><text x="4" y="32">A</text><text x="4" y="68">B</text><text x="4" y="104">Y</text></g>
    <g mask="url(#ai-g2m)"><g transform="translate(22 0)"><g class="scr"><path class="grid" d="${grid}"/><path class="w" d="${wave(A, 14)}"/><path class="w" d="${wave(B, 50)}"/><path class="w y" d="${wave(Y, 86, 6)}"/></g></g></g></svg>`;
})();

const BOOT_TXT: Record<string, string[]> = {
  find: ['正在找你電腦上的 Ollama'],
  load: ['讀取模型檔', '載入至記憶體', '預熱模型'],
  warm: ['讀取題目', '準備回覆'],
};

let stage: HTMLElement | null = null;
let stagePh: '' | 'boot' | 'gen' = '';
let swapping = false;
let leaving = false;
let reveal: Shown | null = null;
let phIdx = -1;
let bootConv: Conv | null = null;
let bootT0 = 0;

function startTick() { window.clearInterval(tick); tick = window.setInterval(paintState, 200); }
function stopTick() { window.clearInterval(tick); }

/** 現在對話區該播哪一個動畫 */
function wantPhase(): '' | 'boot' | 'gen' {
  if (gen && gen.conv === cur) return gen.phase;
  if (booting && bootConv === cur) return 'boot';
  return '';
}

/** 到循環的停頓點還要多久（超過 600ms 就不等） */
function untilPause(): number {
  if (!stage || reduced()) return 0;
  const a = stage.querySelector('.ai-art')!.getAnimations({ subtree: true })[0];
  const t = Number(a?.currentTime ?? 0);
  const step = stagePh === 'gen' ? 400 : T; // 波形每 40px 一格（0.4s）、上電一圈 3.6s 的結尾是停頓
  const w = step - (t % step);
  return w <= 600 ? w : 0;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enter = (n: Element) => n.animate(reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: EASE_IN, fill: 'backwards' });
const exit = (n: Element) => n.animate(reduced() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }], { duration: 160, easing: EASE_OUT, fill: 'forwards' });

function dropStage() { stage?.remove(); stage = null; stagePh = ''; phIdx = -1; }

/** 依目前狀態放上／換掉／拿掉動畫（退場中不動它） */
function syncStage() {
  if (!el || leaving || swapping) return;
  const ph = wantPhase();
  const log = q<HTMLElement>('#ai-log');
  if (!ph) { dropStage(); return; }
  if (!stage || !stage.isConnected) {
    stage = document.createElement('div');
    stage.className = 'ai-wait';
    stage.setAttribute('role', 'status');
    stage.dataset.t0 = String(booting && bootConv === cur ? bootT0 : gen?.t0 ?? performance.now());
    stage.innerHTML = `<div class="ai-art"></div><div class="ai-cap"><span class="ai-ph"></span><small class="ai-sub"></small></div>`;
    log.appendChild(stage);
    stagePh = ph;
    setArt(ph);
    enter(stage);
    log.scrollTop = log.scrollHeight;
  } else if (stagePh !== ph) {
    // 載入 → 生成：等到停頓點，舊圖退場，新圖進場（同一個框，高度不變）
    swapping = true;
    const art = stage.querySelector('.ai-art')!;
    void (async () => {
      await sleep(untilPause());
      await exit(art).finished.catch(() => {});
      if (stage) { stagePh = wantPhase() || ph; setArt(stagePh); enter(art); }
      swapping = false;
      paintState();
    })();
  }
}
function setArt(ph: 'boot' | 'gen' | '') {
  const art = stage!.querySelector<HTMLElement>('.ai-art')!;
  art.getAnimations().forEach((a) => a.cancel());
  art.className = `ai-art ${ph}`;
  art.innerHTML = ph === 'gen' ? G2 : B1;
  if (ph !== 'gen') powerUp(art.firstElementChild!);
  phIdx = -1;
}

/** 動畫退場（生成完）：等停頓點 → 160ms 加速淡出；100ms 後就讓文字開始進場（重疊 60ms） */
async function leaveStage() {
  if (!stage || !stage.isConnected) return;
  while (swapping) await sleep(30);
  leaving = true;
  await sleep(untilPause());
  const s = stage;
  const log = q<HTMLElement>('#ai-log');
  // 退場時浮在原位，讓下面的文字直接接上，不跳版面
  s.style.top = `${s.offsetTop}px`;
  s.style.left = `${s.offsetLeft}px`;
  s.style.width = `${s.offsetWidth}px`;
  s.classList.add('out');
  const a = exit(s);
  void log.offsetWidth;
  a.finished.then(() => { s.remove(); }, () => s.remove());
  stage = null; stagePh = '';
  await sleep(reduced() ? 0 : 100);
  leaving = false;
}

function paintState() {
  if (!el) return;
  syncStage();
  if (!stage || leaving) return;
  const t0 = Number(stage.dataset.t0);
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const ph = stage.querySelector<HTMLElement>('.ai-ph')!;
  const sub = stage.querySelector<HTMLElement>('.ai-sub')!;
  let list: string[];
  let meta: string;
  if (stagePh === 'gen' && gen) { list = ['正在寫解說']; meta = `${secs} 秒 · 已寫 <b>${gen.chars}</b> 字`; }
  else {
    const w = gen && gen.conv === cur ? gen.wait : 'find';
    list = BOOT_TXT[w];
    meta = `${w === 'load' ? '首次啟動約 10–30 秒 · ' : ''}<b>${secs}</b> 秒`;
  }
  sub.innerHTML = meta;
  // 狀態文字每 2.5 秒換一句，300ms 淡出淡入
  const i = Math.floor((performance.now() - t0) / 2500) % list.length;
  const key = `${stagePh}:${list[i]}`;
  if (ph.dataset.k === key) return;
  const first = !ph.dataset.k || phIdx < 0;
  ph.dataset.k = key;
  phIdx = i;
  if (first || reduced()) { ph.textContent = `${list[i]}…`; return; }
  ph.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: EASE_OUT }).finished.then(() => {
    ph.textContent = `${list[i]}…`;
    ph.animate([{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: EASE_IN });
  }, () => {});
}

/** 警告（連不上）顯示在輸入框上方那一行 */
function setState(html: string) {
  const s = q<HTMLElement>('#ai-state');
  s.className = `ai-state${html ? ' on' : ''}`;
  s.innerHTML = `<span class="ai-st">${html}</span>`;
}

function syncDock() {
  const busy = !!gen || booting;
  const inp = q<HTMLTextAreaElement>('#ai-in');
  inp.disabled = busy || !found?.ok;
  inp.placeholder = busy ? 'AI 回覆中，完成後才能提問…' : found?.ok ? '問 AI 關於這題的問題…' : '連上 Ollama 後才能提問';
  q<HTMLButtonElement>('#ai-send').hidden = busy;
  q<HTMLButtonElement>('#ai-send').disabled = busy || !inp.value.trim() || !found?.ok;
  q<HTMLButtonElement>('#ai-stop').hidden = !busy;
  q<HTMLButtonElement>('#ai-reset').disabled = busy || !cur?.shown.length;
}

/** 剛生成完的回覆：區塊（段落／清單項目）逐行減速淡入，每行差 50ms，最多錯開 6 行 */
function revealLines(b: HTMLElement) {
  b.classList.add('seen');
  if (reduced()) { b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); return; }
  b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_IN, fill: 'backwards' });
  const md = b.querySelector('.ai-md')!;
  const lines: Element[] = [];
  for (const n of md.children) { if (n.matches('ul, ol')) lines.push(...n.children); else lines.push(n); }
  const meta = b.querySelector('.ai-meta');
  if (meta) lines.push(meta);
  lines.forEach((n, i) => n.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: Math.min(i, 5) * 50, easing: EASE_IN, fill: 'backwards' }));
}

/** 畫出目前對話；生成中的回覆不顯示文字（由動畫代替），生成完才整段淡入 */
function render(streaming = false) {
  if (!el || !cur) return;
  if (streaming) return;
  const log = q<HTMLElement>('#ai-log');
  let box = log.querySelector<HTMLElement>('#ai-msgs');
  if (!box) { log.innerHTML = '<div class="ai-msgs" id="ai-msgs"></div>'; box = log.querySelector<HTMLElement>('#ai-msgs')!; stage = null; stagePh = ''; }
  const n = cur.shown.length;
  const liveReply = gen && gen.conv === cur ? cur.shown[n - 1] : null;
  const list = cur.shown.filter((s) => s !== liveReply);
  const bubble = (s: Shown, i: number) => {
    if (s.role === 'user') return `<div class="ai-msg u${i === 0 ? ' first' : ''}">${esc(s.text)}</div>`;
    return `<div class="ai-msg a${s.err ? ' err' : ''}"><div class="ai-md">${toHtml(s.text)}</div>${s.secs ? `<small class="ai-meta">${s.secs} 秒 · ${esc(model)}</small>` : ''}</div>`;
  };
  const had = box.childElementCount;
  box.innerHTML = list.map((s, i) => bubble(s, i)).join('');
  // 只有新加的訊息播進場動畫
  [...box.children].forEach((c, i) => {
    if (reveal && list[i] === reveal) revealLines(c as HTMLElement);
    else if (i < had) c.classList.add('seen');
  });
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
