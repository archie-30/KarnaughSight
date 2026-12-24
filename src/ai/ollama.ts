/**
 * 本地 Ollama 連線（階段 4）。AI 只負責「用白話解釋程式算好的結果」，不參與化簡、畫圖、模擬。
 * 網頁在 GitHub Pages（https），直接連使用者電腦上的 http://localhost:11434。
 * 新版 Chrome／Edge 會對「公開網站連本機」跳出「區域網路存取」權限詢問，fetch 要標 targetAddressSpace: 'loopback'。
 */
export const OLLAMA = 'http://localhost:11434';
export const FAST = 'gemma4:latest';
export const DETAIL = 'gemma4:26b';

type Init = RequestInit & { targetAddressSpace?: 'loopback' };
const lfetch = (path: string, init: Init = {}) => fetch(`${OLLAMA}${path}`, { ...init, targetAddressSpace: 'loopback' } as RequestInit);

export type Detect = { ok: true; models: string[] } | { ok: false; reason: 'offline' | 'timeout' | 'denied' };

/** 權限被使用者擋掉時（瀏覽器支援才查得到） */
async function lnaDenied(): Promise<boolean> {
  try {
    const st = await navigator.permissions.query({ name: 'loopback-network' as PermissionName });
    return st.state === 'denied';
  } catch { return false; }
}

/** 偵測 Ollama 與已安裝模型（GET /api/tags） */
export async function detect(timeoutMs = 2500, stop?: AbortSignal): Promise<Detect> {
  const ac = new AbortController();
  const t = window.setTimeout(() => ac.abort(), timeoutMs);
  stop?.addEventListener('abort', () => ac.abort(), { once: true });
  try {
    const r = await lfetch('/api/tags', { signal: ac.signal });
    if (!r.ok) return { ok: false, reason: 'offline' };
    const j = (await r.json()) as { models?: { name: string }[] };
    return { ok: true, models: (j.models ?? []).map((m) => m.name) };
  } catch (e) {
    if (await lnaDenied()) return { ok: false, reason: 'denied' };
    return { ok: false, reason: (e as Error).name === 'AbortError' ? 'timeout' : 'offline' };
  } finally { window.clearTimeout(t); }
}

/** 模型是否已載入記憶體（GET /api/ps）；沒載入時第一次回覆要先載入，會慢 10–30 秒 */
export async function isLoaded(model: string): Promise<boolean | null> {
  try {
    const r = await lfetch('/api/ps');
    if (!r.ok) return null;
    const j = (await r.json()) as { models?: { name: string; model?: string }[] };
    return (j.models ?? []).some((m) => m.name === model || m.model === model);
  } catch { return null; }
}

/** 目前載入在記憶體的模型 */
export async function loadedModels(): Promise<string[]> {
  try {
    const r = await lfetch('/api/ps');
    if (!r.ok) return [];
    const j = (await r.json()) as { models?: { name: string }[] };
    return (j.models ?? []).map((m) => m.name);
  } catch { return []; }
}
/**
 * 把模型從顯示卡／記憶體卸載（keep_alive 0），並等到真的卸掉（預設最多 20 秒）。
 * 模型正在載入時，Ollama 會等它載完才處理這個請求，所以中途停止載入也是送這個。
 */
export async function unload(model: string, maxMs = 20000): Promise<void> {
  try { await lfetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, keep_alive: 0 }) }); } catch { /* 沒開就算了 */ }
  const t0 = performance.now();
  while (performance.now() - t0 < maxMs) {
    if (!(await loadedModels()).includes(model)) return;
    await new Promise((r) => setTimeout(r, 400));
  }
}
/**
 * 關掉網頁時卸載模型：頁面關閉後不能等回應，用 keepalive 送出就好。
 * 不加 Content-Type（text/plain）→ 不需要 CORS 預檢，關閉時也送得出去；Ollama 照樣當 JSON 讀。
 */
export function unloadOnExit(models: string[]) {
  for (const model of models) {
    try { void lfetch('/api/generate', { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }), keepalive: true }).catch(() => {}); } catch { /* 沒開就算了 */ }
  }
}

/** 預先載入模型（不產生文字），回傳是否成功 */
export async function preload(model: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const r = await lfetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, keep_alive: '10m' }), signal });
    return r.ok;
  } catch { return false; }
}

/** 從已安裝的模型挑出「快速」與「詳細」 */
export function pickModels(models: string[]): { fast: string | null; detail: string | null } {
  const has = (m: string) => models.includes(m);
  const fast = has(FAST) ? FAST : models.find((m) => /^gemma4:(e4b|latest)/.test(m)) ?? models.find((m) => !/26b/.test(m)) ?? null;
  const detail = has(DETAIL) ? DETAIL : models.find((m) => /26b/.test(m)) ?? null;
  return { fast, detail };
}

export interface ChatMsg { role: 'system' | 'user' | 'assistant'; content: string }

