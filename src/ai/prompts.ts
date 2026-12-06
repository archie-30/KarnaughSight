/** 提示詞：只把程式算好的結果交給 AI，請它用繁中白話解釋；不讓它自己算答案 */
import { explain, termLiterals, type Implicant } from '../logic/qm';
import type { ChatMsg } from './ollama';

const RULES = [
  '你是數位邏輯課的助教，對象是剛學布林代數與卡諾圖的學生。',
  '只能根據使用者提供的資料解釋，資料裡的結果都是程式算好、保證正確的；不要自己重新計算、不要修改答案、不要補充資料沒有的數字。',
  '一律用繁體中文（台灣用語），白話、精簡、條列為主。',
  "補數一律寫成撇號，例如 A'、B'C'；乘積直接連寫（AB），或用 +。",
  '禁止使用 LaTeX、$ 符號、\\bar、\\overline、上橫線字元，也不要用 Markdown 表格。',
  '排版：可用「### 小標題」分段、**粗體** 標出關鍵詞與答案、「- 」條列；段落短一點，方便閱讀。',
  '回答最後一定要另起一行，固定格式寫：建議問題：問題一｜問題二｜問題三（三個學生可能接著問、跟這題相關的問題，每題 20 字內，用全形｜分隔）。',
  '學生追問時，針對問題回答；需要時引用前面提供的資料，不要自己捏造數據。',
].join('\n');

const lenRule = (detail: boolean) => (detail ? '回答 600 字以內，可多舉例。' : '回答 300 字以內，抓重點。');

export const termStr = (p: Implicant, vars: string[]) => {
  const l = termLiterals(p, vars.length);
  return l.length ? l.map((x) => vars[x.idx] + (x.neg ? "'" : '')).join('') : '1';
};

/** 最小項 m 的輸入組合，例如 A=0 B=1 C=1 */
const combo = (m: number, vars: string[]) => vars.map((v, i) => `${v}=${(m >> (vars.length - 1 - i)) & 1}`).join(' ');

/** 化簡結果解說 */
export function simplifyPrompt(vars: string[], values: number[], expr: string, detail: boolean): ChatMsg[] {
  const n = vars.length;
  const t = explain(values, n);
  const small = n <= 4;
  const lines = [
    `變數（由高位到低位）：${vars.join('、')}，共 ${n} 個`,
    `輸出為 1 的最小項：${t.on.length ? t.on.map((m) => (small ? `m${m}（${combo(m, vars)}）` : `m${m}`)).join('、') : '無'}`,
    `任意項（可當 0 或 1）：${t.dc.length ? t.dc.map((m) => `m${m}`).join('、') : '無'}`,
    '質含項（卡諾圖上能圈的最大圈）：',
    ...t.primes.map((p) => `- ${termStr(p.imp, vars)}：涵蓋 ${p.minterms.map((m) => `m${m}`).join('、')}${p.essential ? '（必要質含項）' : ''}${p.chosen ? '（被選入答案）' : ''}`),
    `最簡積之和：F = ${expr}`,
  ];
  return [
    { role: 'system', content: `${RULES}\n${lenRule(detail)}` },
    {
      role: 'user',
      content: `以下是程式化簡的結果：\n${lines.join('\n')}\n\n請解釋：1) 卡諾圖上為什麼這樣圈（每個圈消去了哪個變數）；2) 為什麼這些項必須選、為什麼結果已經是最簡；3) 一句話總結 F 的意思（什麼情況下 F=1）。`,
    },
  ];
}

/** 主畫面邏輯閘電路解說（兩層 AND-OR） */
export function circuitPrompt(vars: string[], cover: Implicant[], expr: string, detail: boolean): ChatMsg[] {
  const n = vars.length;
  const negs = vars.filter((_, i) => cover.some((p) => termLiterals(p, n).some((l) => l.idx === i && l.neg)));
  const ands = cover.filter((p) => termLiterals(p, n).length > 1);
  const lines = [
    `布林式：F = ${expr}`,
    `NOT 閘（反相器）：${negs.length ? negs.map((v) => `${v} → ${v}'`).join('、') : '不需要'}`,
    `AND 閘：${ands.length ? ands.map((p) => `${termLiterals(p, n).map((l) => vars[l.idx] + (l.neg ? "'" : '')).join('、')} → ${termStr(p, vars)}`).join('；') : '不需要'}`,
    `OR 閘：${cover.length > 1 ? `${cover.map((p) => termStr(p, vars)).join('、')} → F` : '不需要'}`,
    '晶片對應：NOT 用 74HC04、AND 用 74HC08（2 輸入，多輸入時串接）、OR 用 74HC32（2 輸入，多輸入時串接）。',
  ];
  return [
    { role: 'system', content: `${RULES}\n${lenRule(detail)}` },
    { role: 'user', content: `以下是程式依最簡式畫出的兩層邏輯閘電路：\n${lines.join('\n')}\n\n請解釋：1) 為什麼積之和會變成「先 AND 再 OR」；2) 每個 NOT、AND、OR 閘各負責什麼；3) 換成 74HC 晶片時要注意什麼（例如 3 輸入 AND 要用兩個 2 輸入 AND 串接）。` },
  ];
}

