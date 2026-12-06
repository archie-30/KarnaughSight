/** 「AI 解說」彈窗：偵測 Ollama → 串流產生 → 可停止、重新產生、切換快速／詳細模型 */
import { chat, detect, isLoaded, DETAIL, FAST, pickModels, toHtml, type ChatMsg, type Detect } from './ollama';

const X = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m4.1 3.2 3.9 3.9 3.9-3.9.9.9L8.9 8l3.9 3.9-.9.9L8 8.9l-3.9 3.9-.9-.9L7.1 8 3.2 4.1z"/></svg>';
const CMD = 'setx OLLAMA_ORIGINS "https://archie-30.github.io"';

let dlg: HTMLDialogElement | null = null;
let ac: AbortController | null = null;
let tick = 0;
/** 使用者筆電一次只跑得動一個模型：先統一用 E4B，「詳細」切換隱藏（之後要開回來把這個改成 true） */
const ALLOW_DETAIL = false;
let detailMode = false; // 不存起來：重新整理回「快速」
let found: Detect | null = null;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function stop(text?: string) {
  ac?.abort();
  ac = null;
  window.clearInterval(tick);
  if (text !== undefined) setStatus(text);
  sync(false);
}

function close() {
  if (!dlg) return;
  stop();
  const d = dlg;
  d.classList.remove('in');
  window.setTimeout(() => { d.close(); document.documentElement.classList.remove('modal-open'); }, reducedMotion() ? 0 : 180);
}

function ensure(): HTMLDialogElement {
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.className = 'modal ai-modal';
  document.body.appendChild(dlg);
  dlg.addEventListener('click', (e) => { if (e.target === dlg || (e.target as Element).closest('.modal-x')) close(); });
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  return dlg;
}

const q = <T extends Element>(s: string) => dlg!.querySelector(s) as T;
const setStatus = (html: string) => { const el = q<HTMLElement>('.ai-status'); if (el) el.innerHTML = html; };
function sync(running: boolean) {
  if (!dlg) return;
  q<HTMLButtonElement>('#ai-stop').hidden = !running;
  q<HTMLButtonElement>('#ai-again').hidden = running || !found?.ok;
  q<HTMLElement>('.ai-out').classList.toggle('busy', running);
}

let current: { title: string; build: (detail: boolean) => ChatMsg[] } | null = null;

/** 打開 AI 解說彈窗；build 依「快速／詳細」產生提示詞 */
export function openAi(title: string, build: (detail: boolean) => ChatMsg[]) {
  current = { title, build };
  const d = ensure();
  d.innerHTML = `<div class="modal-card"><div class="modal-head"><h2>${title}</h2><button class="icon-btn modal-x" aria-label="關閉">${X}</button></div>
    <div class="ai-bar">
      <div class="ai-seg" ${ALLOW_DETAIL ? '' : 'hidden'} role="radiogroup" aria-label="模型"><button role="radio" data-m="fast">快速</button><button role="radio" data-m="detail">詳細</button><span class="ai-thumb"></span></div>
      <span class="ai-status" aria-live="polite"></span>
      <button class="btn subtle" id="ai-stop" hidden>停止</button><button class="btn" id="ai-again" hidden>重新產生</button>
    </div>
    <div class="modal-body ai-body"><div class="ai-out"></div></div>
    <p class="ai-foot">由你電腦上的 Ollama 產生，僅供參考；化簡、電路、模擬結果以程式計算為準。</p></div>`;
  q('.ai-seg').addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-m]');
    if (!b || b.disabled) return;
    const det = b.dataset.m === 'detail';
    if (det === detailMode) return;
    detailMode = det;
    run();
  });
  q('#ai-stop').addEventListener('click', () => stop('已停止'));
  q('#ai-again').addEventListener('click', () => run());
  document.documentElement.classList.add('modal-open');
  if (!d.open) d.showModal();
  void d.offsetWidth;
  d.classList.add('in');
  start();
}

async function start() {
  setSeg();
  setStatus('<span class="ai-dot"></span>正在找本機的 Ollama…');
  q<HTMLElement>('.ai-out').innerHTML = '';
  found = await detect();
  if (!dlg?.open) return;
  if (!found.ok) { showHelp(found.reason); return; }
  const m = pickModels(found.models);
  if (!ALLOW_DETAIL) { detailMode = false; if (!m.fast) { showHelp('nomodel'); return; } }
  if (!m.fast && !m.detail) { showHelp('nomodel'); return; }
  if (!m.detail) detailMode = false;
  if (!m.fast) detailMode = true;
  run();
}

function setSeg() {
  const m = found?.ok ? pickModels(found.models) : { fast: FAST, detail: DETAIL };
  const seg = q<HTMLElement>('.ai-seg');
  seg.dataset.on = detailMode ? 'detail' : 'fast';
  seg.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) => {
    const det = b.dataset.m === 'detail';
    const name = det ? m.detail : m.fast;
    b.disabled = !name;
    b.title = name ? `${name}${det ? '（較準，約數十秒）' : '（較快）'}` : det ? `沒有安裝 ${DETAIL}，可在 PowerShell 執行 ollama pull ${DETAIL}` : `沒有安裝 ${FAST}`;
    b.setAttribute('aria-checked', String(det === detailMode));
    b.classList.toggle('on', det === detailMode);
  });
}

