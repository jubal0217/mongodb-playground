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
  // sim-core gives the same answer in a browser, a worker or a test: no DOM, no real clock, no real randomness.
  // The scenarios run beside it in the browser and judge its playgrounds, so they follow the same rules.
  {
    files: ['packages/sim-core/src/**/*.ts', 'packages/scenarios/src/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...[
          'window',
          'document',
          'navigator',
          'localStorage',
          'sessionStorage',
          'setTimeout',
          'setInterval',
          'performance',
          'process',
        ].map((name) => ({
          name,
          message: 'sim-core has no DOM or host APIs. Keep state in the playground.',
        })),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Use the playground clock.' },
        { object: 'Math', property: 'random', message: 'Use nextRandom(playground).' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Use the playground clock.',
        },
      ],
    },
  },
  // apps/web only: Next.js rules and accessibility checks.
  ...forWeb(nextConfigs),
  // eslint-config-next already registers the jsx-a11y plugin, so only add the recommended rules.
  {
    files: webFiles,
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      // Safari drops list semantics from a list styled with list-style: none, unless it has role="list".
      'jsx-a11y/no-redundant-roles': ['error', { ul: ['list'], ol: ['list'] }],
    },
  },
);
