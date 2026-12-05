// 背景執行自動接線，計算時畫面不會停住
import { autoBuild, type Lit } from './autoWire';

const ctx = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (m: unknown) => void };
ctx.onmessage = (e: MessageEvent<{ id: number; n: number; terms: Lit[][]; startId: number }>) => {
  const { id, n, terms, startId } = e.data;
  ctx.postMessage({ id, r: autoBuild(n, terms, startId) });
};