export interface BoardInfo {
  chips: string[]; // 例如 ['74HC04', '74HC08', '74HC08', '74HC32']
  inputs: string[];
  outputs: string[];
  expr: string; // 由模擬推導出的最簡式
  rows: { m: number; f: number; want: number | null }[]; // want：主畫面的值（null＝無法比較，2＝任意項）
  mainExpr: string | null;
  burnt: boolean;
  layout?: string; // 板上零件與接線清單（有代號 U1、W3…）
}

/** 讓回覆可以指向板上的元件或線：使用者滑過那段文字時，板上會高亮 */
export const REF_RULE = '提到板上某個零件或某幾條線時，用 [說明文字](#代號) 標出來，多個代號用逗號分隔，例如：[這條綠線把開關 A 接到反相器](#W5)、[兩顆 AND 晶片](#U2,U3)。代號只能用資料裡出現過的。每一段說明盡量至少標一次，但不要整句都是連結。';

/** 接線頁：麵包板電路解說（含與主畫面比對） */
export function boardPrompt(info: BoardInfo, detail: boolean): ChatMsg[] {
  const k = info.inputs.length;
  const diff = info.rows.filter((r) => r.want !== null && r.want !== 2 && r.want !== r.f);
  const ones = info.rows.filter((r) => r.f === 1).map((r) => `m${r.m}`);
  const lines = [
    `使用的晶片：${info.chips.length ? info.chips.join('、') : '無'}`,
    `輸入開關：${info.inputs.join('、')}；輸出 LED：${info.outputs.join('、')}`,
    k <= 4
      ? `模擬得到的真值表（${info.inputs.join('')} → ${info.outputs[0]}）：${info.rows.map((r) => `${r.m.toString(2).padStart(k, '0')}→${r.f}`).join('，')}`
      : `模擬得到輸出為 1 的最小項：${ones.join('、') || '無'}`,
    `由模擬推導出的最簡式：${info.outputs[0]} = ${info.expr}`,
    info.mainExpr === null ? '主畫面：變數數量不同，無法比較' : `主畫面的最簡式：F = ${info.mainExpr}`,
    info.mainExpr === null ? '' : diff.length ? `和主畫面不同的列：${diff.map((r) => `m${r.m}（${r.m.toString(2).padStart(k, '0')}）電路=${r.f}、應為=${r.want}`).join('；')}` : '和主畫面完全相同。',
    info.burnt ? '注意：有 LED 沒有串聯電阻，實際會燒壞。' : '',
    info.layout ? `\n目前板子上的實際配置（代號：U＝晶片、SW＝DIP 開關、LED、R＝電阻、PS＝電源、W＝導線）：\n${info.layout}` : '',
  ].filter(Boolean);
  const ask = diff.length
    ? '請解釋：1) 這個電路現在實際算出什麼函數；2) 跟主畫面不同的那幾列代表什麼；3) 最可能接錯的地方（例如少了反相、某個 AND 輸入接錯、OR 少接一項），以及怎麼檢查。'
    : '請解釋：1) 這個電路怎麼算出這個函數（訊號從開關經過哪些閘到 LED）；2) 每顆晶片的角色；3) 實作時要注意的地方（電源、接地、LED 串電阻）。';
  return [
    { role: 'system', content: `${RULES}\n${lenRule(detail)}\n${REF_RULE}` },
    { role: 'user', content: `以下是程式模擬麵包板電路的結果：\n${lines.join('\n')}\n\n${ask}` },
  ];
}

/** AI 沒照格式給建議問題時的備用問題 */
export const FALLBACK = {
  simp: ['為什麼這個圈不能再圈大一點？', '什麼是必要質含項？', '如果改成和之積（POS）會怎樣？'],
  circ: ['可以只用 NAND 閘做出來嗎？', '3 輸入的 AND 要怎麼接？', '為什麼需要反相器？'],
  board: ['LED 為什麼要串電阻？', '怎麼檢查哪條線接錯？', '74HC08 的腳位怎麼看？'],
};
