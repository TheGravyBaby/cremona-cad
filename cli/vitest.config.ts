import { readFileSync } from 'node:fs';
import { mergeConfig } from 'vitest/config';
import base from '../vitest-base.config';

// the CLI's own specs, apart from ng test: they import the panels as plain Node does, so the
// Angular JIT compiler is loaded first, as main.ts loads it, and an SVG imports as its text, as
// build.mjs loads it
export default mergeConfig(base, {
  plugins: [{
    name: 'svg-as-text',
    enforce: 'pre',
    load: (id: string) => (id.endsWith('.svg') ? `export default ${JSON.stringify(readFileSync(id, 'utf8'))};` : null),
  }],
  test: {
    include: ['cli/**/*.spec.ts'],
    setupFiles: ['@angular/compiler'],
  },
});
