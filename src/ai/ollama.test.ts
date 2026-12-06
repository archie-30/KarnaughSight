import { describe, expect, it } from 'vitest';
import { cleanMath, pickModels, toHtml } from './ollama';

describe('cleanMath：LaTeX 轉撇號寫法', () => {
  it('bar／overline／上橫線字元', () => {
    expect(cleanMath('$\\bar{A}\\bar{B} + CD$')).toBe("A'B' + CD");
    expect(cleanMath('$\\overline{B}\\cdot\\overline{D}$')).toBe("B'D'");
    expect(cleanMath('A̅B̅')).toBe("A'B'");
    expect(cleanMath('$A \\land \\bar C \\lor D$')).toBe("AC'+D");
    expect(cleanMath('\\overline{AB}')).toBe("(AB)'");
  });
  it('toHtml 會跳脫 HTML 並把條列變區塊', () => {
    expect(toHtml('<b>x</b>')).toBe('&lt;b&gt;x&lt;/b&gt;');
    expect(toHtml('- a\n- b')).toBe('<span class="ai-li"><i>•</i>a</span><span class="ai-li"><i>•</i>b</span>');
  });
});
describe('pickModels', () => {
  it('挑出快速與詳細模型', () => {
    expect(pickModels(['gemma4:latest', 'gemma4:26b'])).toEqual({ fast: 'gemma4:latest', detail: 'gemma4:26b' });
    expect(pickModels(['gemma4:26b'])).toEqual({ fast: null, detail: 'gemma4:26b' });
  });
});