/**
 * 串流對話（POST /api/chat，回應是一行一個 JSON）。
 * 只取 message.content；message.thinking（思考過程）不顯示。可用 signal 中斷。
 */
export async function chat(model: string, messages: ChatMsg[], onDelta: (text: string) => void, signal: AbortSignal, onThink?: (chars: number) => void): Promise<void> {
  const body = (think: boolean) => JSON.stringify({ model, messages, stream: true, ...(think ? { think: false } : {}), options: { num_ctx: 8192, temperature: 0.3 } });
  let r = await lfetch('/api/chat', { method: 'POST', body: body(true), signal });
  // 少數模型不接受 think 參數 → 拿掉再試一次
  if (r.status === 400) r = await lfetch('/api/chat', { method: 'POST', body: body(false), signal });
  if (!r.ok || !r.body) {
    let msg = `HTTP ${r.status}`;
    try { msg = ((await r.json()) as { error?: string }).error ?? msg; } catch { /* 沒有 JSON */ }
    throw new Error(msg);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const j = JSON.parse(line) as { message?: { content?: string; thinking?: string }; error?: string; done?: boolean };
      if (j.error) throw new Error(j.error);
      // 模型沒照 think:false 關掉思考：思考內容不顯示，但回報字數，畫面才不會像卡住
      if (j.message?.thinking) onThink?.(j.message.thinking.length);
      if (j.message?.content) onDelta(j.message.content);
    }
  }
}

/** 模型常輸出 LaTeX（$\bar{B}$）：一律轉成撇號寫法 B'，乘號省略、或用 + */
export function cleanMath(s: string): string {
  let t = s;
  t = t.replace(/\\(?:overline|bar)\s*\{\s*([A-Ea-e])\s*\}/g, "$1'");
  t = t.replace(/\\(?:overline|bar)\s*\{([^{}]+)\}/g, (_, x: string) => `(${x.replace(/\s+/g, '')})'`);
  t = t.replace(/\\(?:overline|bar)\s+([A-Ea-e])/g, "$1'");
  t = t.replace(/\\neg\s*([A-Ea-e])/g, "$1'").replace(/¬\s*([A-Ea-e])/g, "$1'");
  t = t.replace(/([A-Ea-e])[̄̅]/g, "$1'");
  t = t.replace(/\\text\{([^{}]*)\}|\\mathrm\{([^{}]*)\}/g, (_, a?: string, b?: string) => a ?? b ?? '');
  t = t.replace(/\s*\\(?:cdot|times|land|wedge)\s*/g, '').replace(/\s*[⋅·∧]\s*/g, '');
  t = t.replace(/\s*\\(?:lor|vee)\s*/g, '+').replace(/\s*∨\s*/g, '+');
  t = t.replace(/\\left|\\right/g, '').replace(/\\[,;:! ]/g, '').replace(/\\\(|\\\)|\\\[|\\\]/g, '');
  t = t.replace(/\$+/g, '');
  return t;
}

/** 拆出回覆最後的「建議問題：A｜B｜C」；生成中途也先把這段藏起來 */
export function splitSuggest(text: string): { body: string; qs: string[] } {
  const m = /\n?\s*(?:\*\*)?建議(?:問題|追問)(?:\*\*)?\s*[:：]?(?:\*\*)?\s*([\s\S]*)$/.exec(text);
  if (!m) return { body: text.trimEnd(), qs: [] };
  const qs = m[1]
    .split(/[|｜\n]/)
    .map((x) => cleanMath(x).replace(/^\s*(?:[-*•]|\d+[.、)]|[（(]?\d[）)])\s*/, '').replace(/\*\*/g, '').trim())
    .filter((x) => x.length >= 2 && x.length <= 40);
  return { body: text.slice(0, m.index).trimEnd(), qs };
}

/** 純文字（簡易 Markdown）→ 安全的 HTML：### 小標題、**粗體**、`代碼`、條列、段落；去掉表格線 */
export function toHtml(s: string): string {
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (x: string) => esc(x)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const endList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of cleanMath(s).split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*\|?\s*:?-{3,}/.test(line) || /^\s*-{3,}\s*$/.test(line)) continue;
    const h = /^\s*#{1,6}\s+(.*)$/.exec(line);
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*(\d+)[.、)]\s+(.*)$/.exec(line);
    if (h) { endList(); out.push(`<h4>${inline(h[1].replace(/\*\*/g, ''))}</h4>`); }
    else if (ul) { if (list !== 'ul') { endList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(ul[1])}</li>`); }
    else if (ol) { if (list !== 'ol') { endList(); out.push(`<ol start="${ol[1]}">`); list = 'ol'; } out.push(`<li>${inline(ol[2])}</li>`); }
    else if (!line.trim()) endList();
    else { endList(); out.push(`<p>${inline(line.replace(/\|/g, ' '))}</p>`); }
  }
  endList();
  return out.join('');
}
