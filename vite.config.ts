import { defineConfig } from 'vitest/config';
import pkg from './package.json';

// base 對應 GitHub Pages：https://archie-30.github.io/KarnaughSight/
export default defineConfig({
  base: '/KarnaughSight/',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  test: { include: ['src/**/*.test.ts'] },
});
