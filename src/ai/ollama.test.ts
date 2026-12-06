import { describe, expect, it } from 'vitest';
import { cleanMath, pickModels, splitSuggest, toHtml } from './ollama';

describe('cleanMath：LaTeX 轉撇號寫法', () => {
  it('bar／overline／上橫線字元', () => {
    expect(cleanMath('$\\bar{A}\\bar{B} + CD$')).toBe("A'B' + CD");
    expect(cleanMath('$\\overline{B}\\cdot\\overline{D}$')).toBe("B'D'");
    expect(cleanMath('A̅B̅')).toBe("A'B'");
    expect(cleanMath('$A \\land \\bar C \\lor D$')).toBe("AC'+D");
    expect(cleanMath('\\overline{AB}')).toBe("(AB)'");
  });
  it('toHtml 會跳脫 HTML 並把條列變區塊', () => {
    expect(toHtml('<b>x</b>')).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>');
    expect(toHtml('### 標題\n- **a**\n- b')).toBe('<h4>標題</h4><ul><li><b>a</b></li><li>b</li></ul>');
  });
  it('splitSuggest 拆出建議問題', () => {
    expect(splitSuggest('答案\n建議問題：甲問題？｜乙問題？｜丙問題？')).toEqual({ body: '答案', qs: ['甲問題？', '乙問題？', '丙問題？'] });
    expect(splitSuggest('只有答案').qs).toEqual([]);
  });
});
describe('pickModels', () => {
  it('挑出快速與詳細模型', () => {
    expect(pickModels(['gemma4:latest', 'gemma4:26b'])).toEqual({ fast: 'gemma4:latest', detail: 'gemma4:26b' });
    expect(pickModels(['gemma4:26b'])).toEqual({ fast: null, detail: 'gemma4:26b' });
  });
});
