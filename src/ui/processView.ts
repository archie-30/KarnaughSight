import { explain, implicantBits, termLiterals, type Implicant } from '../logic/qm';

const bin = (m: number, n: number) => m.toString(2).padStart(n, '0');

function termHtml(p: Implicant, vars: string[]): string {
  const lits = termLiterals(p, vars.length);
  if (!lits.length) return '1';
  return lits.map((l) => (l.neg ? `<span class="ov">${vars[l.idx]}</span>` : vars[l.idx])).join('');
}

/** 化簡過程：Quine–McCluskey 每一步（程式計算，非 AI） */
export function renderProcess(vars: string[], values: number[], resultHtml: string): string {
  const n = vars.length;
  const t = explain(values, n);
  if (!t.on.length) return `<p class="empty">沒有任何最小項為 1，所以 F = 0，不需要化簡。</p>`;
  if (t.primes.length === 1 && t.primes[0].imp.mask === (1 << n) - 1) return `<p class="empty">所有格子都是 1（或任意項），可全部合併成一個項，F = 1。</p>`;

  const step = (no: number, title: string, body: string) =>
    `<div class="step"><div class="step-no">${no}</div><div class="step-main"><h3>${title}</h3>${body}</div></div>`;

  // 1 列出最小項
  const s1 = `<div class="chips">${t.on.map((m) => `<span class="mchip">m${m}<b>${bin(m, n)}</b></span>`).join('')}${t.dc.map((m) => `<span class="mchip dc">d${m}<b>${bin(m, n)}</b></span>`).join('')}</div>
    <p class="hint small">每個 m 是輸出為 1 的列，右側是二進位（${vars.join('')} 由高位到低位）${t.dc.length ? '；d 是任意項，可用來幫助合併，但不必被覆蓋' : ''}。</p>`;

  // 2 分組合併
  const roundHtml = t.rounds
    .map((items, k) => {
      const rows = items
        .map((it, i) => {
          const ones = it.value.toString(2).split('1').length - 1;
          const first = i === 0 || ones !== (items[i - 1].value.toString(2).split('1').length - 1);
          return `<tr class="${first && i ? 'gap' : ''}"><td>${first ? ones : ''}</td><td class="mono">${implicantBits(it, n)}</td><td>${it.minterms.map((m) => `m${m}`).join(', ')}</td><td>${it.combined ? '<span class="tag">已合併 ↓</span>' : '<span class="tag prime">質含項</span>'}</td></tr>`;
        })
        .join('');
      return `<table class="pt"><caption>${k === 0 ? '第 0 輪：每個最小項' : `第 ${k} 輪：只差一個位元的兩項合併，差異處以 - 表示`}</caption><thead><tr><th>1 的個數</th><th>${vars.join('')}</th><th>涵蓋</th><th>狀態</th></tr></thead><tbody>${rows}</tbody></table>`;
    })
    .join('');
  const s2 = `<div class="pt-wrap">${roundHtml}</div><p class="hint small">依「含 1 的個數」分組，只有相鄰組、且只差一個位元的兩項能合併；合併不了的就是質含項。</p>`;

  // 3 質含項表
  const head = t.columns.map((m) => `<th class="${t.essentialColumns.has(m) ? 'ess' : ''}">m${m}</th>`).join('');
  const rows = t.primes
    .map((p) => {
      const cells = t.columns.map((m) => `<td class="${t.essentialColumns.has(m) ? 'ess' : ''}">${p.minterms.includes(m) ? '●' : ''}</td>`).join('');
      return `<tr class="${p.chosen ? 'chosen' : ''}"><th class="lead"><span class="term">${termHtml(p.imp, vars)}</span><small class="mono">${implicantBits(p.imp, n)}</small></th>${cells}<td>${p.essential ? '<span class="tag ess">必要</span>' : p.chosen ? '<span class="tag chosen">選用</span>' : '<span class="tag">未選</span>'}</td></tr>`;
    })
    .join('');
  const s3 = `<div class="pt-wrap"><table class="pt chart"><thead><tr><th>質含項</th>${head}<th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint small">某一欄只有一個 ●，那一列就是<b>必要質含項</b>，一定要選（欄位以色塊標示）。</p>`;

  // 4 選擇覆蓋
  const ess = t.primes.filter((p) => p.essential);
  const extra = t.primes.filter((p) => p.chosen && !p.essential);
  const s4 = `<p>${ess.length ? `必要質含項：${ess.map((p) => `<span class="term">${termHtml(p.imp, vars)}</span>`).join('、')}。` : '沒有必要質含項。'}
    ${extra.length ? `其餘最小項由 ${extra.map((p) => `<span class="term">${termHtml(p.imp, vars)}</span>`).join('、')} 補足（在所有可行組合中取項數最少、字面量最少者）。` : '它們已經覆蓋了所有最小項。'}</p>
    <div class="result small"><span class="fx">F =</span> ${resultHtml}</div>`;

  return [step(1, '列出最小項', s1), step(2, '分組合併', s2), step(3, '質含項表', s3), step(4, '選出最簡覆蓋', s4)].join('');
}
