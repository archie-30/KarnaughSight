import {
  ALL_HOLES, BOARDS, BOARD_DY, holeName, netKey as netKeyOf, BX, COLS, GAP, setCols, P, WORLD_H, isRailCol, derive, flipW, localPin, holePos, IC_INFO, insertedHoles, insertion, isIC, pinDefs, pinPos, simulate, stripHole,
  type BWire, type Board, type End, type Hole, type LedState, type Part, type PartType,
} from '../logic/breadboard';
import { coverToString, minimize } from '../logic/qm';
import { autoBuild, type AutoResult, type Lit } from '../logic/autoWire';
import { exportPng } from './exportImage';
import { renderKmap } from './kmapView';
import { AI_ICON, openAi } from '../ai/aiPanel';
import { boardPrompt, FALLBACK } from '../ai/prompts';
import { cellMinterm, layoutFor } from '../logic/kmap';

export interface BbHooks {
  getMain: () => { vars: string[]; values: number[] };
  /** 在主畫面的卡諾圖上標出和接線結果不同的格子（最小項編號） */
  markDiff?: (ms: number[]) => void;
  sendExpr: (expr: string) => void;
  reduced: () => boolean;
  /** 上一步／下一步是否可用（標題列按鈕共用） */
  histChanged?: (canUndo: boolean, canRedo: boolean) => void;
}

// Tinkercad 跳線色票（黑、紅、橘、黃、綠、青、藍、紫、粉、棕、灰、白）
const WIRE_COLORS = ['#3C4043', '#E72324', '#FD8002', '#FAE005', '#45B44D', '#75CDDB', '#009CE5', '#7E3C96', '#D72A86', '#A77C51', '#979FA2', '#FFFFFF'];
const LED_COLORS = ['#e5484d', '#2e9e5b', '#e0a100', '#2f81d8'];
const fmtOhm = (o: number, short = false) => (o >= 1000 ? `${o / 1000}k` : `${o}`) + (short ? '' : ' Ω');
const OHMS = [100, 220, 330, 1000, 4700, 10000];
const SW_LABELS = 'ABCDE';
const LED_LABELS = 'FGHJ';

interface Item { type: PartType; name: string; sub: string; cat: string; kw: string }
const ITEMS: Item[] = [
  { type: '7404', name: '74HC04', sub: '六組 NOT 反相器', cat: '邏輯 IC', kw: '7404 not inverter 反相' },
  { type: '7408', name: '74HC08', sub: '四組 AND 且閘', cat: '邏輯 IC', kw: '7408 and 且' },
  { type: '7432', name: '74HC32', sub: '四組 OR 或閘', cat: '邏輯 IC', kw: '7432 or 或' },
  { type: '7400', name: '74HC00', sub: '四組 NAND 反且閘', cat: '邏輯 IC', kw: '7400 nand 反且' },
  { type: '7402', name: '74HC02', sub: '四組 NOR 反或閘', cat: '邏輯 IC', kw: '7402 nor 反或' },
  { type: '7486', name: '74HC86', sub: '四組 XOR 互斥或', cat: '邏輯 IC', kw: '7486 xor 互斥' },
  { type: 'DIP', name: 'DIP 開關', sub: '4 位，跨在溝槽上當輸入', cat: '輸入輸出', kw: 'dip switch input 輸入 開關' },
  { type: 'SW', name: '撥動開關', sub: '單一輸入：撥到左或右', cat: '輸入輸出', kw: 'switch input 輸入 開關' },
  { type: 'LED', name: 'LED', sub: '輸出：長腳是陽極', cat: '輸入輸出', kw: 'led output 輸出 燈' },
  { type: 'RES', name: '電阻', sub: '220 Ω，LED 要串聯一顆', cat: '被動元件', kw: 'resistor 電阻' },
  { type: 'BAT', name: '電源供應器', sub: '5.00 V，紅＋ 黑－', cat: '電源', kw: 'power supply battery 電源 電池' },
];
/** 麵包板也是零件：中型 30 欄、大型 63 欄（同 Tinkercad） */
const BOARD_ITEMS = [
  { cols: 30, name: '麵包板（中）', sub: '30 欄；拖到板上換尺寸，拖到下方加第 2 塊' },
  { cols: 63, name: '麵包板（大）', sub: '63 欄；拖到板上換尺寸，拖到下方加第 2 塊' },
];

// 電阻色環（兩位有效數字 + 倍率 + 金）
const BAND = ['#1a1a1a', '#7a4a21', '#d33', '#e8802a', '#e8c92a', '#2e9e5b', '#2f6fd8', '#8a4fd0', '#888', '#fff'];
function bands(ohms: number): string[] {
  let e = 0, v = ohms;
  while (v >= 100) { v /= 10; e++; }
  v = Math.round(v);
  return [BAND[Math.floor(v / 10) % 10], BAND[v % 10], BAND[Math.min(9, e)], '#c9a227'];
}

const icName = (t: string) => `74HC${t.slice(2)}`;
function partArt(p: Part): string {
  const t = p.type;
  if (isIC(t)) {
    // 扁平黑色本體＋上下兩排淺灰接腳（照 Tinkercad 範本比例）
    let s = '';
    for (let i = 0; i < 7; i++) s += `<rect class="bb-leg" x="${i * P - 2.4}" y="-2.5" width="4.8" height="9"/><rect class="bb-leg" x="${i * P - 2.4}" y="${GAP - 6.5}" width="4.8" height="9"/>`;
    s += `<rect class="bb-icb" x="-9" y="5.5" width="${6 * P + 18}" height="${GAP - 11}" rx="1.2"/><path class="bb-notch" d="M-9 ${GAP / 2 - 5}a5 5 0 0 1 0 10z"/><circle class="bb-dot" cx="-3.5" cy="${GAP - 10.5}" r="2"/>`;
    s += `<text class="bb-ict" x="${3 * P + 1}" y="${GAP / 2 + 3.6}" text-anchor="middle">${icName(t)}</text>`;
    return s;
  }
  switch (t) {
    case 'DIP': {
      // 藍色 4 位 DIP：上排腳在＋軌、下排腳在 i 排，本體蓋住兩排腳
      let s = `<rect class="bb-dipb" x="-8.5" y="-8" width="${3 * P + 17}" height="${GAP + 15}" rx="1"/><text class="bb-dipt" x="-6" y="1">ON</text>`;
      for (let k = 0; k < 4; k++) {
        const on = ((p.bits ?? 0) >> k) & 1;
        s += `<rect class="bb-slot" x="${k * P - 3.8}" y="6" width="7.6" height="24"/><rect class="bb-slide${on ? ' on' : ''}" data-k="${k}" x="${k * P - 3.8}" y="${on ? 6 : 19}" width="7.6" height="11"/><text class="bb-dipn${on ? ' on' : ''}" x="${k * P}" y="${GAP + 3}" text-anchor="middle">${k + 1}</text>`;
      }
      return s;
    }
    case 'LED':
      // 照 Tinkercad：高圓頂燈帽（直身＋半圓頂）、窄凸緣、兩支灰腳（長腳＝陽極，中間有一個折）、左側一條淡亮面；
      // 熄滅是暗紅，亮起時整顆變亮色（不加光暈）
      return `<path class="bb-wl led" d="M0 0V-7L4 -13V-24"/><path class="bb-wl led" d="M${P} 0V-10L${P - 4} -16V-24"/>` + // 兩腳從燈帽下方往外張開到接腳
        `<g class="bb-ledg" style="--c:${p.color ?? LED_COLORS[0]}"><rect class="bb-ledrim" x="-3" y="-26.5" width="${P + 6}" height="3.5" rx=".8"/>` +
        `<path class="bb-dome" d="M-1.5 -26V-39a8.5 8.5 0 0 1 17 0v13z"/><rect class="bb-ledhi" x="1" y="-43" width="2.6" height="13" rx="1.3"/></g>`;
    case 'RES': {
      const bs = bands(p.ohms ?? 220);
      return `<path class="bb-wl res" d="M0 0H${4 * P}"/><rect class="bb-resb" x="${P * 1.05}" y="-5.4" width="${P * 1.9}" height="10.8" rx="5.4"/>${bs.map((c, i) => `<rect x="${P * 1.05 + 5.5 + i * 4.8}" y="-5.4" width="2" height="10.8" fill="${c}"/>`).join('')}`;
    }
    case 'SW':
      // 撥動開關：大小適中；撥到右邊（1）時撥桿變藍、上方顯示 ON
      return [0, 1, 2].map((i) => `<rect class="bb-leg" x="${i * P - 1.5}" y="-4" width="3" height="5"/>`).join('') +
        `<rect class="bb-swb" x="-6" y="-19" width="${2 * P + 12}" height="16" rx="2"/>` +
        `<rect class="bb-swt" x="-2" y="-15" width="${2 * P + 4}" height="8" rx="1.5"/>` +
        `<g class="bb-knob${p.v ? ' on' : ''}" transform="translate(${p.v ? P + 1 : -1} 0)"><rect x="0" y="-17" width="${P + 1}" height="12" rx="1.5"/><path d="M4.5 -14v6M7.5 -14v6M10.5 -14v6"/></g>`;
    default:
      // 實驗室電源供應器：原點 = 紅色＋接線柱，黑色－在右邊一格
      return `<rect class="bb-psu" x="-74" y="-120" width="150" height="132" rx="3"/><rect class="bb-psu2" x="-74" y="-30" width="150" height="42" rx="0"/>
        <rect class="bb-lcd" x="-66" y="-112" width="88" height="32"/><text class="bb-lcdt" x="-59" y="-89">5.00 V</text>
        <rect class="bb-lcd" x="-66" y="-72" width="88" height="32"/><text class="bb-lcdt bb-amp" x="-59" y="-49">0.00 mA</text>
        <circle class="bb-knobc" cx="48" cy="-96" r="12"/><path class="bb-knobl" d="M48 -96l-6 7"/><circle class="bb-knobc" cx="48" cy="-56" r="12"/><path class="bb-knobl" d="M48 -56l-6 7"/><circle cx="66" cy="-112" r="2" fill="#4caf50"/>
        <rect class="bb-onsw" x="-64" y="-6" width="30" height="13" rx="6.5"/><circle cx="-41" cy="0.5" r="5.5" fill="#4a4a4a"/><text class="bb-psut" x="-59" y="3">ON</text>
        <text class="bb-psut" x="${P + 22}" y="-8">VOLTAGE</text><text class="bb-psut" x="${P + 22}" y="-2">SUPPLY</text>
        <circle cx="0" cy="0" r="5.5" fill="#e53935"/><circle cx="0" cy="0" r="2.2" fill="#8e1b1b"/><circle cx="${P}" cy="0" r="5.5" fill="#424242"/><circle cx="${P}" cy="0" r="2.2" fill="#111"/>`;
  }
}
/** 零件外框（世界座標，未旋轉）：用來決定「符合畫面」的範圍 */
function partBox(p: Part): { x0: number; y0: number; x1: number; y1: number } {
  const b0 = partBox0(p);
  if (!p.flip) return b0;
  const W = flipW(p.type);
  return { x0: W - b0.x1, y0: b0.y0, x1: W - b0.x0, y1: b0.y1 };
}
/** 鏡射用的 SVG 變換（放在旋轉之後、零件圖之前） */
const mirTf = (p: Part) => (p.flip ? ` translate(${flipW(p.type)} 0) scale(-1 1)` : '');
function partBox0(p: Part): { x0: number; y0: number; x1: number; y1: number } {
  if (p.type === 'BAT') return { x0: -78, y0: -124, x1: 80, y1: 16 };
  if (p.type === 'LED') return { x0: -8, y0: -64, x1: P + 8, y1: 4 };
  if (p.type === 'SW') return { x0: -10, y0: -40, x1: 2 * P + 10, y1: 4 };
  return { x0: -10, y0: -18, x1: 8 * P, y1: GAP + 6 };
}

