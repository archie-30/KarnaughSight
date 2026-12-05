// 把畫面上的 SVG 存成 PNG：複製一份、把 CSS 算出來的樣式寫進每個元素，再畫到 canvas 上（2 倍解析度）
const PROPS = [
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'opacity', 'display', 'visibility', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'paint-order', 'filter',
];

/** 由 src（畫面上的 SVG 或其中一個 g）做出獨立的 SVG 字串 */
function standalone(src: SVGGraphicsElement, box: { x: number; y: number; width: number; height: number }, bg: string): string {
  const clone = src.cloneNode(true) as SVGGraphicsElement;
  const a = [src, ...src.querySelectorAll('*')], b = [clone, ...clone.querySelectorAll('*')];
  a.forEach((el, i) => {
    const cs = getComputedStyle(el), t = b[i] as SVGElement;
    let st = '';
    for (const p of PROPS) { const v = cs.getPropertyValue(p); if (v) st += `${p}:${v};`; }
    // 動畫中途的狀態不要帶進圖片：一律用最終樣子
    st += 'animation:none;transition:none;';
    if (p0(cs.getPropertyValue('opacity')) < 1 && el.closest('.bb-st, .bb-in')) st += 'opacity:1;';
    t.setAttribute('style', st);
    t.removeAttribute('class');
  });
  // 外層的 g 可能帶平移縮放（工作平面的視角），圖片裡不要
  if (clone.tagName.toLowerCase() === 'g') clone.removeAttribute('transform');
  const inner = clone.tagName.toLowerCase() === 'svg' ? clone.innerHTML : clone.outerHTML;
  const pad = 12;
  const vb = `${box.x - pad} ${box.y - pad} ${box.width + 2 * pad} ${box.height + 2 * pad}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${box.width + 2 * pad}" height="${box.height + 2 * pad}"><rect x="${box.x - pad}" y="${box.y - pad}" width="${box.width + 2 * pad}" height="${box.height + 2 * pad}" fill="${bg}"/>${inner}</svg>`;
}
const p0 = (v: string) => (v === '' ? 1 : parseFloat(v));

/** 存成 PNG 並下載。scale：解析度倍數 */
export async function exportPng(src: SVGGraphicsElement, filename: string, opts: { box?: DOMRect | { x: number; y: number; width: number; height: number }; bg?: string; scale?: number } = {}) {
  const box = opts.box ?? src.getBBox();
  const svgText = standalone(src, box, opts.bg ?? '#ffffff');
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('圖片產生失敗')); img.src = url; });
    const k = opts.scale ?? 2;
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    const g = cv.getContext('2d')!;
    g.scale(k, k);
    g.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('圖片產生失敗');
    download(blob, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 觸發瀏覽器下載 */
export function download(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
