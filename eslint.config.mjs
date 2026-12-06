import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { existsSync } from 'node:fs';
import jsxA11y from 'eslint-plugin-jsx-a11y';

// eslint-config-next needs the `next` package, which arrives with apps/web.
// Until that app exists, the apps/web block below is empty.
const hasWeb = existsSync(new URL('./apps/web/package.json', import.meta.url));
const nextConfigs = hasWeb
  ? [
      ...(await import('eslint-config-next/core-web-vitals')).default,
      ...(await import('eslint-config-next/typescript')).default,
    ]
  : [];

const webFiles = ['apps/web/**/*.{js,jsx,mjs,ts,tsx}'];

/**
 * Scope a list of flat config objects to apps/web only. Configs that already carry a `files`
 * list keep it, and each entry is ANDed with the apps/web glob (a nested array means "all").
 */
const forWeb = (configs) =>
  configs.map((config) => ({
    ...config,
    files: config.files
      ? config.files.map((pattern) => ['apps/web/**', ...[pattern].flat()])
      : webFiles,
  }));

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/out/**',
      '**/dist/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      'content/upstream/**',
      'apps/web/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,mts,cts}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['tools/**/*.ts', '*.ts'],
    languageOptions: { globals: globals.node },
  },
  // apps/web only: Next.js rules and accessibility checks.
  ...forWeb(nextConfigs),
  // eslint-config-next already registers the jsx-a11y plugin, so only add the recommended rules.
  {
    files: webFiles,
    settings: { next: { rootDir: 'apps/web' } },
    rules: jsxA11y.flatConfigs.recommended.rules,
  },
);
