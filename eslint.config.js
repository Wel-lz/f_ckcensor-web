import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // код апстрима и сборки не линтим (IDEA.md 8); mock-app.js имитирует чужой код приложения
  {
    ignores: [
      'upstream/',
      'dist/',
      'dist-test/',
      'dist-firefox/',
      'node_modules/',
      'test-results/',
      'playwright-report/',
      'tests/e2e/mock/*.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['src/**/*.ts'],
    languageOptions: { globals: { ...globals.browser, chrome: 'readonly' } },
  },
  {
    files: ['scripts/**/*.mjs', 'tests/**/*.ts', '*.config.{js,ts}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // в тестах `!` после проверок ожиданиями — норма; в коде расширения запрещён
    files: ['tests/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    rules: {
      // запреты из IDEA.md 5.3; дублируются scripts/check-security.mjs
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-properties': [
        'error',
        { object: 'document', property: 'cookie', message: 'ADR-008: cookie сессии не читаем.' },
        { property: 'insertAdjacentHTML', message: 'IDEA.md 5.3: только DOM API / textContent.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]',
          message: 'IDEA.md 5.3: только DOM API / textContent.',
        },
      ],
    },
  },
);