export function initBreadboard(root: HTMLElement, hooks: BbHooks) {
  const b: Board = { parts: [], wires: [] };
  let nid = 1;
  type Sel = { k: 'part' | 'wire'; id: number } | null;
  let sel: Sel = null;
  let running = false;
  let freshPart = -1, freshWire = -1;
  /** 一鍵放上時的分段動畫：零件／跳線 id → 延遲（毫秒）。只用在下一次重繪 */
  let stageP = new Map<number, number>(), stageW = new Map<number, number>();
  const view = { x: 0, y: 0, k: 1 };
  let fitted = false;

  root.innerHTML = `
  <div class="bb-app">
    <div class="bb-stage">
      <div class="bb-card card">
        <div class="bb-bar" id="bb-bar" role="toolbar" aria-label="接線工具列">
          <div class="bb-grp">
            <button class="bb-tb" id="bb-del" title="刪除（Delete）" aria-label="刪除"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M6 2h4l.5 1H13v1.2H3V3h2.5zM4 5h8l-.6 8.2a1 1 0 0 1-1 .9H5.6a1 1 0 0 1-1-.9z"/></svg></button>
            <span class="bb-sep"></span>
            <button class="bb-tb" id="bb-rot" title="旋轉 30°（R）" aria-label="旋轉"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M8 2.5a5.5 5.5 0 1 0 5.2 7.3l-1.2-.4A4.2 4.2 0 1 1 8 3.8c1 0 1.9.4 2.6 1L9 6.5h4.2V2.3l-1.5 1.5A5.4 5.4 0 0 0 8 2.5z"/></svg></button>
            <button class="bb-tb" id="bb-flip" title="鏡射（M）" aria-label="鏡射"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M7.35 1.5h1.3v13h-1.3zM6 4v8L1.5 12zM10 4l4.5 8H10zm1.3 2.4v4.3h2.4z"/></svg></button>
            <div class="bb-colwrap"><button class="bb-tb wide" id="bb-col" title="線色（數字鍵 1–9）" aria-label="線色" aria-expanded="false"><span class="bb-colsw" id="bb-colsw"></span><svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor"><path d="M3.5 6 8 10.5 12.5 6z"/></svg></button><div class="bb-colpop" id="bb-colpop" role="menu"></div></div><div class="bb-colrow" id="bb-colrow" role="group" aria-label="線色"></div>
            <span class="bb-sep"></span>
            <button class="bb-tb" id="bb-fit" title="縮放至全部（F）" aria-label="縮放至全部"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M2 2h4v1.3H3.3V6H2zm8 0h4v4h-1.3V3.3H10zM2 10h1.3v2.7H6V14H2zm10.7 0H14v4h-4v-1.3h2.7z"/></svg></button>
          </div>
          <div class="bb-grp">
            <button class="btn subtle" id="bb-clear">清空</button>
            <button class="bb-pill" id="bb-run" aria-pressed="false"><svg class="bb-play" viewBox="0 0 16 16" width="13" height="13"><path id="bb-run-ic" d="M4 2.2v11.6L13.6 8z"/></svg><span id="bb-run-t">模擬</span></button>
          </div>
        </div>
        <div class="bb-canvas" id="bb-canvas"><div class="bb-busy" id="bb-busy" aria-hidden="true"><i></i></div>
          <svg id="bb-svg" class="bb-svg" role="application" aria-label="麵包板工作平面">
            <g id="bb-world"><g id="bb-static"></g><g id="bb-parts"></g><g id="bb-wires"></g><g id="bb-over"><g id="bb-guide"></g><g id="bb-tmpg"></g><g id="bb-hov"></g><g id="bb-aihl"></g></g></g>
          </svg>
          <div class="bb-tip" id="bb-tip" role="tooltip"></div>
          <div class="bb-insp" id="bb-insp" aria-live="polite"></div>
          <div class="bb-msg" id="bb-msg" aria-live="polite"></div>
        </div>
      </div>
      <aside class="bb-panel card" id="bb-panel">
        <div class="bb-resize" id="bb-resize" role="separator" aria-orientation="vertical" aria-label="拖動調整右欄寬度（雙擊恢復預設）" tabindex="0" title="拖動調整寬度，雙擊恢復預設"></div>
        <div class="bb-phead"><div class="bb-tabs" id="bb-tabs"><button class="on" data-tab="parts">零件</button><button data-tab="out">推導結果</button><button data-tab="steps">接線步驟</button><span class="bb-tabthumb"></span></div><button class="icon-btn bb-wreset" id="bb-wreset" title="恢復預設寬度" aria-label="恢復預設寬度" hidden><svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 1 1-5.4 6.6l1.3-.3A4.2 4.2 0 1 0 5 4.8L6.6 6.4H2.4V2.2L4 3.8A5.5 5.5 0 0 1 8 2.5z"/></svg></button></div>
        <div class="bb-tabbody" id="bb-parts-tab">
          <input id="bb-search" type="text" class="bb-search" placeholder="搜尋零件" autocomplete="off" spellcheck="false" />
          <div id="bb-list" class="bb-list"></div>
          <p class="bb-note">拖到麵包板上；IC 與 DIP 開關要跨在中央溝槽。電源供應器的紅、黑接線柱要拉跳線到＋、－電源軌。</p>
        </div>
        <div class="bb-tabbody" id="bb-out-tab" hidden></div>
        <div class="bb-tabbody" id="bb-steps-tab" hidden></div>
      </aside>
    </div>
  </div>`;
  const $ = <T extends Element>(s: string) => root.querySelector(s) as T;
  const svg = $<SVGSVGElement>('#bb-svg'), world = $<SVGGElement>('#bb-world'), gParts = $<SVGGElement>('#bb-parts'), gWires = $<SVGGElement>('#bb-wires');
  const canvas = $<HTMLElement>('#bb-canvas'), tip = $<HTMLElement>('#bb-tip'), insp = $<HTMLElement>('#bb-insp'), msg = $<HTMLElement>('#bb-msg');
  const reduced = hooks.reduced;

  // ---- 靜態：麵包板（欄數會隨「放到麵包板」變寬，所以做成函式） ----
  function drawStatic() {
    const L = BX - 22, Rr = BX + (COLS - 1) * P + 22;
    let one = `<rect class="bb-board" x="${L - 6}" y="5" width="${Rr - L + 12}" height="269"/>`;
    one += `<rect class="bb-groove" x="${L - 6}" y="131" width="${Rr - L + 12}" height="18"/>`;
    // 電源軌：每排 25 孔（5 孔一組），外側是 −（黑線）、內側是 ＋（紅線）；上下兩組各自獨立
    const rx0 = BX - 8, rx1 = BX + (COLS - 1) * P + 8;
    for (const [y, c] of [[14, 'k'], [42, 'r'], [238, 'k'], [266, 'r']] as const) one += `<rect class="bb-line ${c}" x="${rx0}" y="${y - 0.6}" width="${rx1 - rx0}" height="1.2"/>`;
    for (const [t, y, c] of [['−', 21, 'k'], ['+', 35, 'r'], ['−', 245, 'k'], ['+', 259, 'r']] as const)
      for (const x of [L + 4, Rr - 4]) one += `<text class="bb-sign ${c}" x="${x}" y="${y + 3}" text-anchor="middle">${t}</text>`;
    for (let c = 0; c < COLS; c++) for (const y of [52, 229]) one += `<text class="bb-lab" transform="translate(${BX + c * P} ${y}) rotate(-90)" text-anchor="middle" dy="1.8">${c + 1}</text>`;
    const rowLab = (l: string, y: number) => [L + 4, Rr - 4].map((x) => `<text class="bb-lab" transform="translate(${x} ${y}) rotate(-90)" text-anchor="middle" dy="1.8">${l}</text>`).join('');
    'jihgf'.split('').forEach((l, i) => { one += rowLab(l, holePos(stripHole(0, 0, i)).y); });
    'edcba'.split('').forEach((l, i) => { one += rowLab(l, holePos(stripHole(1, 0, i)).y); });
    void isRailCol;
    let s = '';
    for (let k = 0; k < BOARDS; k++) s += `<g transform="translate(0 ${k * BOARD_DY})">${one}</g>`;
    for (const h of ALL_HOLES) { const q = holePos(h); s += `<circle class="bb-hole" cx="${q.x}" cy="${q.y}" r="2.5"/>`; }
    $<SVGGElement>('#bb-static').innerHTML = s;
  }
  drawStatic();
  /** 換板寬（同時重畫板子）；寬度沒變就不動 */
  const useCols = (n: number, boards = 1) => { if (n !== COLS || boards !== BOARDS) { setCols(n, boards); drawStatic(); } };

  // ---- 座標 ----
  const applyView = () => world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  const toWorld = (cx: number, cy: number) => {
    const r = svg.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };
  const toScreen = (x: number, y: number) => {
    const r = svg.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    return { x: r.left - cr.left + view.x + x * view.k, y: r.top - cr.top + view.y + y * view.k };
  };
  function fitTarget() {
    const r = svg.getBoundingClientRect();
    const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [{ x0: BX - 30, y0: -8, x1: BX + (COLS - 1) * P + 30, y1: WORLD_H + 2 }]; // WORLD_H 已含第 2 塊
    for (const p of b.parts) {
      const bx = partBox(p), q = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const [dx, dy] of [[bx.x0, bx.y0], [bx.x1, bx.y0], [bx.x0, bx.y1], [bx.x1, bx.y1]]) {
        const a = (p.rot * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
        const x = p.x + dx * c - dy * sn, y = p.y + dx * sn + dy * c;
        q.x0 = Math.min(q.x0, x - 8); q.x1 = Math.max(q.x1, x + 8); q.y0 = Math.min(q.y0, y - 8); q.y1 = Math.max(q.y1, y + 8);
      }
      boxes.push(q);
    }
    const x0 = Math.min(...boxes.map((q) => q.x0)), x1 = Math.max(...boxes.map((q) => q.x1)), y0 = Math.min(...boxes.map((q) => q.y0)), y1 = Math.max(...boxes.map((q) => q.y1));
    // 麵包板約佔畫面 70% 寬，所有零件都要放得下；右上角讓出檢查器的位置，零件不會被蓋到
    // 檢查器正顯示時才讓位；沒顯示就完全置中（之前預先讓位會讓板子偏左）
    const boardW = (COLS - 1) * P + 56, IW = insp.classList.contains('in') ? 260 : 0, IH = 230;
    let k = Math.min((r.width * 0.7) / boardW, (r.width * 0.96) / (x1 - x0), (r.height * 0.88) / (y1 - y0));
    for (let i = 0; i < 40; i++, k *= 0.97) {
      let x = (r.width - (x1 - x0) * k) / 2 - x0 * k;
      const y = (r.height - (y1 - y0) * k) / 2 - y0 * k;
      // 上方會碰到檢查器的零件，右緣要在檢查器左邊
      const over = Math.max(0, ...boxes.slice(1).filter((q) => q.y0 * k + y < IH).map((q) => q.x1 * k + x - (r.width - IW)));
      const room = x0 * k + x - 12; // 左邊還能讓出的空間
      if (over <= room) { x -= over; return { k, x, y }; }
    }
    return { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k };
  }
  function fit() {
    const r = svg.getBoundingClientRect();
    if (!r.width) return;
    Object.assign(view, fitTarget());
    fitted = true;
    applyView();
    renderSelBar();
  }
  let autoFit = true;
  const fitAnim = () => { autoFit = true; animView(fitTarget()); };
  // 畫布大小改變（AI 側欄開關、右欄拖寬、視窗縮放）：保持畫面中心不動，板子不會偏到一邊
  let lastW = 0, lastH = 0;
  new ResizeObserver(() => {
    const r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // 使用者還沒自己拖動或縮放 → 跟著新大小重新置中縮放；動過 → 只保持中心
    if (fitted && lastW) { if (autoFit) Object.assign(view, fitTarget()); else { view.x += (r.width - lastW) / 2; view.y += (r.height - lastH) / 2; } applyView(); renderSelBar(); }
    lastW = r.width; lastH = r.height;
  }).observe(svg);
  const zoomAt = (f: number, sx: number, sy: number) => {
    autoFit = false;
    const w = toWorld(sx, sy);
    view.k = Math.max(0.5, Math.min(7, view.k * f));
    const r = svg.getBoundingClientRect();
    view.x = sx - r.left - w.x * view.k;
    view.y = sy - r.top - w.y * view.k;
    applyView();
    renderSelBar();
  };
  const animView = (to: { x: number; y: number; k: number }) => {
    if (reduced()) { Object.assign(view, to); applyView(); renderSelBar(); return; }
    const from = { ...view }, t0 = performance.now();
    const step = (t: number) => {
      const u = Math.min(1, (t - t0) / 220), e = 1 - Math.pow(1 - u, 4);
      view.x = from.x + (to.x - from.x) * e; view.y = from.y + (to.y - from.y) * e; view.k = from.k + (to.k - from.k) * e;
      applyView();
      if (u < 1) requestAnimationFrame(step); else renderSelBar();
    };
    requestAnimationFrame(step);
  };
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY); }, { passive: false });

  // ---- 輔助 ----
  const partOf = (id: number) => b.parts.find((p) => p.id === id)!;
  const endPos = (e: End) => ('h' in e ? holePos(e.h) : pinPos(partOf(e.p), e.n));
  const occupied = (except?: number): Set<Hole> => {
    const o = new Set<Hole>();
    insertedHoles(b).forEach((hs, id) => { if (id !== except) hs.forEach((h) => h && o.add(h)); });
    return o;
  };
  const say = (t: string) => {
    msg.textContent = t;
    msg.classList.add('on');
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => msg.classList.remove('on'), 2200);
  };
  // 跳線：貼平在板上的直線段；有折點時走折線（例如先往下再往右）
  /** 折線，轉角是小圓角 */
  const roundPath = (pts: { x: number; y: number }[], r: number) => {
    let d = `M${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
      const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y), rr = Math.min(r, l1 / 2, l2 / 2);
      if (rr < 0.5) { d += `L${p1.x} ${p1.y}`; continue; }
      d += `L${p1.x + ((p0.x - p1.x) * rr) / l1} ${p1.y + ((p0.y - p1.y) * rr) / l1}Q${p1.x} ${p1.y} ${p1.x + ((p2.x - p1.x) * rr) / l2} ${p1.y + ((p2.y - p1.y) * rr) / l2}`;
    }
    const L = pts[pts.length - 1];
    return `${d}L${L.x} ${L.y}`;
  };
  const wireD = (w: BWire, a = endPos(w.a), c = endPos(w.b)) => roundPath([a, ...(w.pts ?? []), c], w.thick ? 7 : 3);

  // ---- 渲染 ----
  let prevJ = new Set<string>();
  function renderParts() {
    const nowJ = new Set<string>();
    const sim = simulate(b);
    const insMap = insertedHoles(b);
    let s = '';
    for (const p of b.parts) {
      const cls = `bb-part t-${isIC(p.type) ? 'ic' : p.type}${sel?.k === 'part' && sel.id === p.id ? ' sel' : ''}${freshPart === p.id ? ' bb-in' : ''}${stageP.has(p.id) ? ' bb-st' : ''}`;
      const lab = p.label ? `<text class="bb-lab2" transform="rotate(${-p.rot})" x="${p.type === 'SW' ? P : p.type === 'LED' ? P / 2 : 0}" y="${p.type === 'LED' ? -53 : p.type === 'SW' ? -33 : -20}" text-anchor="middle">${p.label}</text>` : '';
      const pins = pinDefs(p.type).map((_, n) => `<circle class="bb-pin" data-pin="${p.id}:${n}" cx="${pinDefs(p.type)[n].dx}" cy="${pinDefs(p.type)[n].dy}" r="2.4"/>`).join('');
      // 電阻、LED 的腳：插進孔顯示深色方塊（看得出有對到格子），在板上卻沒插進孔顯示紅圈
      let ends = '';
      if (p.type === 'RES' || p.type === 'LED') {
        const hs = insMap.get(p.id);
        pinDefs(p.type).forEach((d, n) => {
          const wp = pinPos(p, n);
          if (hs?.[n]) { ends += `<rect class="bb-pinin" x="${d.dx - 2.3}" y="${d.dy - 2.3}" width="4.6" height="4.6" rx=".8"/>`; return; }
          const wired = b.wires.some((w) => [w.a, w.b].some((e) => 'p' in e && e.p === p.id && e.n === n));
          const touch = b.parts.some((o) => o.id !== p.id && pinDefs(o.type).some((_, m) => !insMap.get(o.id)?.[m] && Math.hypot(pinPos(o, m).x - wp.x, pinPos(o, m).y - wp.y) < 2));
          // 腳對腳接上：綠色接點；什麼都沒接：紅色虛線圈
          // 接點只在「剛接上」那一次播放出現動畫，之後重繪（例如點一下選取）不再閃
          if (touch) { const jk = `${p.id}:${n}`; nowJ.add(jk); ends += `<circle class="bb-joint${prevJ.has(jk) ? ' still' : ''}" cx="${d.dx}" cy="${d.dy}" r="2.2"/>`; }
          else if (!wired) ends += `<circle class="bb-pinout" cx="${d.dx}" cy="${d.dy}" r="1.9"/>`;
        });
      }
      // ON/OFF 字樣放在會發光的 .bb-art 外面，選取時才不會被藍色光暈蓋住
      const swt = p.type === 'SW' ? `<text class="bb-swst${p.v ? ' on' : ''}" x="${P}" y="-23" text-anchor="middle">${p.v ? 'ON' : 'OFF'}</text>` : '';
      s += `<g class="${cls}" data-part="${p.id}"${stageP.has(p.id) ? ` style="--d:${stageP.get(p.id)}ms"` : ''} transform="translate(${p.x} ${p.y}) rotate(${p.rot})"><g class="bb-mir${p.flip ? ' on' : ''}"${p.flip ? ` transform="${mirTf(p).trim()}"` : ''}><g class="bb-art">${partArt(p)}</g>${ends}${pins}</g>${swt}${lab}</g>`;
    }
    freshPart = -1; stageP = new Map();
    prevJ = nowJ;
    gParts.innerHTML = s;
    // 狀態（LED、開關、IC 電源）
    for (const p of b.parts) {
      const g = gParts.querySelector<SVGGElement>(`[data-part="${p.id}"]`)!;
      if (p.type === 'LED') {
        const st: LedState = running ? sim.leds.get(p.id)?.state ?? 'off' : 'off';
        g.classList.toggle('on', st === 'on'); g.classList.toggle('burnt', st === 'burnt');
      } else if (isIC(p.type)) g.classList.toggle('off', running && sim.unpowered.includes(p.id));
      else if (p.type === 'BAT') g.querySelector('.bb-amp')!.textContent = `${running ? sim.mA.toFixed(2) : '0.00'} mA`;
    }
    msgErrors(sim.errors);
    renderWires();
    renderSelBar();
  }
  const msgErrors = (errs: string[]) => {
    const t = running && errs.length ? errs[0] : '';
    $('#bb-msg').classList.toggle('err', !!t);
    if (t) { msg.textContent = t; msg.classList.add('on'); } else if (msg.classList.contains('err')) msg.classList.remove('on');
  };
  /** 一條線的內容；選取時加淺色光暈與可拖曳的端點、折點 */
  function wireInner(w: BWire, sl: boolean, a = endPos(w.a), c = endPos(w.b)): string {
    const d = wireD(w, a, c);
    let s = `${sl ? `<path class="bb-halo${w.thick ? ' thick' : ''}" d="${d}"/>` : ''}<path class="bb-whit" d="${d}"/><path class="bb-wire${w.thick ? ' thick' : ''}${freshWire === w.id ? ' bb-draw' : ''}" pathLength="1" d="${d}" style="stroke:${w.color}"/>`;
    if (!w.thick && !sl) for (const q of [a, c]) s += `<circle class="bb-wend" cx="${q.x}" cy="${q.y}" r="2.3" style="fill:${w.color}"/>`;
    if (sl) {
      // 折點：白底＋線色外框，比端點明顯，一看就知道可以拖
      (w.pts ?? []).forEach((q, i) => { s += `<circle class="bb-hd bend" data-hd="${i}" cx="${q.x}" cy="${q.y}" r="3.4" style="stroke:${w.color}"/>`; });
      s += `<circle class="bb-hd" data-hd="a" cx="${a.x}" cy="${a.y}" r="3.4" style="fill:${w.color}"/><circle class="bb-hd" data-hd="b" cx="${c.x}" cy="${c.y}" r="3.4" style="fill:${w.color}"/>`;
    }
    return s;
  }
  function renderWires() {
    let s = '';
    for (const w of b.wires) {
      const sl = sel?.k === 'wire' && sel.id === w.id;
      s += `<g class="bb-w${sl ? ' sel' : ''}${stageW.has(w.id) ? ' bb-st' : ''}" data-wire="${w.id}"${stageW.has(w.id) ? ` style="--d:${stageW.get(w.id)}ms"` : ''}>${wireInner(w, sl)}</g>`;
    }
    freshWire = -1; stageW = new Map();
    gWires.innerHTML = s;
    paintAiHl();
  }

  // ---- 檢查器（右上固定，選取時淡入）與頂端工具列狀態 ----
  const COLOR_NAMES = ['黑', '紅', '橙', '黃', '綠', '青綠', '藍', '紫', '粉紅', '褐', '灰', '白'];
  const LED_NAMES = ['紅', '綠', '黃', '藍'];
  const partTitle = (p: Part) => (isIC(p.type) ? icName(p.type) : p.type === 'DIP' ? 'DIP 開關' : p.type === 'LED' ? 'LED' : p.type === 'RES' ? '電阻' : p.type === 'SW' ? '撥動開關' : '電源供應器');
  const swatches = (list: string[], names: string[], cur: string | undefined, act: string) =>
    `<div class="bb-sws">${list.map((c, i) => `<button class="sw${cur === c ? ' on' : ''}" data-a="${act}" data-c="${c}" style="--c:${c}" title="${names[i]}${act === 'col' && i < 9 ? `（${i + 1}）` : ''}" aria-label="${names[i]}"></button>`).join('')}</div>`;
  let inspKey = '';
  function renderSelBar() {
    renderBar();
    // 拖曳中不出現，放下後才淡入
    if (!sel || wiring || (drag?.k === 'part' && (drag.moved || drag.fromPanel))) { insp.classList.remove('in'); inspKey = ''; return; }
    let title: string, body: string;
    if (sel.k === 'part') {
      const p = partOf(sel.id);
      title = partTitle(p);
      const nameRow = p.type === 'LED' || p.type === 'SW'
        ? `<label class="bb-f"><span>名稱</span><input id="bb-name" maxlength="3" value="${p.label ?? ''}" spellcheck="false" autocomplete="off"/></label>`
        : `<div class="bb-f"><span>名稱</span><b>${isIC(p.type) ? `${icName(p.type)}（${IC_INFO[p.type as keyof typeof IC_INFO].desc}）` : title}</b></div>`;
      body = nameRow;
      if (p.type === 'LED') body += `<div class="bb-f col"><span>顏色</span>${swatches(LED_COLORS, LED_NAMES, p.color ?? LED_COLORS[0], 'led')}</div>`;
      if (p.type === 'RES') body += `<div class="bb-f col"><span>阻值</span><div class="bb-chips">${OHMS.map((o) => `<button class="ohm${(p.ohms ?? 220) === o ? ' on' : ''}" data-a="ohm" data-o="${o}">${fmtOhm(o)}</button>`).join('')}</div></div>`;
      if (p.type === 'BAT') body += `<div class="bb-f"><span>電壓</span><b>5.00 V</b></div>`;
      if (p.type === 'DIP') body += `<div class="bb-f"><span>開關</span><b>${[0, 1, 2, 3].map((k) => (((p.bits ?? 0) >> k) & 1 ? 'ON' : 'OFF')).join(' · ')}</b></div>`;
      body += `<div class="bb-f"><span>角度</span><b>${p.rot}°${p.rot % 90 ? '（腳沒插進孔）' : ''}</b></div>`;
    } else {
      const w = b.wires.find((x) => x.id === sel!.id)!;
      title = '跳線';
      body = `<div class="bb-f col"><span>顏色</span>${swatches(WIRE_COLORS, COLOR_NAMES, w.color, 'col')}</div>`;
    }
    const key = `${sel.k}${sel.id}`;
    insp.innerHTML = `<div class="bb-ih">${title}</div><div class="bb-ib">${body}</div>`;
    if (key !== inspKey) { insp.classList.remove('in'); void insp.offsetWidth; }
    inspKey = key;
    insp.classList.add('in');
    const nm = insp.querySelector<HTMLInputElement>('#bb-name');
    nm?.addEventListener('change', () => {
      const p = partOf(sel!.id), v = nm.value.trim().toUpperCase();
      if (!v || b.parts.some((q) => q !== p && q.type === p.type && q.label === v)) { nm.value = p.label ?? ''; say('名稱不能空白或重複'); return; }
      p.label = v;
      renderParts();
      renderOut();
    });
  }
  insp.addEventListener('pointerdown', (e) => e.stopPropagation());
  insp.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLElement>('[data-a]');
    if (!btn || !sel) return;
    const a = btn.dataset.a;
    if (a === 'col' && sel.k === 'wire') setWireColor(btn.dataset.c!);
    else if (a === 'ohm' && sel.k === 'part') { partOf(sel.id).ohms = +btn.dataset.o!; renderParts(); renderOut(); }
    else if (a === 'led' && sel.k === 'part') { partOf(sel.id).color = btn.dataset.c!; renderParts(); renderOut(); }
  });
  function setWireColor(c: string) {
    if (wiring) { wireColor = c; drawWiring(); renderBar(); return; }
    if (sel?.k !== 'wire') { wireColor = c; renderBar(); return; } // 先選好，下一條線用這個顏色
    b.wires.find((w) => w.id === sel!.id)!.color = c;
    wireColor = c;
    renderWires();
    renderSelBar();
    record();
  }

  // ---- 復原／重做：每個動作存一份快照 ----
  const snapB = () => JSON.stringify({ parts: b.parts, wires: b.wires, cols: COLS, boards: BOARDS });
  let curState = snapB();
  const undoS: string[] = [], redoS: string[] = [];
  let quietRec = false;
  /** 只有被撥動的那一顆播滑動動畫（其他重繪不動） */
  const flip = (q: string) => gParts.querySelector(q)?.classList.add('flip');
  function record() {
    const now = snapB();
    if (quietRec) { quietRec = false; curState = now; return; }
    if (now === curState) return;
    undoS.push(curState);
    if (undoS.length > 200) undoS.shift();
    redoS.length = 0;
    curState = now;
    renderBar();
  }
  function restore(st: string) {
    const o = JSON.parse(st) as Board;
    b.parts = o.parts; b.wires = o.wires;
    useCols(o.cols ?? 30, o.boards ?? 1);
    curState = st;
    if (sel && !(sel.k === 'part' ? b.parts.some((p) => p.id === sel!.id) : b.wires.some((w) => w.id === sel!.id))) sel = null;
    renderParts();
    renderOut();
  }
  function undo() { if (wiring) { cancelWire(); return; } if (undoS.length) { redoS.push(curState); restore(undoS.pop()!); } }
  function redo() { if (wiring) cancelWire(); if (redoS.length) { undoS.push(curState); restore(redoS.pop()!); } }

  const bar = $<HTMLElement>('#bb-bar'), colPop = $<HTMLElement>('#bb-colpop');
  function renderBar() {
    const busy = !!wiring;
    const dis = (id: string, d: boolean) => { const el2 = bar.querySelector<HTMLButtonElement>(id)!; el2.disabled = d; };
    hooks.histChanged?.(busy || undoS.length > 0, !busy && redoS.length > 0);
    dis('#bb-del', busy || !sel || running);
    dis('#bb-rot', busy || sel?.k !== 'part' || running);
    dis('#bb-flip', busy || sel?.k !== 'part' || running);
    dis('#bb-col', false); // 接線前就能先選顏色
    for (const id of ['#bb-fit', '#bb-clear', '#bb-run']) dis(id, busy);
    const c = busy ? wireColor : sel?.k === 'wire' ? b.wires.find((w) => w.id === sel!.id)?.color ?? wireColor : wireColor;
    $<HTMLElement>('#bb-colsw').style.background = c;
    // 工具列夠寬時直接列出全部顏色（目前顏色有框）
    const row = $<HTMLElement>('#bb-colrow');
    if (!row.firstChild) row.innerHTML = swatches(WIRE_COLORS, COLOR_NAMES, c, 'col');
    else row.querySelectorAll<HTMLElement>('.sw').forEach((x) => x.classList.toggle('on', x.dataset.c === c));
    if (bar.querySelector<HTMLButtonElement>('#bb-col')!.disabled) setColPop(false);
  }
  // 量看看：全部顏色排得下就用一排色塊，排不下（畫面窄）才改回下拉選單
  let inlineCols: boolean | null = null;
  const fitColRow = () => {
    if (!bar.clientWidth) return;
    bar.classList.add('cols-inline');
    const fits = bar.scrollWidth <= bar.clientWidth + 1;
    if (!fits) bar.classList.remove('cols-inline');
    if (inlineCols !== null && inlineCols !== fits && !reduced()) {
      const t = $<HTMLElement>(fits ? '#bb-colrow' : '.bb-colwrap');
      t.animate([{ opacity: 0, transform: 'translateY(-2px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.1, 0.9, 0.2, 1)' });
    }
    if (fits) setColPop(false);
    inlineCols = fits;
  };
  new ResizeObserver(fitColRow).observe(bar);
  const setColPop = (on: boolean) => {
    if (on) colPop.innerHTML = swatches(WIRE_COLORS, COLOR_NAMES, sel?.k === 'wire' && !wiring ? b.wires.find((w) => w.id === sel!.id)?.color : wireColor, 'col');
    colPop.classList.toggle('open', on);
    $('#bb-col').setAttribute('aria-expanded', String(on));
  };
  bar.addEventListener('click', (e) => {
    const t = e.target as Element;
    const sw = t.closest<HTMLElement>('[data-a="col"]');
    if (sw) { setWireColor(sw.dataset.c!); setColPop(false); return; }
    const btn = t.closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled) return;
    if (btn.id === 'bb-col') { setColPop(!colPop.classList.contains('open')); return; }
    if (btn.id === 'bb-del') removeSel();
    else if (btn.id === 'bb-rot') rotateSel();
    else if (btn.id === 'bb-flip') flipSel();
  });
  addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('.bb-colwrap')) setColPop(false); });

  function removeSel() {
    if (!sel) return;
    const id = sel.id;
    if (sel.k === 'part') { b.parts = b.parts.filter((p) => p.id !== id); b.wires = b.wires.filter((w) => !(('p' in w.a && w.a.p === id) || ('p' in w.b && w.b.p === id))); }
    else b.wires = b.wires.filter((w) => w.id !== id);
    sel = null;
    renderParts();
    renderOut();
  }
  /** R：繞零件中心順時針轉 30 度；連續轉 12 次回到原位 */
  let rotAnchor: { id: number; cx: number; cy: number } | null = null;
  function rotateSel() {
    if (sel?.k !== 'part' || running) return;
    const p = partOf(sel.id);
    const defs = pinDefs(p.type);
    const lp = defs.map((_, n) => localPin(p, n));
    const cc = { x: lp.reduce((s2, d) => s2 + d.dx, 0) / lp.length, y: lp.reduce((s2, d) => s2 + d.dy, 0) / lp.length };
    const R = (deg: number) => rot(cc.x, cc.y, deg);
    if (rotAnchor?.id !== p.id) { const r0 = R(p.rot); rotAnchor = { id: p.id, cx: p.x + r0.x, cy: p.y + r0.y }; }
    p.rot = (p.rot + 30) % 360;
    const r1 = R(p.rot);
    p.x = rotAnchor.cx - r1.x; p.y = rotAnchor.cy - r1.y;
    if (p.rot % 90 === 0) { const s2 = snapOrigin(p, p.x, p.y); p.x = s2.x; p.y = s2.y; }
    const k = rotAnchor;
    renderParts();
    renderOut();
    rotAnchor = k;
  }
  /** M：左右鏡射（照 Tinkercad），腳的中心位置不變；有插在板上就重新吸到孔 */
  function flipSel() {
    if (sel?.k !== 'part' || running) return;
    const p = partOf(sel.id);
    const n = pinDefs(p.type).length;
    const mid = () => { let x = 0, y = 0; for (let i = 0; i < n; i++) { const q = pinPos(p, i); x += q.x; y += q.y; } return { x: x / n, y: y / n }; };
    const m0 = mid();
    p.flip = !p.flip;
    const m1 = mid();
    p.x += m0.x - m1.x; p.y += m0.y - m1.y;
    if (p.rot % 90 === 0) { const s2 = snapOrigin(p, p.x, p.y); p.x = s2.x; p.y = s2.y; }
    rotAnchor = null;
    renderParts();
    renderOut();
    // 翻面動畫：從中間窄窄地展開（減速），不彈跳
    const art = gParts.querySelector<SVGElement>(`[data-part="${p.id}"] .bb-art`);
    if (art && !reduced()) { art.style.transformBox = 'fill-box'; art.style.transformOrigin = 'center'; art.animate([{ transform: 'scaleX(.15)', opacity: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'cubic-bezier(0.1, 0.9, 0.2, 1)' }); }
  }
  function dupSel() {
    if (sel?.k !== 'part') return;
    const p = partOf(sel.id);
    const c: Part = { ...p, id: nid++, x: p.x + 20, y: p.y + 34 };
    if (c.label) c.label = nextLabel(c.type) ?? undefined;
    if (c.label === undefined && (c.type === 'SW' || c.type === 'LED')) return say(c.type === 'SW' ? '撥動開關最多 5 個' : 'LED 最多 4 顆');
    b.parts.push(c);
    sel = { k: 'part', id: c.id };
    freshPart = c.id;
    renderParts();
    renderOut();
  }
  const nextLabel = (t: PartType): string | null => {
    if (t === 'SW') return SW_LABELS.split('').find((l) => !b.parts.some((p) => p.type === 'SW' && p.label === l)) ?? null;
    if (t === 'LED') return LED_LABELS.split('').find((l) => !b.parts.some((p) => p.type === 'LED' && p.label === l)) ?? null;
    return null;
  };

  // ---- 吸附 ----
  const rot = (dx: number, dy: number, r: number) => {
    const a = (r * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  };
  /** 其他零件沒插進孔的腳（可讓電阻／LED 的腳吸過去對接） */
  const freePins = (except: number): { id: number; n: number; q: { x: number; y: number } }[] => {
    const ins = insertedHoles(b), out: { id: number; n: number; q: { x: number; y: number } }[] = [];
    for (const o of b.parts) if (o.id !== except) pinDefs(o.type).forEach((_, n) => { if (!ins.get(o.id)?.[n]) out.push({ id: o.id, n, q: pinPos(o, n) }); });
    return out;
  };
  let snapPin: { x: number; y: number } | null = null; // 拖曳時吸到的別人接腳（畫提示用）
  /** 拖零件：任何一隻腳靠近孔或別的零件接腳（約 0.7 格內）就吸過去 */
  function snapOrigin(p: Part, ox: number, oy: number): { x: number; y: number } {
    snapPin = null;
    const R = 10, taken = occupied(p.id), loose = p.type === 'LED' || p.type === 'RES' || p.type === 'BAT';
    const pins = loose ? freePins(p.id) : [];
    let best: { x: number; y: number; d: number; pin: { x: number; y: number } | null } | null = null;
    pinDefs(p.type).forEach((_, n) => {
      const lp0 = localPin(p, n), d0 = rot(lp0.dx, lp0.dy, p.rot);
      const wx = ox + d0.x, wy = oy + d0.y;
      const consider = (q: { x: number; y: number }, pin: { x: number; y: number } | null) => {
        const d = Math.hypot(q.x - wx, q.y - wy);
        if (d > R || (best && d >= best.d)) return;
        const cand = { x: q.x - d0.x, y: q.y - d0.y };
        if (!pin && !insertion({ ...p, ...cand }, taken)) return;
        best = { ...cand, d, pin };
      };
      if (p.rot % 90 === 0) for (const h of ALL_HOLES) { if (taken.has(h)) continue; const q = holePos(h); if (Math.abs(q.x - wx) <= R && Math.abs(q.y - wy) <= R) consider(q, null); }
      for (const fp of pins) consider(fp.q, fp.q);
    });
    if (!best) return { x: ox, y: oy };
    const bb = best as { x: number; y: number; pin: { x: number; y: number } | null };
    snapPin = bb.pin;
    return { x: bb.x, y: bb.y };
  }

  // ---- 互動 ----
  type Pt = { x: number; y: number };
  type Hit = { end: End; q: Pt; hole: Hole | null; label: string | null };
  type Drag =
    | { k: 'pan'; sx: number; sy: number; vx: number; vy: number }
    | { k: 'part'; id: number; dx: number; dy: number; moved: boolean; fromPanel: boolean }
    | { k: 'hd'; id: number; which: 'a' | 'b' | number; x: number; y: number }
    | { k: 'seg'; id: number; sx: number; sy: number; w: Pt };
  let drag: Drag | null = null;
  /** 拉線中：點起點後跟著游標走，空白處點一下加折點，點到孔或腳完成，Esc 取消 */
  let wiring: { a: End; pts: Pt[]; cur: Pt; snap: Hit | null; held: boolean; sx: number; sy: number } | null = null;
  let wireColor = '#45B44D'; // 新線預設綠色
  const sameEnd = (x: End, y: End) => JSON.stringify(x) === JSON.stringify(y);

  const nearestHoleLocal2 = (x: number, y: number, max: number, skip?: Set<Hole>) => {
    let best: Hole | null = null, bd = max * max;
    for (const h of ALL_HOLES) { if (skip?.has(h)) continue; const q = holePos(h), d = (q.x - x) ** 2 + (q.y - y) ** 2; if (d < bd) { bd = d; best = h; } }
    return best;
  };
  /** 接腳的名稱氣泡文字 */
  const pinLabel = (p: Part, n: number): string => {
    const nm = pinDefs(p.type)[n].name;
    if (isIC(p.type)) {
      const [num, fn] = nm.split(' · ');
      const k = fn === 'VCC' ? '電源 VCC' : fn === 'GND' ? '接地 GND' : fn.endsWith('Y') ? `輸出 ${fn}` : `輸入 ${fn}`;
      return `${k}（第 ${num} 腳）`;
    }
    if (p.type === 'LED') return n === 0 ? '陰極（短腳）' : '陽極（長腳）';
    if (p.type === 'BAT') return n === 0 ? '正極 +5V' : '負極 GND';
    return nm;
  };
  /** 游標下的接腳或孔位：接腳優先，命中範圍比看到的大一圈 */
  function hitAt(w: Pt, except?: End): Hit | null {
    const ins = insertedHoles(b);
    let best: Hit | null = null, bd = 6.5 ** 2;
    for (const p of b.parts) for (let n = 0; n < pinDefs(p.type).length; n++) {
      const q = pinPos(p, n), d = (q.x - w.x) ** 2 + (q.y - w.y) ** 2;
      if (d < bd && !(except && sameEnd(except, { p: p.id, n }))) { bd = d; best = { end: { p: p.id, n }, q, hole: ins.get(p.id)?.[n] ?? null, label: pinLabel(p, n) }; }
    }
    if (best) return best;
    const h = nearestHoleLocal2(w.x, w.y, 6.5, occupied());
    if (h && !(except && sameEnd(except, { h }))) return { end: { h }, q: holePos(h), hole: h, label: null };
    return null;
  }
  /** 游標在零件上時以零件為優先：零件蓋住的孔不算 */
  const pickHit = (hit: Hit | null, t: Element, body = false, w?: Pt): Hit | null => {
    if (!hit) return null;
    const pt = t.closest<SVGElement>('[data-part]');
    if (!pt) return hit;
    if (!('p' in hit.end)) return null;
    if (!body) return hit;
    const pid = +pt.dataset.part!;
    // 游標在某個零件上：後面別的零件的腳一律不算（上面的零件優先，才拖得動）
    if (hit.end.p !== pid) return null;
    // 自己的腳已經插在孔裡 → 當作點零件（要接這根腳就點同一排的其他孔）
    if (hit.hole) return null;
    // 沒插在板上的腳：要很靠近腳尖才算接線，其餘都當作拖零件
    if (w && Math.hypot(hit.q.x - w.x, hit.q.y - w.y) > 4) return null;
    return hit;
  };
  /** 調整線時標出是否水平／垂直：對齊的方向畫一條藍色貫穿線，並在旁邊寫「水平」「垂直」 */
  function showAlign(q: Pt, nbrs: Pt[]) {
    let h = false, v = false, seg = '';
    for (const n of nbrs) {
      const hh = Math.abs(n.y - q.y) < 0.01 && Math.abs(n.x - q.x) > 0.01, vv = Math.abs(n.x - q.x) < 0.01 && Math.abs(n.y - q.y) > 0.01;
      if (hh || vv) seg += `<path class="bb-alignseg" d="M${q.x} ${q.y}L${n.x} ${n.y}"/>`;
      h ||= hh; v ||= vv;
    }
    // 參考線延伸到整個畫面（線不在板上時也看得到）
    const x0 = -3000, x1 = 3000, y0 = -3000, y1 = 3000;
    gGuide.insertAdjacentHTML('beforeend', `${h ? `<path class="bb-align" d="M${x0} ${q.y}H${x1}"/>` : ''}${v ? `<path class="bb-align" d="M${q.x} ${y0}V${y1}"/>` : ''}${seg}`);
    const t = h && v ? '水平・垂直' : h ? '水平' : v ? '垂直' : '';
    // 只用藍色貫穿線表示對齊，不再顯示「水平／垂直」文字
    tip.classList.remove('ok');
    return !!t;
  }
  /** 同一排 5 孔，或整條電源軌 25 孔 */
  const netHoles = (h: Hole): Hole[] => {
    const m = /^s(\d)-(\d+)-\d$/.exec(h);
    if (m) return [0, 1, 2, 3, 4].map((r) => stripHole(+m[1] as 0 | 1, +m[2], r));
    const k = /^r(\d)/.exec(h)![1];
    return ALL_HOLES.filter((x) => x.startsWith(`r${k}-`));
  };
  const gHov = $<SVGGElement>('#bb-hov'), gGuide = $<SVGGElement>('#bb-guide'), gTmp = $<SVGGElement>('#bb-tmpg');
  function showHit(hit: Hit | null) {
    let s = '';
    if (hit?.hole) for (const o of netHoles(hit.hole)) if (o !== hit.hole) { const q = holePos(o); s += `<circle class="bb-hg" cx="${q.x}" cy="${q.y}" r="3.1"/>`; }
    if (hit) s += `<rect class="bb-hr" x="${hit.q.x - 2.7}" y="${hit.q.y - 2.7}" width="5.4" height="5.4"/>`;
    gHov.innerHTML = s;
    if (hit?.label) tipShow(hit.label, hit.q); else tipHide();
  }
  function showGuide(q: Pt | null) {
    if (!q) { gGuide.innerHTML = ''; return; }
    const x0 = BX - 40, x1 = BX + (COLS - 1) * P + 40;
    gGuide.innerHTML = `<path class="bb-guide" d="M${x0} ${q.y}H${x1}M${q.x} -2V${WORLD_H + 6}"/>`;
  }
  /** 拖零件時：每隻即將插入的腳先顯示紅方塊，同排連通的孔顯示綠圈 */
  function showPlace(p: Part) {
    const hs = insertion(p, occupied(p.id)) ?? [];
    let s2 = '';
    const reds = new Set(hs.filter((h): h is Hole => !!h));
    const greens = new Set<Hole>();
    reds.forEach((h) => netHoles(h).forEach((o) => !reds.has(o) && greens.add(o)));
    greens.forEach((h) => { const q = holePos(h); s2 += `<circle class="bb-hg" cx="${q.x}" cy="${q.y}" r="3.1"/>`; });
    reds.forEach((h) => { const q = holePos(h); s2 += `<rect class="bb-hr" x="${q.x - 2.7}" y="${q.y - 2.7}" width="5.4" height="5.4"/>`; });
    gHov.innerHTML = s2;
    tipHide();
  }
  const clearOver = () => { gHov.innerHTML = ''; gGuide.innerHTML = ''; gTmp.innerHTML = ''; tipHide(); };
  function drawWiring() {
    if (!wiring) { gTmp.innerHTML = ''; return; }
    const a = endPos(wiring.a);
    gTmp.innerHTML = `<path class="bb-tmp" d="${roundPath([a, ...wiring.pts, wiring.cur], 3)}" style="stroke:${wireColor}"/>` +
      wiring.pts.map((q) => `<circle class="bb-hd" cx="${q.x}" cy="${q.y}" r="2.6" style="fill:${wireColor}"/>`).join('') +
      `<rect class="bb-hr" x="${a.x - 2.7}" y="${a.y - 2.7}" width="5.4" height="5.4"/>`;
    showGuide(wiring.snap ? wiring.snap.q : null);
    showHit(wiring.snap);
    if (!wiring.snap?.label) { if (!showAlign(wiring.cur, [wiring.pts.length ? wiring.pts[wiring.pts.length - 1] : a])) tipHide(); }
  }
  function startWire(hit: Hit, e: PointerEvent) {
    wiring = { a: hit.end, pts: [], cur: hit.q, snap: null, held: true, sx: e.clientX, sy: e.clientY };
    sel = null;
    canvas.classList.add('wiring');
    renderParts();
    drawWiring();
  }
  function cancelWire() {
    wiring = null;
    canvas.classList.remove('wiring');
    clearOver();
    renderBar();
  }
  /** 板上的折點吸附到最近的孔位格線；按住 Shift 鎖定水平或垂直 */
  const ROW_YS = [21, 35, 63, 77, 91, 105, 119, 161, 175, 189, 203, 217, 245, 259];
  const onBoard = (q: Pt) => q.x > BX - 24 && q.x < BX + (COLS - 1) * P + 24 && q.y > 4 && q.y < WORLD_H + 2;
  function snapBend(w: Pt, prev: Pt | null, shift: boolean, next?: Pt): Pt {
    const q = { ...w };
    let lock: 'h' | 'v' | null = null;
    if (shift && prev) { lock = Math.abs(w.x - prev.x) >= Math.abs(w.y - prev.y) ? 'h' : 'v'; if (lock === 'h') q.y = prev.y; else q.x = prev.x; }
    if (onBoard(q)) {
      if (lock !== 'v') q.x = BX + Math.round((q.x - BX) / P) * P;
      if (lock !== 'h') q.y = ROW_YS.reduce((m, y) => (Math.abs(y - q.y) < Math.abs(m - q.y) ? y : m), ROW_YS[0]);
    }
    // 磁吸：和前後點差不多水平／垂直（螢幕上 8px 內）就直接拉正
    const tol = 8 / view.k;
    for (const n of [prev, next]) {
      if (!n) continue;
      if (lock !== 'v' && Math.abs(q.y - n.y) < tol) q.y = n.y;
      if (lock !== 'h' && Math.abs(q.x - n.x) < tol) q.x = n.x;
    }
    return q;
  }
  /** 只鎖方向、不吸格線（用來找終點的孔） */
  const lockOnly = (w: Pt, prev: Pt, shift: boolean): Pt => (!shift ? w : Math.abs(w.x - prev.x) >= Math.abs(w.y - prev.y) ? { x: w.x, y: prev.y } : { x: prev.x, y: w.y });
  function finishWire(end: End) {
    if (!wiring) return;
    const wr: BWire = { id: nid++, a: wiring.a, b: end, color: wireColor, ...(wiring.pts.length ? { pts: wiring.pts } : {}) };
    b.wires.push(wr);
    freshWire = wr.id;
    sel = { k: 'wire', id: wr.id };
    cancelWire();
    renderParts();
    renderOut();
  }
  /** 折線上離 w 最近的點，與它所在的線段（0 = 起點到第一個折點） */
  function nearestOnWire(wr: BWire, w: Pt): { q: Pt; i: number } {
    const all = [endPos(wr.a), ...(wr.pts ?? []), endPos(wr.b)];
    let best = { q: all[0], i: 0 }, bd = Infinity;
    for (let i = 0; i < all.length - 1; i++) {
      const a = all[i], c = all[i + 1], dx = c.x - a.x, dy = c.y - a.y, L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((w.x - a.x) * dx + (w.y - a.y) * dy) / L));
      const q = { x: a.x + dx * t, y: a.y + dy * t }, d = (q.x - w.x) ** 2 + (q.y - w.y) ** 2;
      if (d < bd) { bd = d; best = { q, i }; }
    }
    return best;
  }
  const addBend = (wr: BWire, w: Pt): number => {
    const { q, i } = nearestOnWire(wr, w);
    wr.pts = [...(wr.pts ?? [])];
    wr.pts.splice(i, 0, { x: q.x, y: q.y });
    return i;
  };

  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('pointerdown', (e) => {
    // 滑鼠右鍵（或中鍵）拖曳＝平移畫面，拉線途中也可以
    if (e.button === 2 || e.button === 1) {
      e.preventDefault();
      drag = { k: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
      svg.setPointerCapture(e.pointerId);
      canvas.classList.add('panning');
      return;
    }
    if (e.button !== 0) return;
    const t = e.target as Element;
    const w = toWorld(e.clientX, e.clientY);
    if (wiring) {
      const prev0 = wiring.pts.length ? wiring.pts[wiring.pts.length - 1] : endPos(wiring.a);
      const hit = pickHit(hitAt(lockOnly(w, prev0, e.shiftKey), wiring.a), t);
      if (hit) finishWire(hit.end);
      else { const prev = wiring.pts.length ? wiring.pts[wiring.pts.length - 1] : endPos(wiring.a); wiring.pts.push(snapBend(w, prev, e.shiftKey)); wiring.held = true; wiring.sx = e.clientX; wiring.sy = e.clientY; drawWiring(); }
      return;
    }
    tipHide();
    const hd = t.closest<SVGElement>('[data-hd]');
    if (hd && sel?.k === 'wire') {
      const v = hd.dataset.hd!;
      drag = { k: 'hd', id: sel.id, which: v === 'a' || v === 'b' ? v : +v, x: w.x, y: w.y };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    const wrEl = t.closest<SVGElement>('[data-wire]');
    const hit = running ? null : pickHit(hitAt(w), t, true, w);
    if (hit && (!wrEl || hit.end && 'p' in hit.end)) { startWire(hit, e); return; }
    if (wrEl) {
      const id = +wrEl.dataset.wire!;
      if (sel?.k === 'wire' && sel.id === id) { drag = { k: 'seg', id, sx: e.clientX, sy: e.clientY, w }; svg.setPointerCapture(e.pointerId); return; }
      sel = { k: 'wire', id };
      renderParts();
      return;
    }
    const pt = t.closest<SVGElement>('[data-part]');
    if (pt) {
      const p = partOf(+pt.dataset.part!);
      sel = { k: 'part', id: p.id };
      drag = { k: 'part', id: p.id, dx: w.x - p.x, dy: w.y - p.y, moved: false, fromPanel: false };
      svg.setPointerCapture(e.pointerId);
      renderParts();
      return;
    }
    sel = null;
    renderParts();
    drag = { k: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    svg.setPointerCapture(e.pointerId);
    canvas.classList.add('panning');
  });
  svg.addEventListener('dblclick', (e) => {
    if (wiring) return;
    const wrEl = (e.target as Element).closest<SVGElement>('[data-wire]');
    if (!wrEl) return;
    const wr = b.wires.find((q) => q.id === +wrEl.dataset.wire!)!;
    addBend(wr, toWorld(e.clientX, e.clientY));
    sel = { k: 'wire', id: wr.id };
    renderParts();
  });
  svg.addEventListener('pointermove', (e) => {
    const w = toWorld(e.clientX, e.clientY);
    if (drag?.k === 'pan' && wiring) { autoFit = false; view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; applyView(); return; }
    if (wiring) {
      const prev = wiring.pts.length ? wiring.pts[wiring.pts.length - 1] : endPos(wiring.a);
      wiring.snap = pickHit(hitAt(lockOnly(w, prev, e.shiftKey), wiring.a), e.target as Element);
      wiring.cur = wiring.snap ? wiring.snap.q : snapBend(w, prev, e.shiftKey);
      drawWiring();
      return;
    }
    if (!drag) { hover(w, e); return; }
    if (drag.k === 'pan') { autoFit = false; view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; applyView(); renderSelBar(); }
    else if (drag.k === 'part') {
      if (running) return; // 模擬中零件鎖定
      drag.moved = true;
      const p = partOf(drag.id);
      const s = snapOrigin(p, w.x - drag.dx, w.y - drag.dy);
      p.x = s.x; p.y = s.y;
      rotAnchor = null;
      renderParts();
      showPlace(p);
      if (snapPin) gHov.innerHTML += `<circle class="bb-snapring" cx="${snapPin.x}" cy="${snapPin.y}" r="5"/>`;
    } else if (drag.k === 'seg') {
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
      const sd = drag;
      const wr = b.wires.find((q) => q.id === sd.id)!;
      const i = addBend(wr, sd.w);
      drag = { k: 'hd', id: wr.id, which: i, x: w.x, y: w.y };
      renderWires();
    }
    if (drag?.k === 'hd') {
      const d = drag;
      const wr = b.wires.find((q) => q.id === d.id)!;
      if (typeof d.which === 'number') {
        const prev = d.which > 0 ? wr.pts![d.which - 1] : endPos(wr.a);
        const next = d.which < wr.pts!.length - 1 ? wr.pts![d.which + 1] : endPos(wr.b);
        const q = snapBend(w, prev, e.shiftKey, next);
        wr.pts![d.which] = q; d.x = q.x; d.y = q.y; clearOver();
        showAlign(q, [prev, next]);
      } else {
        const other = d.which === 'a' ? wr.b : wr.a;
        const nb = wr.pts?.length ? (d.which === 'a' ? wr.pts[0] : wr.pts[wr.pts.length - 1]) : endPos(other);
        const hit = hitAt(lockOnly(w, nb, e.shiftKey), other);
        const q = hit ? hit.q : w;
        d.x = q.x; d.y = q.y;
        // 端點落定後，相鄰折點若差一點就水平／垂直，順手把折點拉正
        if (wr.pts?.length) {
          const tol = 8 / view.k, bp = nb;
          if (Math.abs(bp.y - q.y) < tol) bp.y = q.y; else if (Math.abs(bp.x - q.x) < tol) bp.x = q.x;
        }
        showHit(hit); showGuide(hit ? hit.q : null);
        showAlign(q, [nb]);
      }
      renderWiresLive(wr, d);
    }
  });
  function renderWiresLive(wr: BWire, d: Extract<Drag, { k: 'hd' }>) {
    const a = d.which === 'a' ? { x: d.x, y: d.y } : endPos(wr.a), c = d.which === 'b' ? { x: d.x, y: d.y } : endPos(wr.b);
    const g = gWires.querySelector(`[data-wire="${wr.id}"]`);
    if (!g) return;
    g.innerHTML = wireInner(wr, true, a, c);
  }
  svg.addEventListener('pointerup', (e) => {
    const w = toWorld(e.clientX, e.clientY);
    if (drag?.k === 'pan' && wiring) { drag = null; canvas.classList.remove('panning'); return; }
    if (wiring) {
      // 也支援按住拖到終點放開
      if (wiring.held && Math.hypot(e.clientX - wiring.sx, e.clientY - wiring.sy) > 6 && wiring.snap) finishWire(wiring.snap.end);
      else if (wiring) wiring.held = false;
      return;
    }
    const d = drag;
    drag = null;
    canvas.classList.remove('panning');
    if (!d) return;
    if (d.k === 'hd') {
      const wr = b.wires.find((q) => q.id === d.id)!;
      if (typeof d.which !== 'number') {
        const hit = hitAt(w, d.which === 'a' ? wr.b : wr.a);
        if (hit) { if (d.which === 'a') wr.a = hit.end; else wr.b = hit.end; } else say('這裡沒有孔，跳線放回原位');
      }
      clearOver();
      renderParts();
      renderOut();
    } else if (d.k === 'part') {
      gHov.innerHTML = '';
      const p = partOf(d.id);
      if (running && !d.moved && !d.fromPanel && p.type === 'SW') { p.v = p.v ? 0 : 1; quietRec = true; renderParts(); flip(`[data-part="${p.id}"] .bb-knob`); renderOut(); return; }
      if (running && !d.moved && !d.fromPanel && p.type === 'DIP' && p.rot === 0) {
        const k = Math.round((w.x - p.x) / P);
        if (k >= 0 && k < 4 && w.y > p.y + 6 && w.y < p.y + GAP - 6) { p.bits = (p.bits ?? 0) ^ (1 << k); quietRec = true; renderParts(); flip(`[data-part="${p.id}"] .bb-slide[data-k="${k}"]`); renderOut(); return; }
      }
      if (d.fromPanel && !inCanvas(e)) {
        // 放在面板上：改放到畫面中央
        const r = svg.getBoundingClientRect(), c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
        p.x = c.x - 20; p.y = c.y;
        const s = snapOrigin(p, p.x, p.y);
        p.x = s.x; p.y = s.y;
      }
      renderParts();
      renderOut();
    }
  });
  const inCanvas = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };

  // 滑過：孔位紅方塊＋同排綠圈；接腳加名稱氣泡；選取中的線段出現白心圓點
  function hover(w: Pt, e: PointerEvent) {
    const t = e.target as Element;
    if (sel?.k === 'wire' && t.closest(`[data-wire="${sel.id}"]`) && !t.closest('[data-hd]')) {
      const { q } = nearestOnWire(b.wires.find((x) => x.id === sel!.id)!, w);
      gHov.innerHTML = `<circle class="bb-segdot" cx="${q.x}" cy="${q.y}" r="2.8"/>`;
      tipHide();
      return;
    }
    const hit = running ? null : pickHit(hitAt(w), t, true, w);
    if (t.closest('[data-wire]') && !(hit && 'p' in hit.end)) { gHov.innerHTML = ''; tipHide(); canvas.classList.remove('hot'); return; }
    canvas.classList.toggle('hot', !!hit);
    showHit(hit);
  }
  function tipShow(text: string, q: Pt) {
    const s = toScreen(q.x, q.y);
    tip.textContent = text;
    tip.style.left = `${s.x}px`;
    tip.style.top = `${s.y - 4}px`;
    tip.classList.add('on');
  }
  const tipHide = () => tip.classList.remove('on', 'ok');
  svg.addEventListener('pointerleave', () => { if (!drag && !wiring) { gHov.innerHTML = ''; tipHide(); } });

  addEventListener('keydown', (e) => {
    if (root.hidden || root.offsetParent === null || (e.target as Element).closest('input, textarea')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod) return; // Ctrl+Z／Y 由標題列的上一步／下一步統一處理
    if (/^[1-9]$/.test(e.key) && !mod) { setWireColor(WIRE_COLORS[+e.key - 1]); return; }
    if (e.key === 'Escape' && wiring) { e.preventDefault(); cancelWire(); return; }
    if (wiring) return;
    if (e.key === 'Escape' && sel) { sel = null; renderParts(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !running) { e.preventDefault(); removeSel(); }
    else if (k === 'r' && !mod) rotateSel();
    else if (k === 'm' && !mod) flipSel();
    else if (k === 'f' && !mod) fitAnim();
    else if (mod && k === 'd') { e.preventDefault(); dupSel(); }
  });

  // ---- 工具列（右上：模擬 + ⋯ 選單） ----
  $('#bb-fit').addEventListener('click', () => fitAnim());
  $('#bb-run').addEventListener('click', () => {
    running = !running;
    $('#bb-run').setAttribute('aria-pressed', String(running));
    $('#bb-run').classList.toggle('on', running);
    $('#bb-run-t').textContent = running ? '停止模擬' : '模擬';
    $('#bb-run-ic').setAttribute('d', running ? 'M3.5 3.5h9v9h-9z' : 'M4 2.2v11.6L13.6 8z');
    if (running && wiring) cancelWire();
    renderParts();
  });
  // 清空：線先淡出，零件由右往左依序縮小淡出（加速，共約 0.3 秒），再真的清掉
  let clearing = false;
  $('#bb-clear').addEventListener('click', async () => {
    if (clearing) return;
    const doIt = () => { b.parts = []; b.wires = []; sel = null; useCols(30); renderParts(); renderOut(); say('已清空，可按 Ctrl+Z 復原'); };
    const ws = [...gWires.children] as SVGElement[], ps = [...gParts.querySelectorAll<SVGGElement>('[data-part]')];
    if (reduced() || (!ws.length && !ps.length)) { doIt(); return; }
    clearing = true;
    insp.classList.remove('in');
    const acc = 'cubic-bezier(0.9, 0.1, 1, 0.2)';
    const anims: Animation[] = ws.map((w) => w.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: acc, fill: 'forwards' }));
    ps.sort((m, n) => n.getBoundingClientRect().left - m.getBoundingClientRect().left).forEach((g, i) => {
      const t = { duration: 160, delay: 60 + Math.min(i * 18, 140), easing: acc, fill: 'forwards' as const };
      anims.push(g.animate([{ opacity: 1 }, { opacity: 0 }], t));
      const art = g.querySelector<SVGElement>('.bb-art');
      if (art) { art.style.transformBox = 'fill-box'; art.style.transformOrigin = 'center'; art.animate([{ transform: 'none' }, { transform: 'scale(.92)' }], t); }
    });
    await Promise.all(anims.map((x) => x.finished.catch(() => {})));
    clearing = false;
    doIt();
  });

  // ---- 零件面板 ----
  const list = $<HTMLElement>('#bb-list'), search = $<HTMLInputElement>('#bb-search');
  const icon = (t: PartType): string => {
    const v = (b2: string) => `<svg viewBox="0 0 44 28" width="44" height="28">${b2}</svg>`;
    if (isIC(t)) return v(`${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${6 + i * 5}" y="3" width="2" height="22" fill="#bdbdbd"/>`).join('')}<rect x="3" y="7" width="38" height="14" rx="1" fill="#3b3b3b"/><path d="M3 11.5a2.5 2.5 0 0 1 0 5z" fill="#262626"/><circle cx="6" cy="18" r="1" fill="#fff"/>`);
    if (t === 'DIP') return v(`<rect x="7" y="3" width="30" height="22" rx="1" fill="#1f86d0"/>${[0, 1, 2, 3].map((i) => `<rect x="${11 + i * 6.5}" y="9" width="3.6" height="9" fill="#e6edf2"/><rect x="${11 + i * 6.5}" y="14" width="3.6" height="4" fill="#fff"/>`).join('')}`);
    if (t === 'LED') return v(`<path d="M18 26V15M25 26V18" stroke="#9e9e9e" stroke-width="1.4"/><rect x="14" y="13" width="15" height="3" fill="#b71c1c"/><path d="M15 13V8a6.5 6.5 0 0 1 13 0v5z" fill="#e53935"/>`);
    if (t === 'RES') return v(`<path d="M2 14h40" stroke="#9e9e9e" stroke-width="1.4"/><rect x="12" y="9" width="20" height="10" rx="5" fill="#d8b98a"/><rect x="16" y="9" width="2" height="10" fill="#d33"/><rect x="21" y="9" width="2" height="10" fill="#d33"/><rect x="26" y="9" width="2" height="10" fill="#7a4a21"/>`);
    if (t === 'SW') return v(`<rect x="7" y="8" width="30" height="11" rx="1.5" fill="#4a4a4a"/><rect x="10" y="11" width="24" height="5" rx="1" fill="#222"/><rect x="10" y="10" width="11" height="7" rx="1" fill="#e0e0e0"/><path d="M12 19v5M22 19v5M32 19v5" stroke="#9e9e9e" stroke-width="1.4"/>`);
    return v(`<rect x="4" y="2" width="36" height="24" rx="2" fill="#d9d9d9" stroke="#bdbdbd"/><rect x="7" y="5" width="20" height="7" fill="#dfe8ea" stroke="#555" stroke-width=".8"/><rect x="7" y="14" width="20" height="7" fill="#dfe8ea" stroke="#555" stroke-width=".8"/><circle cx="33" cy="9" r="3.5" fill="#f2f2f2" stroke="#888" stroke-width=".8"/><circle cx="33" cy="18" r="3.5" fill="#f2f2f2" stroke="#888" stroke-width=".8"/><circle cx="16" cy="24" r="1.8" fill="#e53935"/><circle cx="21" cy="24" r="1.8" fill="#424242"/>`);
  };
  const boardIcon = (n: number) => {
    const w = n > 40 ? 40 : 28, x0 = 22 - w / 2;
    let d = `<rect x="${x0}" y="4" width="${w}" height="20" rx="1.5" fill="#dedede" stroke="#c4c4c4" stroke-width=".8"/><rect x="${x0}" y="13" width="${w}" height="2" fill="#c9c9c9"/><path d="M${x0 + 2} 6.6h${w - 4}M${x0 + 2} 21.4h${w - 4}" stroke="#d33" stroke-width=".6"/>`;
    for (let x = x0 + 2.5; x < x0 + w - 1; x += 2.6) for (const y of [8.5, 10.5, 17.5, 19.5]) d += `<rect x="${x}" y="${y}" width="1" height="1" fill="#555"/>`;
    return `<svg viewBox="0 0 44 28" width="44" height="28">${d}</svg>`;
  };
  function renderList() {
    const q = search.value.trim().toLowerCase();
    const items = ITEMS.filter((i) => !q || `${i.name} ${i.sub} ${i.cat} ${i.kw}`.toLowerCase().includes(q));
    let cat = '', s = '';
    const boards = BOARD_ITEMS.filter((i) => !q || `${i.name} ${i.sub} 麵包板 breadboard board`.toLowerCase().includes(q));
    if (boards.length) s += `<div class="bb-cat">麵包板</div>` + boards.map((i, idx) => `<button class="bb-item" data-board="${i.cols}" style="--i:${idx}"><span class="bb-ico">${boardIcon(i.cols)}</span><span class="bb-it"><b>${i.name}</b><small>${i.sub}</small></span></button>`).join('');
    items.forEach((i, idx0) => {
      const idx = idx0 + boards.length;
      if (i.cat !== cat) { cat = i.cat; s += `<div class="bb-cat">${cat}</div>`; }
      s += `<button class="bb-item" data-type="${i.type}" style="--i:${idx}"><span class="bb-ico">${icon(i.type)}</span><span class="bb-it"><b>${i.name}</b><small>${i.sub}</small></span></button>`;
    });
    list.innerHTML = s || '<p class="bb-note">沒有符合的零件</p>';
  }
  search.addEventListener('input', renderList);
  renderList();

  function addPart(type: PartType, x: number, y: number): Part | null {
    const p: Part = { id: nid++, type, x, y, rot: 0 };
    if (type === 'SW' || type === 'LED') {
      const l = nextLabel(type);
      if (!l) { say(type === 'SW' ? '撥動開關最多 5 個' : 'LED 最多 4 顆'); return null; }
      p.label = l;
      if (type === 'SW') p.v = 0; else p.color = LED_COLORS[0];
    }
    if (type === 'RES') p.ohms = 220;
    if (type === 'DIP') p.bits = 0;
    b.parts.push(p);
    return p;
  }
  // 麵包板零件：拖的時候顯示板子外框；放在現有板子上 → 換尺寸，放在下方 → 加第 2 塊
  const boardW = (n: number) => (n - 1) * P + 56;
  /** 板上有沒有東西用到第 n 欄（含）以後 → 換成 n 欄會放不下 */
  const usesColFrom = (n: number) => {
    const col = (h: string) => { const m = /^(?:s\d-|r\d-)(\d+)/.exec(h); return m ? +m[1] : -1; };
    for (const w of b.wires) for (const e of [w.a, w.b]) if ('h' in e && col(e.h) >= n) return true;
    for (const hs of insertedHoles(b).values()) for (const h of hs) if (h && col(h) >= n) return true;
    return false;
  };
  function dropBoard(n: number, wy: number | null) {
    const name = n > 40 ? '大' : '中';
    const below = wy !== null && wy > WORLD_H + 6;
    if (below) {
      if (BOARDS >= 2) { say('最多兩塊麵包板'); return; }
      useCols(Math.max(COLS, n), 2);
      say(n < COLS ? `已在下方加第 2 塊（兩塊同寬，跟著用 ${COLS} 欄）` : `已在下方加第 2 塊${name}型麵包板`);
    } else {
      if (n === COLS) { say(`已經是${name}型麵包板`); return; }
      if (n < COLS && usesColFrom(n)) { say(`第 ${n + 1} 欄以後還有零件或跳線，先移開才能換成${name}型`); return; }
      useCols(n, BOARDS);
      say(`已換成${name}型麵包板（${n} 欄）`);
    }
    renderParts();
    renderOut();
    fitAnim();
  }
  list.addEventListener('pointerdown', (e) => {
    const bi = (e.target as Element).closest<HTMLElement>('[data-board]');
    if (!bi) return;
    e.preventDefault();
    if (running) { say('模擬中不能換麵包板，先停止模擬'); return; }
    const n = Number(bi.dataset.board);
    bi.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY;
    let moved = false;
    const ghost = (ev: PointerEvent) => {
      const w = toWorld(ev.clientX, ev.clientY);
      const below = w.y > WORLD_H + 6 && BOARDS < 2;
      const W = boardW(below ? Math.max(COLS, n) : n); // 兩塊板同寬
      // 放在下方時外框對齊第 2 塊的位置；否則對齊目前板子（換尺寸預覽）
      const x = BX - 28, y = below ? BOARD_DY + 5 : 5, h = below ? 269 : WORLD_H - 3;
      gTmp.innerHTML = inCanvas(ev) ? `<rect class="bb-bghost${below ? ' add' : ''}" x="${x}" y="${y}" width="${W}" height="${h}" rx="2"/>` : '';
    };
    const mv = (ev: PointerEvent) => { if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) moved = true; if (moved) ghost(ev); };
    const up = (ev: PointerEvent) => {
      bi.removeEventListener('pointermove', mv); bi.removeEventListener('pointerup', up); bi.removeEventListener('pointercancel', up);
      gTmp.innerHTML = '';
      if (ev.type === 'pointercancel') return;
      if (!moved) dropBoard(n, null); // 點一下：直接換尺寸
      else if (inCanvas(ev)) dropBoard(n, toWorld(ev.clientX, ev.clientY).y);
    };
    bi.addEventListener('pointermove', mv); bi.addEventListener('pointerup', up); bi.addEventListener('pointercancel', up);
  });
  list.addEventListener('pointerdown', (e) => {
    const it = (e.target as Element).closest<HTMLElement>('[data-type]');
    if (!it) return;
    e.preventDefault();
    const w = toWorld(e.clientX, e.clientY);
    const p = addPart(it.dataset.type as PartType, w.x, w.y);
    if (!p) return;
    const last = pinDefs(p.type).slice(-1)[0];
    const half = { x: p.type === 'BAT' ? 0 : last.dx / 2, y: p.type === 'BAT' ? -50 : isIC(p.type) || p.type === 'DIP' ? GAP / 2 : -8 };
    p.x = w.x - half.x; p.y = w.y - half.y;
    sel = { k: 'part', id: p.id };
    freshPart = p.id;
    drag = { k: 'part', id: p.id, dx: half.x, dy: half.y, moved: false, fromPanel: true };
    svg.setPointerCapture(e.pointerId);
    renderParts();
  });

  // ---- 右欄寬度：拖左緣調整，按鈕或雙擊恢復預設（不存起來，重新整理就回預設） ----
  const PANEL_W = 360;
  const stage = $<HTMLElement>('.bb-stage'), grip = $<HTMLElement>('#bb-resize'), wreset = $<HTMLButtonElement>('#bb-wreset');
  let panelW = PANEL_W;
  const setPanelW = (w: number, animate: boolean) => {
    const max = Math.max(300, Math.min(760, stage.clientWidth - 420));
    panelW = Math.round(Math.min(max, Math.max(280, w)));
    stage.classList.toggle('bb-anim', animate && !reduced());
    stage.style.setProperty('--bb-pw', `${panelW}px`);
    const off = panelW !== PANEL_W;
    if (off && wreset.hidden) { wreset.hidden = false; if (!reduced()) wreset.animate([{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }); }
    else if (!off && !wreset.hidden) wreset.hidden = true;
  };
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const sx = e.clientX, w0 = panelW;
    grip.setPointerCapture(e.pointerId);
    stage.classList.add('bb-sizing');
    const mv = (ev: PointerEvent) => setPanelW(w0 - (ev.clientX - sx), false);
    const up = () => { stage.classList.remove('bb-sizing'); grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => setPanelW(PANEL_W, true));
  grip.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setPanelW(panelW + (e.key === 'ArrowLeft' ? 20 : -20), true); }
  });
  wreset.addEventListener('click', () => setPanelW(PANEL_W, true));

  // ---- 分頁 ----
  const tabs = $<HTMLElement>('#bb-tabs');
  const setTab = (name: string) => {
    tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
    tabs.dataset.on = name;
    const bodies: Record<string, HTMLElement> = { parts: $('#bb-parts-tab'), out: $('#bb-out-tab'), steps: $('#bb-steps-tab') };
    for (const [k, el2] of Object.entries(bodies)) if (k !== name) el2.hidden = true;
    const show = bodies[name];
    show.hidden = false;
    if (name === 'steps') renderSteps();
    if (!reduced()) show.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  };
  tabs.addEventListener('click', (e) => { const t = (e.target as Element).closest<HTMLElement>('[data-tab]'); if (t) setTab(t.dataset.tab!); });

  // ---- 接線步驟：照目前板子用固定句型寫出接法（不用 AI） ----
  function renderSteps() {
    const box = $<HTMLElement>('#bb-steps-tab');
    if (!b.parts.length) { box.innerHTML = '<p class="ws-cmp muted">板子是空的。可以在主畫面按「放到麵包板」，或從零件列表拖零件進來。</p>'; return; }
    const ins = insertedHoles(b);
    // 每個孔所在的那一排（5 孔相連）有哪些零件腳
    const at = new Map<string, string[]>();
    for (const p of b.parts) (ins.get(p.id) ?? []).forEach((h, n) => {
      if (!h) return;
      const nk = netKeyOf(h);
      const nm = isIC(p.type) ? `74HC${p.type.slice(2)} ${pinDefs(p.type)[n].name}` : p.type === 'DIP' ? (n < 4 ? `開關 ${n + 1}` : '') : p.type === 'RES' ? '電阻' : p.type === 'LED' ? 'LED' : '';
      if (nm) { if (!at.has(nk)) at.set(nk, []); at.get(nk)!.push(nm); }
    });
    const endTxt = (e: End) => {
      if ('h' in e) { const l = at.get(netKeyOf(e.h)); return `${holeName(e.h)}${l?.length ? `<small>${l.join('、')}</small>` : ''}`; }
      const p = b.parts.find((q) => q.id === e.p);
      return p ? `${p.type === 'LED' ? 'LED' : p.type === 'BAT' ? '電源供應器' : p.type}${p.type === 'BAT' ? (e.n === 0 ? ' ＋' : ' −') : ` ${pinDefs(p.type)[e.n]?.name ?? ''}`}` : '';
    };
    const cname = (c: string) => COLOR_NAMES[WIRE_COLORS.indexOf(c)] ?? '';
    const isPow = (w: BWire) => w.thick || [w.a, w.b].some((e) => 'h' in e && e.h.startsWith('r'));
    const pow = b.wires.filter(isPow), sig = b.wires.filter((w) => !isPow(w));
    const ics = b.parts.filter((p) => isIC(p.type));
    const dips = b.parts.filter((p) => p.type === 'DIP' && ins.get(p.id));
    const led = b.parts.find((p) => p.type === 'LED');
    const steps: string[] = [];
    if (b.parts.some((p) => p.type === 'BAT')) steps.push(`<b>接電源</b>：電源供應器設 5 V，紅線接＋軌、黑線接−軌${BOARDS > 1 ? '（上下兩塊板都要接）' : ''}；再用紅、黑線把上下電源軌連起來。電源線共 ${pow.length} 條。`);
    if (ics.length) steps.push(`<b>插晶片</b>：${ics.map((p) => { const h = ins.get(p.id)?.[13]; return `74HC${p.type.slice(2)}（${IC_INFO[p.type as keyof typeof IC_INFO].desc}${h ? `，第 14 腳在 ${holeName(h)}` : ''}）`; }).join('、')}。缺口朝左，跨在中央溝槽上；每顆的 VCC（14 腳）接＋、GND（7 腳）接−。`);
    if (dips.length) { const dv = derive(b); const labs = dv.ok ? dv.switches.map((x) => x.label).join('、') : 'A、B、C…'; steps.push(`<b>放輸入開關</b>：DIP 開關上排插＋軌、下排插板子，開關 1、2、3…依序是 ${labs}，撥到 ON 就是 1。`); }
    if (sig.length) steps.push(`<b>接訊號線</b>（${sig.length} 條，點一下會在板上選取）<ul class="bb-wlist">${sig.map((w) => `<li><button data-w="${w.id}"><i style="background:${w.color}"></i><span>${cname(w.color)}線</span><span class="bb-wend2">${endTxt(w.a)}</span><span class="bb-arr">→</span><span class="bb-wend2">${endTxt(w.b)}</span></button></li>`).join('')}</ul>`);
    if (led) steps.push(`<b>接輸出</b>：LED 長腳（＋）接電路的輸出，短腳經 220 Ω 電阻接−軌。按「模擬」，撥開關看 LED 亮不亮。`);
    box.innerHTML = `<ol class="bb-steps">${steps.map((t, i) => `<li style="--k:${i}">${t}</li>`).join('')}</ol>`;
    box.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((bt) => bt.addEventListener('click', () => {
      sel = { k: 'wire', id: +bt.dataset.w! };
      box.querySelectorAll('[data-w].on').forEach((x) => x.classList.remove('on'));
      bt.classList.add('on');
      renderParts(); renderBar();
    }));
  }

  // ---- AI 解說：把「目前這塊板子」寫成有代號的清單（U1、W3…），AI 回覆用代號指向元件或線，滑過時在板上高亮 ----
  type Ref = { k: 'part' | 'wire'; id: number };
  let aiRefs = new Map<string, Ref>();
  let aiHl: string[] = [];
  function boardDesc(): { text: string; refs: Map<string, Ref> } {
    const refs = new Map<string, Ref>();
    const ins = insertedHoles(b);
    const dv = derive(b);
    const inLab = new Map<string, string>((dv.ok ? dv.switches : []).map((x) => [x.key, x.label!]));
    const code = new Map<number, string>();
    const cnt: Record<string, number> = {};
    const nextCode = (pre: string) => `${pre}${(cnt[pre] = (cnt[pre] ?? 0) + 1)}`;
    const order = [...b.parts].sort((x, y) => x.y - y.y || x.x - y.x);
    for (const q of order) {
      const c = isIC(q.type) ? nextCode('U') : q.type === 'DIP' ? nextCode('SW') : q.type === 'SW' ? nextCode('S') : q.type === 'LED' ? nextCode('LED') : q.type === 'RES' ? nextCode('R') : nextCode('PS');
      code.set(q.id, c); refs.set(c, { k: 'part', id: q.id });
    }
    const pinTxt = (q: Part, n: number) => {
      const c = code.get(q.id)!;
      if (isIC(q.type)) return `${c} 腳${pinDefs(q.type)[n].name.replace(' · ', '（')}）`;
      if (q.type === 'DIP') { const lab = inLab.get(`${q.id}:${n % 4}`); return `${c} 開關${(n % 4) + 1}${n < 4 ? '下排' : '上排'}${lab ? `（輸入 ${lab}）` : ''}`; }
      if (q.type === 'LED') return `${c} ${n === 1 ? '長腳（＋）' : '短腳（−）'}`;
      if (q.type === 'BAT') return `${c} ${n === 0 ? '＋5V' : 'GND'}`;
      if (q.type === 'SW') return `${c}${q.label ? `（輸入 ${q.label}）` : ''} ${['左', 'COM', '右'][n]}`;
      return `${c} 一端`;
    };
    const at = new Map<string, string[]>();
    for (const q of b.parts) (ins.get(q.id) ?? []).forEach((h, n) => {
      if (!h) return;
      const nk = netKeyOf(h);
      if (!at.has(nk)) at.set(nk, []);
      at.get(nk)!.push(pinTxt(q, n));
    });
    const endTxt = (e: End) => {
      if ('h' in e) {
        const nk = netKeyOf(e.h);
        if (nk.startsWith('rail')) return holeName(e.h);
        const l = at.get(nk);
        return `${holeName(e.h)}${l?.length ? `（同排：${l.join('、')}）` : '（同排沒有零件腳）'}`;
      }
      const q = b.parts.find((x) => x.id === e.p);
      return q ? pinTxt(q, e.n) : '?';
    };
    const parts = order.map((q) => {
      const c = code.get(q.id)!;
      const hs = ins.get(q.id);
      const where = hs?.some(Boolean) ? '' : '（沒插在板子上）';
      if (isIC(q.type)) return `${c}：74HC${q.type.slice(2)}（${IC_INFO[q.type as keyof typeof IC_INFO].desc}）${where}`;
      if (q.type === 'DIP') return `${c}：4 位 DIP 開關${where}，開關 1～4 依序是輸入 ${[0, 1, 2, 3].map((k) => inLab.get(`${q.id}:${k}`) ?? '—').join('、')}`;
      if (q.type === 'LED') return `${c}：LED（輸出 ${q.label ?? 'F'}）${where}`;
      if (q.type === 'RES') return `${c}：電阻 ${q.ohms ?? 220} Ω${where}`;
      if (q.type === 'SW') return `${c}：撥動開關（輸入 ${q.label ?? '?'}）${where}`;
      return `${c}：電源供應器 5 V`;
    });
    const cname = (c: string) => COLOR_NAMES[WIRE_COLORS.indexOf(c)] ?? '';
    const wires = b.wires.map((w, i) => { const c = `W${i + 1}`; refs.set(c, { k: 'wire', id: w.id }); return `${c}（${cname(w.color)}線）：${endTxt(w.a)} → ${endTxt(w.b)}`; });
    return { text: `零件：\n${parts.join('\n')}\n\n接線：\n${wires.join('\n') || '（沒有接線）'}`, refs };
  }
  function paintAiHl() {
    const layer = $<SVGGElement>('#bb-aihl');
    let out = '';
    for (const c of aiHl) {
      const r = aiRefs.get(c);
      if (!r) continue;
      if (r.k === 'wire') {
        const d = gWires.querySelector(`[data-wire="${r.id}"] .bb-wire`)?.getAttribute('d');
        if (d) out += `<path class="bb-aiw" d="${d}"/>`;
      } else {
        const q = b.parts.find((x) => x.id === r.id);
        if (!q) continue;
        // 用零件圖實際畫出來的外框（含腳），不用拖曳判定用的大框，才會剛好框住
        const art = gParts.querySelector<SVGGraphicsElement>(`[data-part="${r.id}"] .bb-art`);
        let bx = { x: 0, y: 0, width: 0, height: 0 };
        try { if (art) bx = art.getBBox(); } catch { /* 不在畫面上 */ }
        if (!bx.width) { const pb = partBox(q); bx = { x: pb.x0, y: pb.y0, width: pb.x1 - pb.x0, height: pb.y1 - pb.y0 }; }
        out += `<rect class="bb-aip" x="${bx.x - 3}" y="${bx.y - 3}" width="${bx.width + 6}" height="${bx.height + 6}" rx="3" transform="translate(${q.x} ${q.y}) rotate(${q.rot})${mirTf(q)}"/>`;
      }
    }
    layer.innerHTML = out;
  }
  const onAiRef = (ids: string[] | null) => { aiHl = ids ?? []; paintAiHl(); };

  // ---- 推導結果 ----
  let outSig = '';
  function renderOut() {
    record();
    if (!$<HTMLElement>('#bb-steps-tab').hidden) renderSteps();
    const box = $<HTMLElement>('#bb-out-tab');
    const d = derive(b);
    const mn = hooks.getMain();
    const sig = JSON.stringify([d.ok, d.error, d.rows, d.burnt, d.switches.map((x) => x.label), d.leds.map((x) => x.label), mn.vars.length, mn.values]);
    if (sig === outSig) return;
    outSig = sig;
    if (!d.ok) { box.innerHTML = `<p class="ws-err">${d.error}</p>`; return; }
    const k = d.switches.length, vars = d.switches.map((s) => s.label!);
    let extra = '';
    let diffMs: number[] | null = null;
    // 每顆 LED：最簡布林式＋卡諾圖（2～5 個變數才畫圖）
    const perLed = d.leds.map((l, j) => {
      const values = d.rows.map((r) => r[j] as number);
      const res = minimize(values, k);
      return { l, values, cover: res.cover, expr: coverToString(res.cover, vars, values) };
    });
    const exprHtml = (e: string) => e.replace(/([A-E])'/g, '<span class="ov">$1</span>');
    const kmOK = k >= 2 && k <= 5;
    const kmHtml = (i: number) => (kmOK ? `<div class="bb-km" data-led="${i}">${renderKmap(vars, perLed[i].values, perLed[i].cover)}</div>` : '');
    if (d.leds.length === 1) {
      const values = perLed[0].values;
      let cmp: string;
      // 電路沒用到最後幾個變數時，推導表只有前 k 個變數：主畫面第 m 列對應推導表第 m >> (n-k) 列
      if (mn.vars.length >= k && mn.vars.length > 0) {
        const nm = mn.vars.length, sh = nm - k;
        diffMs = mn.values.flatMap((v, m) => (v !== 2 && v !== values[m >> sh] ? [m] : []));
        cmp = diffMs.length
          ? `<p class="ws-cmp bad">和主畫面的函數有 ${diffMs.length} 列不同（下表紅色列）</p><button class="btn" id="bb-mark">在卡諾圖上標出</button>`
          : `<p class="ws-cmp ok">和主畫面的函數完全相同（任意項不計）</p>`;
      } else cmp = `<p class="ws-cmp muted">主畫面是 ${mn.vars.length} 個變數，你的電路用了 ${k} 個，無法直接比較</p>`;
      extra = `<div class="bb-oh-row"><h3 class="bb-oh">最簡布林式</h3><button class="btn ai-btn" id="bb-ai" title="用本地 AI（Ollama）解釋這個電路${diffMs && diffMs.length ? '和可能接錯的地方' : ''}">${AI_ICON}<span>AI 解說</span></button></div><div class="result small"><span class="fx">${d.leds[0].label} =</span> <span class="expr">${exprHtml(perLed[0].expr)}</span></div>${cmp}<button class="btn" id="bb-send">把最簡式送到主畫面</button>`;
    } else {
      extra = `<h3 class="bb-oh">最簡布林式</h3>${perLed.map((x) => `<div class="result small"><span class="fx">${x.l.label} =</span> <span class="expr">${exprHtml(x.expr)}</span></div>`).join('')}`;
    }
    if (kmOK) {
      extra += `<div class="bb-oh-row"><h3 class="bb-oh">卡諾圖</h3><span class="bb-tbtns"><button class="btn subtle" id="bb-tclear" disabled>清除顏色</button><button class="btn" id="bb-test">${testing ? '停止測試' : '自動測試'}</button></span></div>
        <p class="bb-test-msg" id="bb-test-msg">${testing ? '' : '按「自動測試」會照卡諾圖一格一格撥開關、跑模擬，看 LED 對不對。點格子也能單獨試。'}</p>
        ${perLed.map((x, i) => `${perLed.length > 1 ? `<p class="bb-kml">${x.l.label}</p>` : ''}${kmHtml(i)}`).join('')}
        <h3 class="bb-oh">真值表</h3>`;
    }
    // 主畫面同樣變數數時，推導表多一欄「主畫面」並把不同的列標紅
    const mn2 = hooks.getMain();
    const cmpCol = d.leds.length === 1 && mn2.vars.length === k && k > 0;
    const badRows = new Set<number>(cmpCol ? diffMs ?? [] : []);
    const expOf = (m: number) => (mn2.values[m] === 2 ? '×' : String(mn2.values[m]));
    box.innerHTML = `${d.burnt ? '<p class="ws-err">有 LED 沒有串聯電阻，實際上會燒壞。</p>' : ''}${extra}
      <div class="tt-wrap ws-tt"><table class="tt ws-fade"><thead><tr>${vars.map((v) => `<th>${v}</th>`).join('')}${d.leds.map((l) => `<th>${l.label}</th>`).join('')}${cmpCol ? '<th class="exp" title="主畫面的函數值">主畫面</th>' : ''}</tr></thead><tbody>
        ${d.rows.map((r, m) => `<tr class="${r[0] === 1 ? 'one' : ''}${badRows.has(m) ? ' bad' : ''}" style="--k:${m}">${vars.map((_, i) => `<td>${(m >> (k - 1 - i)) & 1}</td>`).join('')}${r.map((v) => `<td class="f">${v}</td>`).join('')}${cmpCol ? `<td class="exp">${expOf(m)}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>`;
    box.querySelector('#bb-mark')?.addEventListener('click', () => hooks.markDiff?.(diffMs ?? []));
    box.querySelector('#bb-ai')?.addEventListener('click', () => {
      const d2 = derive(b);
      if (!d2.ok || d2.leds.length !== 1) return;
      const k2 = d2.switches.length, vs = d2.switches.map((x) => x.label!);
      const vals = d2.rows.map((r) => r[0] as number);
      const m2 = hooks.getMain();
      const same = m2.vars.length === k2 && k2 > 0;
      const desc = boardDesc();
      aiRefs = desc.refs;
      const info = {
        chips: b.parts.filter((p) => isIC(p.type)).sort((x, y) => x.y - y.y || x.x - y.x).map((p) => `74HC${p.type.slice(2)}`),
        inputs: vs, outputs: d2.leds.map((l) => l.label ?? 'F'),
        expr: coverToString(minimize(vals, k2).cover, vs, vals),
        rows: vals.map((f, m) => ({ m, f, want: same ? m2.values[m] : null })),
        mainExpr: same ? coverToString(minimize(m2.values, k2).cover, m2.vars, m2.values) : null,
        burnt: d2.burnt,
        layout: desc.text,
      };
      // 麵包板入口只有一段對話；板子或主畫面改過（sig 不同）時，對話裡會提示可重新解說
      const sig = JSON.stringify([desc.text, info.rows, info.mainExpr]);
      openAi('board', sig, '麵包板電路', `請解說我接的電路：${info.outputs[0]} = ${info.expr}`, () => boardPrompt(info, false), FALLBACK.board, {
        refs: [...desc.refs.keys()],
        onRef: onAiRef,
        // 追問時板子若改過，把最新的零件與接線一起送給 AI
        refresh: () => { const d3 = boardDesc(); aiRefs = d3.refs; return { text: d3.text, refs: [...d3.refs.keys()] }; },
      });
    });
    box.querySelector('#bb-test')?.addEventListener('click', () => (testing ? stopTest('已停止測試') : runTest()));
    box.querySelector('#bb-tclear')?.addEventListener('click', () => {
      if (testing) stopTest('');
      box.querySelectorAll('.bb-km .cell').forEach((c) => c.classList.remove('t-ok', 't-bad', 'cur'));
      (box.querySelector('#bb-tclear') as HTMLButtonElement).disabled = true;
      const m = box.querySelector('#bb-test-msg');
      if (m) m.textContent = '已清除測試顏色。';
    });
    box.querySelectorAll<SVGGElement>('.bb-km .cell').forEach((c) => c.addEventListener('click', () => { if (!testing) tryCell(Number(c.dataset.m)); }));
    const send = box.querySelector('#bb-send');
    if (send) send.addEventListener('click', () => hooks.sendExpr(coverToString(minimize(d.rows.map((r) => r[0] as number), k).cover, vars, d.rows.map((r) => r[0] as number))));
  }

  // ---- 自動測試：照卡諾圖的格子順序，一格一格把開關撥成那一格的輸入、跑模擬、看 LED ----
  let testing = false, testTimer = 0, testSaved: { id: number; bits?: number; v?: number }[] = [];
  const setInputs = (m: number) => {
    const sw = derive(b).switches, k = sw.length;
    sw.forEach((x, i) => {
      const bit = (m >> (k - 1 - i)) & 1;
      const [id, pos] = x.key.split(':').map(Number);
      const p = b.parts.find((q) => q.id === id);
      if (!p) return;
      if (pos === undefined || Number.isNaN(pos)) p.v = bit as 0 | 1;
      else p.bits = ((p.bits ?? 0) & ~(1 << pos)) | (bit << pos);
    });
    quietRec = true;
    renderParts();
  };
  const ensureRun = () => { if (!running) $<HTMLButtonElement>('#bb-run').click(); };
  /** 撥到第 m 格、跑模擬，回傳每顆 LED 是否跟推導表一致；並把格子標上結果 */
  function tryCell(m: number): boolean {
    ensureRun();
    setInputs(m);
    const d = derive(b);
    const sim = simulate(b);
    const box = $<HTMLElement>('#bb-out-tab');
    let allOk = true;
    d.leds.forEach((l, j) => {
      const got = sim.leds.get(l.id)?.v ?? null;
      const mn = hooks.getMain();
      // 有主畫面可比時以主畫面為準，否則以推導表為準
      const want = mn.vars.length === d.switches.length && mn.values[m] !== 2 && d.leds.length === 1 ? mn.values[m] : d.rows[m][j];
      const ok = got === want;
      if (!ok) allOk = false;
      const cell = box.querySelector<SVGGElement>(`.bb-km[data-led="${j}"] .cell[data-m="${m}"]`);
      box.querySelectorAll(`.bb-km[data-led="${j}"] .cell.cur`).forEach((c) => c.classList.remove('cur'));
      if (cell) { cell.classList.remove('t-ok', 't-bad'); void cell.getBoundingClientRect(); cell.classList.add('cur', ok ? 't-ok' : 't-bad'); }
    });
    const tc = box.querySelector<HTMLButtonElement>('#bb-tclear');
    if (tc) tc.disabled = false;
    return allOk;
  }
  function stopTest(text: string) {
    window.clearTimeout(testTimer);
    if (!testing) return;
    testing = false;
    for (const t of testSaved) { const p = b.parts.find((q) => q.id === t.id); if (p) { p.bits = t.bits; p.v = t.v as 0 | 1 | undefined; } }
    quietRec = true;
    renderParts();
    const btn = $<HTMLElement>('#bb-out-tab').querySelector('#bb-test');
    if (btn) btn.textContent = '自動測試';
    const m = $<HTMLElement>('#bb-out-tab').querySelector('#bb-test-msg');
    if (m) m.innerHTML = text;
    $<HTMLElement>('#bb-out-tab').querySelectorAll('.cell.cur').forEach((c) => c.classList.remove('cur'));
  }
  function runTest() {
    const d = derive(b);
    if (!d.ok) return;
    const k = d.switches.length;
    if (k < 2 || k > 5) return;
    const L = layoutFor(k), order: number[] = [];
    for (let l = 0; l < L.layers; l++) for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++) order.push(cellMinterm(L, l, r, c));
    testSaved = b.parts.filter((p) => p.type === 'DIP' || p.type === 'SW').map((p) => ({ id: p.id, bits: p.bits, v: p.v }));
    testing = true;
    const box = $<HTMLElement>('#bb-out-tab');
    box.querySelectorAll('.bb-km .cell').forEach((c) => c.classList.remove('t-ok', 't-bad', 'cur'));
    const btn = box.querySelector('#bb-test');
    if (btn) btn.textContent = '停止測試';
    const msgEl = box.querySelector('#bb-test-msg');
    let i = 0, bad = 0;
    const step = () => {
      if (!testing) return;
      if (i >= order.length) {
        stopTest(bad ? `<span class="bad">測試完成：${bad} 格不對（紅框）</span>` : `<span class="ok">測試完成：${order.length} 格全部正確</span>`);
        return;
      }
      const m = order[i++];
      if (!tryCell(m)) bad++;
      if (msgEl) msgEl.textContent = `測試中 ${i} / ${order.length}：${d.switches.map((x, j) => `${x.label}=${(m >> (k - 1 - j)) & 1}`).join(' ')}`;
      testTimer = window.setTimeout(step, reduced() ? 60 : 420);
    };
    step();
  }
  svg.addEventListener('pointerdown', () => { if (testing) stopTest('已停止測試（板子被操作）'); }, true);


  renderParts();
  renderOut();
  /** 一鍵放上：清掉目前的板子，換成自動接好的電路。回傳錯誤訊息，成功回傳 null */
  let staging = 0;
  const endStage = () => { if (!staging) return; clearTimeout(staging); staging = 0; canvas.classList.remove('staging'); renderParts(); };
  canvas.addEventListener('pointerdown', endStage, true);
  // 排線在背景執行（Web Worker）；計算中頂端有一條細的進度條，畫面照常可以拖曳縮放
  let worker: Worker | null = null, jobId = 0;
  const busyEl = $<HTMLElement>('#bb-busy');
  function place(n: number, terms: Lit[][]) {
    const id = ++jobId;
    busyEl.classList.add('on');
    msg.classList.remove('err');
    msg.textContent = '正在排線…'; msg.classList.add('on');
    window.clearTimeout((say as unknown as { t?: number }).t);
    const done = (r: AutoResult) => { if (id !== jobId) return; busyEl.classList.remove('on'); apply(r); };
    try {
      worker ??= new Worker(new URL('../logic/autoWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<{ id: number; r: AutoResult }>) => { if (e.data.id === id) done(e.data.r); };
      worker.onerror = () => { worker = null; done(autoBuild(n, terms, nid)); };
      worker.postMessage({ id, n, terms, startId: nid });
    } catch { setTimeout(() => done(autoBuild(n, terms, nid)), 30); }
  }
  function apply(r: AutoResult): string | null {
    if (!r.ok) {
      msg.textContent = `沒辦法自動接線：${r.error}`;
      msg.classList.add('on', 'err');
      window.clearTimeout((say as unknown as { t?: number }).t);
      (say as unknown as { t?: number }).t = window.setTimeout(() => msg.classList.remove('on', 'err'), 4000);
      return r.error;
    }
    msg.classList.remove('err');
    if (wiring) cancelWire();
    endStage();
    useCols(r.cols, r.boards);
    b.parts = r.board.parts; b.wires = r.board.wires; sel = null;
    nid = Math.max(nid, ...b.parts.map((q) => q.id + 1), ...b.wires.map((w) => w.id + 1));
    if (!hooks.reduced()) {
      // 先讓零件依序落下（約 0.45 秒），再一條一條畫線（約 0.9 秒）；點一下畫面就直接跳到完成
      const pStep = Math.min(60, 450 / r.partOrder.length), wStep = Math.min(40, 900 / r.wireOrder.length);
      r.partOrder.forEach((id, i) => stageP.set(id, Math.round(i * pStep)));
      const w0 = Math.round(r.partOrder.length * pStep) + 80;
      r.wireOrder.forEach((id, i) => stageW.set(id, w0 + Math.round(i * wStep)));
      staging = window.setTimeout(() => { staging = 0; canvas.classList.remove('staging'); }, w0 + r.wireOrder.length * wStep + 260);
      canvas.classList.add('staging');
    }
    renderParts();
    renderOut();
    setTab('out'); // 放到麵包板後，右欄直接切到「推導結果」
    record();
    fitAnim();
    say(`已放上 ${r.chips.map((c) => `74HC${c.slice(2)}`).join('、')}，接好 ${r.board.wires.length} 條線；可按 Ctrl+Z 復原`);
    return null;
  }

  /** 匯出目前板子的 PNG（不含選取光暈、游標提示） */
  async function exportImage() {
    sel = null; endStage(); renderParts(); clearOver();
    const over = $<SVGGElement>('#bb-over');
    over.style.display = 'none';
    try {
      await exportPng(world, `卡諾視界-麵包板.png`, { box: world.getBBox(), bg: '#F4F5F7' });
      say('已匯出麵包板圖片');
    } finally { over.style.display = ''; }
  }
  /** 專案檔：讀出／載入目前板子（載入可按 Ctrl+Z 復原） */
  const getBoard = (): Board => JSON.parse(snapB()) as Board;
  function loadBoard(o: Board) {
    if (wiring) cancelWire();
    endStage();
    useCols(o.cols ?? 30, o.boards ?? 1);
    b.parts = o.parts ?? []; b.wires = o.wires ?? []; sel = null;
    nid = Math.max(1, ...b.parts.map((q) => q.id + 1), ...b.wires.map((w) => w.id + 1));
    renderParts(); renderOut(); record();
    fitAnim();
  }

  return {
    place,
    exportImage,
    getBoard,
    loadBoard,
    busy: () => busyEl.classList.contains('on'),
    undo() { undo(); renderBar(); },
    redo() { redo(); renderBar(); },
    syncHist: () => renderBar(),
    /** 接線頁的「恢復預設版面」：右欄寬度回預設、畫面縮放到看得到全部 */
    // 先讓右欄寬度（與 AI 側欄的版面推移）跑完，再用最後的畫布大小算置中
    resetLayout() { setPanelW(PANEL_W, true); window.setTimeout(() => fitAnim(), reduced() ? 0 : 280); },
    refresh() {
      if (!fitted) fit();
      renderParts();
      renderOut();
    },
  };
}
