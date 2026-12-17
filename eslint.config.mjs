// Status: DRAFT
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'coverage/**',
      'pnpm-lock.yaml',
      '.diagnostics/**',
      '.playwright-mcp/**',
      'artifacts/**',
      'captures/**',
      'dist/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly' } },
  },
  {
    files: [
      '.agents/skills/verify-oraclecloud/scripts/app.mjs',
      '.agents/skills/verify-oraclecloud/scripts/drive-sample.mjs',
    ],
    languageOptions: { globals: { URL: 'readonly', fetch: 'readonly' } },
  },
);
