import { explain, termLiterals, type Implicant } from '../logic/qm';

function termHtml(p: Implicant, vars: string[]): string {
  const lits = termLiterals(p, vars.length);
  if (!lits.length) return '1';
  return lits.map((l) => (l.neg ? `<span class="ov">${vars[l.idx]}</span>` : vars[l.idx])).join('');
}

/** 化簡過程：全部用式子表達（Quine–McCluskey 的代數版，程式計算，非 AI） */
export function renderProcess(vars: string[], values: number[], resultHtml: string): string {
  const n = vars.length;
  const t = explain(values, n);
  if (!t.on.length) return `<p class="empty">沒有任何一列輸出為 1，所以 <span class="eq-i">F = 0</span>，不需要化簡。</p>`;
  if (t.primes.length === 1 && t.primes[0].imp.mask === (1 << n) - 1) return `<p class="empty">所有輸入組合的輸出都是 1（或任意項），全部可合併，<span class="eq-i">F = 1</span>。</p>`;

  const T = (p: Implicant) => `<span class="term-i">${termHtml(p, vars)}</span>`;
  const sum = (ps: Implicant[]) => ps.map(T).join('<span class="plus-i"> + </span>');
  const step = (no: number, title: string, body: string) =>
    `<div class="step"><div class="step-no">${no}</div><div class="step-main"><h3>${title}</h3>${body}</div></div>`;
  const line = (html: string, note = '') => `<div class="eq">${html}${note ? `<small>${note}</small>` : ''}</div>`;
  const all = (items: { value: number; mask: number }[]) => items.map((m) => ({ value: m.value, mask: m.mask }));

  // 1 標準積之和
  const round0 = t.rounds[0];
  const onItems = round0.filter((it) => t.on.includes(it.value));
  const dcItems = round0.filter((it) => t.dc.includes(it.value));
  const s1 =
    line(`<span class="fx">F =</span> ${sum(all(onItems))}`, '每個輸出為 1 的輸入組合寫成一個「全變數乘積」') +
    (dcItems.length ? line(`<span class="fx">任意項 d =</span> ${sum(all(dcItems))}`, '可拿來幫助合併，但不一定要被涵蓋') : '');

  // 2 逐輪合併
  const rounds = t.rounds.slice(1);
  const s2 = rounds.length
    ? rounds
        .map((items, k) => {
          const lines = items
            .map((it) => {
              const [a, b] = it.pair!;
              const d = a.value ^ b.value;
              const elim = vars[n - 1 - Math.log2(d)];
              return line(`${T(a)}<span class="plus-i"> + </span>${T(b)}<span class="eq-sign"> = </span>${T(it)}`, `消去 ${elim}${it.combined ? '' : '　→ 質含項'}`);
            })
            .join('');
          return `<div class="round"><div class="round-t">第 ${k + 1} 輪：只差一個變數的兩項合併（X·Y + X·Y' = X）</div>${lines}</div>`;
        })
        .join('') + `<p class="hint small">繼續合併到不能再合併為止；合併不了的項就是「質含項」。</p>`
    : `<p>沒有任何兩項只差一個變數，無法合併；每一項本身就是質含項。</p>`;

  // 3 質含項與必要質含項
  const partsOf = (p: (typeof t.primes)[number]) => onItems.filter((m) => (m.value & ~p.imp.mask) === p.imp.value);
  const multi = t.primes.filter((p) => partsOf(p).length > 1);
  const single = t.primes.filter((p) => partsOf(p).length <= 1);
  const primeLines =
    multi.map((p) => line(`${T(p.imp)}<span class="eq-sign"> = </span>${sum(all(partsOf(p).map((m) => ({ value: m.value, mask: 0 }))))}`, p.essential ? '必要質含項' : '')).join('') +
    (single.length ? line(`${sum(single.map((p) => p.imp))}`, '這些乘積無法再合併，本身就是質含項') : '');
  const ess = t.primes.filter((p) => p.essential);
  const essReason = ess
    .map((p) => {
      const only = onItems.find((m) => t.essentialColumns.has(m.value) && (m.value & ~p.imp.mask) === p.imp.value);
      return only ? line(`${T(only)}<span class="eq-sign"> 只出現在 </span>${T(p.imp)}`, `所以 ${T(p.imp)} 一定要選`) : '';
    })
    .join('');
  const s3 = `<p class="lead-p">質含項各自涵蓋的全變數乘積：</p>${primeLines}${ess.length ? `<p class="lead-p">必要質含項（某個乘積只被它涵蓋）：</p>${essReason}` : ''}`;

  // 4 選擇覆蓋
  const extra = t.primes.filter((p) => p.chosen && !p.essential);
  const s4 =
    `<p>${ess.length ? `先選必要質含項 ${sum(ess.map((p) => p.imp))}` : '沒有必要質含項'}。` +
    `${extra.length ? `剩下的乘積再由 ${sum(extra.map((p) => p.imp))} 補足（在所有可行組合中取項數最少、字面量最少者）。` : '它們已涵蓋所有輸出為 1 的組合。'}</p>` +
    `<div class="result small"><span class="fx">F =</span> ${resultHtml}</div>`;

  return [step(1, '寫成標準積之和', s1), step(2, '逐輪合併', s2), step(3, '找出質含項', s3), step(4, '選出最簡覆蓋', s4)].join('');
}