async function run() {
  if (!current || !found?.ok) return;
  stop();
  setSeg();
  const m = pickModels(found.models);
  const model = (detailMode ? m.detail : m.fast)!;
  const out = q<HTMLElement>('.ai-out');
  out.innerHTML = '';
  out.classList.remove('err');
  ac = new AbortController();
  const my = ac;
  const t0 = performance.now();
  const secs = () => ((performance.now() - t0) / 1000).toFixed(1);
  let text = '', first = false;
  // 模型還沒載入（第一次用、或閒置太久被卸載）→ 提示要等載入
  const loaded = await isLoaded(model);
  if (ac !== my) return;
  const wait = loaded === false
    ? `首次啟動需要先把模型載入顯示卡，約 10–30 秒，請稍候`
    : `${model} 準備中${detailMode ? '（詳細模式較慢，約數十秒）' : ''}`;
  setStatus(`<span class="ai-dot"></span>${wait}…`);
  tick = window.setInterval(() => {
    if (!first) setStatus(`<span class="ai-dot"></span>${wait}… ${secs()} 秒`);
    else setStatus(`<span class="ai-dot"></span>產生中… ${secs()} 秒`);
  }, 200);
  sync(true);
  let raf = 0;
  const paint = () => { raf = 0; out.innerHTML = toHtml(text); };
  try {
    await chat(model, current.build(detailMode), (d) => {
      if (!first) { first = true; out.classList.add('in'); }
      text += d;
      if (!raf) raf = requestAnimationFrame(paint);
    }, my.signal);
    if (ac !== my) return;
    cancelAnimationFrame(raf); paint();
    stop(`完成 · ${secs()} 秒 · ${model}`);
  } catch (e) {
    if (my.signal.aborted) { cancelAnimationFrame(raf); paint(); return; }
    stop('');
    const msg = (e as Error).message || '';
    if (/fetch|network|load failed/i.test(msg)) { showHelp('offline'); return; }
    out.classList.add('err');
    out.innerHTML = `產生失敗：${msg.replace(/</g, '&lt;')}${/not found/i.test(msg) ? `<br>這個模型還沒下載，可在 PowerShell 執行 <code>ollama pull ${model}</code>。` : ''}`;
  }
}

/** 連不上時的設定教學 */
function showHelp(reason: string) {
  stop('');
  sync(false);
  q<HTMLElement>('#ai-again').hidden = true;
  setSeg();
  const head = reason === 'denied'
    ? '瀏覽器擋住了這個網站連到你電腦上的 Ollama。'
    : reason === 'nomodel'
      ? 'Ollama 有開，但還沒有可用的模型。'
      : '連不到你電腦上的 Ollama（http://localhost:11434）。';
  setStatus(`<span class="ai-warn">${head}</span>`);
  q<HTMLElement>('.ai-out').innerHTML = `<div class="ai-help">
    <p>請照順序檢查，做完按「重新偵測」：</p>
    <ol>
      <li${reason === 'nomodel' ? ' class="hl"' : ''}><b>確認 Ollama 有開、有模型</b>：工作列右下角要有 Ollama 圖示。在 PowerShell 執行 <code>ollama list</code>，要看到 <code>${FAST}</code>（沒有的話執行 <code>ollama pull ${FAST}</code>）${ALLOW_DETAIL ? `；「詳細」模式另需 <code>${DETAIL}</code>` : ''}。</li>
      <li${reason === 'offline' || reason === 'timeout' ? ' class="hl"' : ''}><b>允許這個網站連到 Ollama</b>：在 PowerShell 執行下面這行（只要做一次）：
        <div class="ai-cmd"><code>${CMD.replace(/</g, '&lt;')}</code><button class="btn subtle" id="ai-copy">複製</button></div>
        然後在右下角 Ollama 圖示按右鍵 →「Quit Ollama」，再從開始選單重新打開 Ollama（設定要重開才生效）。</li>
      <li${reason === 'denied' ? ' class="hl"' : ''}><b>瀏覽器權限</b>：Chrome／Edge 問「要允許這個網站存取區域網路上的裝置嗎」時按「允許」。之前按過封鎖的話：點網址列左邊的圖示 → 網站設定 → 把「本機網路存取」改成允許，再重新整理頁面。</li>
    </ol>
    <div class="ai-help-act"><button class="btn" id="ai-redetect">重新偵測</button><span class="ai-copied" aria-live="polite"></span></div>
  </div>`;
  q<HTMLElement>('.ai-out').classList.add('in');
  q('#ai-copy').addEventListener('click', async () => {
    const tip = q<HTMLElement>('.ai-copied');
    try { await navigator.clipboard.writeText(CMD); tip.textContent = '已複製指令'; } catch { tip.textContent = '無法自動複製，請手動選取'; }
    tip.classList.remove('on'); void tip.offsetWidth; tip.classList.add('on');
  });
  q('#ai-redetect').addEventListener('click', () => start());
}
