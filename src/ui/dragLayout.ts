// 區塊拖曳排版：按住標題左側色條拖動，可換位置或換欄；排版存在 localStorage。
// 不使用函式庫：Pointer Events + FLIP 動畫（Web Animations API）。
export interface Layout { left: string[]; right: string[] }

const KEY = 'ks-layout-v1';
export const DEFAULT_LAYOUT: Layout = {
  left: ['p-expr', 'p-map', 'p-tt'],
  right: ['p-res', 'p-circ'],
};
const clone = (l: Layout): Layout => ({ left: [...l.left], right: [...l.right] });

function sanitize(x: unknown): Layout {
  const all = [...DEFAULT_LAYOUT.left, ...DEFAULT_LAYOUT.right];
  const o = x as { left?: unknown; right?: unknown } | null;
  if (o && Array.isArray(o.left) && Array.isArray(o.right)) {
    const flat = [...o.left, ...o.right] as string[];
    if (flat.length === all.length && all.every((id) => flat.filter((f) => f === id).length === 1)) {
      return { left: o.left as string[], right: o.right as string[] };
    }
  }
  return clone(DEFAULT_LAYOUT);
}

export function loadLayout(): Layout {
  try { return sanitize(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return clone(DEFAULT_LAYOUT); }
}
const saveLayout = (l: Layout) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* 無痕模式等情況略過 */ } };

const cols = () => [...document.querySelectorAll<HTMLElement>('.col')];
const ids = (col: HTMLElement) => [...col.children].filter((c) => c.classList.contains('panel')).map((c) => c.id);
export const readLayout = (): Layout => {
  const [l, r] = cols();
  return { left: ids(l), right: ids(r) };
};
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sameLayout = (a: Layout, b: Layout) => JSON.stringify(a) === JSON.stringify(b);

function syncReset() {
  const btn = document.querySelector<HTMLButtonElement>('#reset-layout');
  if (btn) btn.disabled = sameLayout(readLayout(), DEFAULT_LAYOUT);
}

export function applyLayout(l: Layout) {
  const [left, right] = cols();
  const byId = (id: string) => document.getElementById(id)!;
  l.left.forEach((id) => left.appendChild(byId(id)));
  l.right.forEach((id) => right.appendChild(byId(id)));
  syncReset();
}

/** FLIP：記下目前位置 → 變更 DOM → 讓其他區塊從舊位置滑到新位置（彈簧，460ms） */
// 彈簧緩動（阻尼振盪，約 16 趴過衝）；不支援 linear() 的瀏覽器退回單次過衝的貝茲曲線
const SPRING = 'linear(0.000, 0.218 3.8%, 0.459 7.7%, 0.687 11.5%, 0.878 15.4%, 1.023 19.2%, 1.119 23.1%, 1.170 26.9%, 1.185 30.8%, 1.173 34.6%, 1.145 38.5%, 1.109 42.3%, 1.071 46.2%, 1.037 50.0%, 1.010 53.8%, 0.990 57.7%, 0.978 61.5%, 0.972 65.4%, 0.971 69.2%, 0.974 73.1%, 0.979 76.9%, 0.985 80.8%, 0.991 84.6%, 0.996 88.5%, 1.000 92.3%, 1.002 96.2%, 1)';
export const EASE = CSS.supports('animation-timing-function', SPRING) ? SPRING : 'cubic-bezier(0.34, 1.56, 0.64, 1)';
export const DUR = 460;

export function flip(mutate: () => void, skip?: HTMLElement) {
  const panels = [...document.querySelectorAll<HTMLElement>('.panel')].filter((p) => p !== skip);
  const first = new Map(panels.map((p) => [p, p.getBoundingClientRect()])); // 含進行中動畫的當下位置
  panels.forEach((p) => p.getAnimations().forEach((a) => a.cancel())); // 取消舊動畫，才能量到真正的版面位置
  mutate();
  if (reduced()) return;
  for (const p of panels) {
    const a = first.get(p)!, b = p.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    p.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: DUR, easing: EASE });
  }
}

export function resetLayout() {
  flip(() => applyLayout(DEFAULT_LAYOUT));
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  syncReset();
}

const commit = () => { saveLayout(readLayout()); syncReset(); };

export function initDrag() {
  document.querySelector('#reset-layout')?.addEventListener('click', resetLayout);
  syncReset();

  document.addEventListener('pointerdown', (e) => {
    const grip = (e.target as Element).closest<HTMLElement>('.grip');
    if (!grip || e.button !== 0) return;
    const panel = grip.closest<HTMLElement>('.panel')!;
    e.preventDefault();
    const r = panel.getBoundingClientRect();
    const offX = e.clientX - r.left, offY = e.clientY - r.top;
    const ph = document.createElement('div');
    ph.className = 'ph';
    ph.style.height = `${r.height}px`;
    panel.after(ph);
    panel.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;`;
    panel.classList.add('dragging');
    document.body.classList.add('is-dragging');
    grip.setPointerCapture(e.pointerId);

    let raf = 0;
    let last: PointerEvent | null = null;
    const follow = () => {
      raf = 0;
      if (last) panel.style.transform = `translate(${last.clientX - offX - r.left}px, ${last.clientY - offY - r.top}px)`;
    };
    const move = (ev: PointerEvent) => {
      last = ev;
      if (!raf) raf = requestAnimationFrame(follow);
      // 最近的欄
      const dist = (c: HTMLElement) => {
        const b = c.getBoundingClientRect();
        const dx = Math.max(b.left - ev.clientX, 0, ev.clientX - b.right);
        const dy = Math.max(b.top - ev.clientY, 0, ev.clientY - b.bottom);
        return dx * dx + dy * dy;
      };
      const col = cols().reduce((a, b) => (dist(b) < dist(a) ? b : a));
      const sibs = [...col.children].filter((c) => c.classList.contains('panel') && c !== panel) as HTMLElement[];
      const desired = sibs.find((s) => { const b = s.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }) ?? null;
      let next = ph.nextElementSibling;
      if (next === panel) next = panel.nextElementSibling;
      if (ph.parentElement === col && next === desired) return;
      flip(() => col.insertBefore(ph, desired), panel);
    };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      cancelAnimationFrame(raf);
      const from = panel.getBoundingClientRect();
      panel.style.cssText = '';
      panel.classList.remove('dragging');
      ph.replaceWith(panel);
      document.body.classList.remove('is-dragging');
      const to = panel.getBoundingClientRect();
      if (!reduced()) {
        panel.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], { duration: DUR, easing: EASE });
      }
      commit();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });

  // 鍵盤：聚焦色條後用方向鍵移動
  document.addEventListener('keydown', (e) => {
    const grip = (e.target as Element).closest<HTMLElement>('.grip');
    if (!grip || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const panel = grip.closest<HTMLElement>('.panel')!;
    const col = panel.parentElement as HTMLElement;
    const [left, right] = cols();
    flip(() => {
      if (e.key === 'ArrowUp' && panel.previousElementSibling) col.insertBefore(panel, panel.previousElementSibling);
      else if (e.key === 'ArrowDown' && panel.nextElementSibling) panel.nextElementSibling.after(panel);
      else if (e.key === 'ArrowLeft' && col === right) {
        const i = Math.min([...right.children].indexOf(panel), left.children.length);
        left.insertBefore(panel, left.children[i] ?? null);
      } else if (e.key === 'ArrowRight' && col === left) {
        const i = Math.min([...left.children].indexOf(panel), right.children.length);
        right.insertBefore(panel, right.children[i] ?? null);
      }
    });
    commit();
    grip.focus();
  });
}
