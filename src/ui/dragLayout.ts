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

/** FLIP：記下目前位置 → 變更 DOM → 讓其他區塊從舊位置滑到新位置（彈簧，500ms） */
// iOS 風格彈簧（阻尼比 0.8，約 1.5% 過衝，不來回晃）；不支援 linear() 的瀏覽器退回貝茲曲線
const SPRING = 'linear(0, 0.017 2.5%, 0.0612 5.0%, 0.124 7.5%, 0.1983 10.0%, 0.2786 12.5%, 0.3609 15.0%, 0.4418 17.5%, 0.5191 20.0%, 0.5913 22.5%, 0.6575 25.0%, 0.717 27.5%, 0.7698 30.0%, 0.8159 32.5%, 0.8557 35.0%, 0.8895 37.5%, 0.9178 40.0%, 0.9413 42.5%, 0.9603 45.0%, 0.9756 47.5%, 0.9876 50.0%, 0.9967 52.5%, 1.0036 55.0%, 1.0085 57.5%, 1.0118 60.0%, 1.0138 62.5%, 1.0149 65.0%, 1.0152 67.5%, 1.0149 70.0%, 1.0142 72.5%, 1.0132 75.0%, 1.0121 77.5%, 1.0109 80.0%, 1.0096 82.5%, 1.0084 85.0%, 1.0072 87.5%, 1.0062 90.0%, 1.0052 92.5%, 1.0043 95.0%, 1.0035 97.5%, 1)';
const SMOOTH = 'linear(0, 0.0183 2.5%, 0.0643 5.0%, 0.1269 7.5%, 0.1984 10.0%, 0.2734 12.5%, 0.3482 15.0%, 0.4202 17.5%, 0.4879 20.0%, 0.5504 22.5%, 0.6074 25.0%, 0.6586 27.5%, 0.7044 30.0%, 0.7449 32.5%, 0.7806 35.0%, 0.8118 37.5%, 0.839 40.0%, 0.8625 42.5%, 0.8829 45.0%, 0.9004 47.5%, 0.9155 50.0%, 0.9284 52.5%, 0.9394 55.0%, 0.9488 57.5%, 0.9568 60.0%, 0.9636 62.5%, 0.9693 65.0%, 0.9742 67.5%, 0.9783 70.0%, 0.9818 72.5%, 0.9847 75.0%, 0.9872 77.5%, 0.9893 80.0%, 0.991 82.5%, 0.9925 85.0%, 0.9937 87.5%, 0.9948 90.0%, 0.9956 92.5%, 0.9964 95.0%, 0.997 97.5%, 1)';
const ok = CSS.supports('animation-timing-function', SPRING);
export const EASE = ok ? SPRING : 'cubic-bezier(0.34, 1.15, 0.64, 1)';
export const EASE_SMOOTH = ok ? SMOOTH : 'cubic-bezier(0.22, 1, 0.36, 1)';
export const DUR = 500;
export const DUR_SMOOTH = 450;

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
