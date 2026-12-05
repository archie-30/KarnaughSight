// 輸入框文字滾動：舊字從開頭一個個往上滾出，新字從開頭一個個由下往上滾入
export function rollText(input: HTMLInputElement, next: string, reduced: boolean) {
  const prev = input.value;
  input.value = next;
  if (reduced || prev === next) return;
  const host = input.parentElement as HTMLElement;
  host.querySelectorAll('.roll').forEach((e) => e.remove());
  const cs = getComputedStyle(input);
  const box = document.createElement('div');
  box.className = 'roll';
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = `left:${input.offsetLeft}px;top:${input.offsetTop}px;width:${input.offsetWidth}px;height:${input.offsetHeight}px;font:${cs.font};padding:0 ${cs.paddingRight} 0 ${cs.paddingLeft};border-radius:${cs.borderRadius}`;
  const step = Math.min(28, 420 / Math.max(prev.length, next.length, 1));
  const row = (text: string, cls: string, base: number) => {
    const r = document.createElement('div');
    r.className = 'roll-row';
    [...text].forEach((ch, i) => {
      const s = document.createElement('span');
      s.className = cls;
      s.textContent = ch;
      s.style.animationDelay = `${base + i * step}ms`;
      r.appendChild(s);
    });
    box.appendChild(r);
  };
  row(prev, 'ro', 0);
  row(next, 'ri', 140);
  input.classList.add('rolling');
  host.appendChild(box);
  const end = 140 + Math.max(prev.length, next.length) * step + 320;
  window.setTimeout(() => { box.remove(); input.classList.remove('rolling'); }, end);
}
