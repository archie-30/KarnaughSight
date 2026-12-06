/**
 * AI 對話側欄（左側）：
 * - 每個「AI 解說」按鈕對應一段對話；同一個欄位、同一題再按，直接打開原本的對話，不重問。
 * - 可以追問；AI 回覆中不能送出新問題（可按停止）。
 * - 每次回覆後給 3 個建議問題。
 * - 啟動中（連線／載入模型）與生成中各有一個循環動畫。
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
let gen: { conv: Conv; ac: AbortController; phase: 'boot' | 'gen'; t0: number; wait: string } | null = null;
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
  render();
  setState('boot', '正在找你電腦上的 Ollama…');
  found = await detect();
  booting = false;
  if (cur !== c) { c.shown = []; render(); return; }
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
  gen = { conv: c, ac, phase: 'boot', t0, wait: '正在啟動模型' };
  const me = gen;
  const reply: Shown = { role: 'assistant', text: '' };
  c.shown.push(reply);
  render();
  window.clearInterval(tick);
  tick = window.setInterval(paintState, 200);
  // 模型還沒載入（第一次用、或閒置被卸載）→ 啟動要 10–30 秒
  const loaded = await isLoaded(model);
  if (loaded === false) me.wait = '首次啟動，正在把模型載入顯示卡（約 10–30 秒）';
  let raf = 0;
  const paint = () => { raf = 0; if (cur === c) render(true); };
  try {
    await chat(model, c.msgs, (d) => {
      if (me.phase === 'boot') { me.phase = 'gen'; paintState(); }
      reply.text += d;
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
  finish();
}

function finish() {
  window.clearInterval(tick);
  gen = null;
  render();
  // 生成時切到了另一個還沒開始的對話 → 現在輪到它
  if (cur && !cur.shown.length && el?.classList.contains('in')) { begin(cur); return; }
  if (el?.classList.contains('in')) q<HTMLTextAreaElement>('#ai-in').focus({ preventScroll: true });
}

/** 狀態列：啟動中（訊號沿著線跑進晶片、晶片亮起）／生成中（卡諾圖四格依格雷碼 00→01→11→10 輪流亮） */
const BOOT_ANIM = `<svg class="ai-anim boot" viewBox="0 0 64 20" aria-hidden="true"><path class="w" d="M2 10h36"/><circle class="p" cx="4" cy="10" r="2.6"/><rect class="chip" x="40" y="3" width="20" height="14" rx="1.5"/><path class="pins" d="M44 .5v2.5M48 .5v2.5M52 .5v2.5M56 .5v2.5M44 17v2.5M48 17v2.5M52 17v2.5M56 17v2.5"/></svg>`;
const GEN_ANIM = `<svg class="ai-anim gen" viewBox="0 0 22 22" aria-hidden="true"><rect class="c c0" x="1" y="1" width="9" height="9" rx="2"/><rect class="c c1" x="12" y="1" width="9" height="9" rx="2"/><rect class="c c2" x="12" y="12" width="9" height="9" rx="2"/><rect class="c c3" x="1" y="12" width="9" height="9" rx="2"/></svg>`;
let lastPhase = '-';
function setState(phase: 'boot' | 'gen' | '', html: string) {
  const s = q<HTMLElement>('#ai-state');
  if (phase !== lastPhase) {
    lastPhase = phase;
    s.className = `ai-state${phase ? ` on ${phase}` : ''}`;
    s.innerHTML = `${phase === 'boot' ? BOOT_ANIM : phase === 'gen' ? GEN_ANIM : ''}<span class="ai-st"></span>`;
  }
  (s.querySelector('.ai-st') as HTMLElement).innerHTML = html;
}
function paintState() {
  if (!el) return;
  if (!gen || cur !== gen.conv) { if (lastPhase === 'boot' || lastPhase === 'gen') setState('', ''); return; }
  const secs = ((performance.now() - gen.t0) / 1000).toFixed(1);
  if (gen.phase === 'boot') setState('boot', `${gen.wait}… <b>${secs}</b> 秒`);
  else setState('gen', `生成中… <b>${secs}</b> 秒`);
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

/** 畫出目前對話；streaming=true 時只更新最後一則（避免整串重畫） */
function render(streaming = false) {
  if (!el || !cur) return;
  const log = q<HTMLElement>('#ai-log');
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const n = cur.shown.length;
  const bubble = (s: Shown, i: number) => {
    if (s.role === 'user') return `<div class="ai-msg u${i === 0 ? ' first' : ''}">${esc(s.text)}</div>`;
    const live = i === n - 1 && !!gen && gen.conv === cur;
    const body = live ? splitSuggest(s.text).body : s.text;
    return `<div class="ai-msg a${s.err ? ' err' : ''}${live ? ' live' : ''}${live && !body ? ' empty' : ''}"><div class="ai-md">${toHtml(body)}</div>${s.secs ? `<small class="ai-meta">${s.secs} 秒 · ${esc(model)}</small>` : ''}</div>`;
  };
  if (streaming && log.childElementCount === n) {
    const lastEl = log.lastElementChild!;
    const s = cur.shown[n - 1];
    const tmp = document.createElement('div');
    tmp.innerHTML = bubble(s, n - 1);
    const nu = tmp.firstElementChild!;
    lastEl.className = nu.className;
    lastEl.innerHTML = nu.innerHTML;
    lastEl.classList.add('seen');
    if (stick) log.scrollTop = log.scrollHeight;
    return;
  }
  const had = log.childElementCount;
  log.innerHTML = cur.shown.map((s, i) => bubble(s, i)).join('');
  // 只有新加的訊息播進場動畫
  [...log.children].forEach((c, i) => { if (i < had) c.classList.add('seen'); });
  log.scrollTop = log.scrollHeight;
  const sg = q<HTMLElement>('#ai-sugg');
  const qs = gen ? [] : cur.suggest;
  sg.innerHTML = qs.length ? `<span class="ai-sl">你可以接著問</span>${qs.map((x, i) => `<button class="ai-chip" data-q="${esc(x)}" style="--i:${i}">${esc(x)}</button>`).join('')}` : '';
  syncDock();
  paintState();
}

/** 連不上時的設定教學（顯示在對話區） */
function showHelp(reason: string) {
  if (!el) return;
  syncDock();
  setState('', `<span class="ai-warn">${reason === 'denied' ? '瀏覽器擋住了連到 Ollama 的連線' : reason === 'nomodel' ? `Ollama 有開，但沒有 ${FAST}` : '連不到你電腦上的 Ollama'}</span>`);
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
