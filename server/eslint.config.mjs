// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'prisma/migrations/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    rules: {
      // Business logic belongs in services; unused symbols usually mean a
      // half-finished extraction, so they are errors rather than warnings.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'separate-type-imports' }],
      'no-console': ['error', { allow: ['error'] }],
      eqeqeq: ['error', 'smart'],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='Math'][callee.property.name='round']",
          message: 'Do not round money with Math.round. Use Prisma.Decimal arithmetic instead.',
        },
      ],
    },
  },
  {
    // Tests, the seed and the provisioning script are operator-facing tools:
    // printing to the console is their whole point.
    // Seeds and operational scripts report progress to whoever runs them.
    files: ['tests/**/*.ts', 'prisma/seed*.ts', 'scripts/**/*.{mjs,ts}', 'src/scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Plain Node scripts are outside the TypeScript project, so the shared
    // globals have to be declared for them explicitly.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', URL: 'readonly', Buffer: 'readonly' },
    },
  },
  {
    // The serverless entry point is plain JavaScript for the same reason: the
    // platform imports it directly, so it is outside the TypeScript build. It
    // writes to the console deliberately — a configuration failure there
    // happens before the logger it would otherwise use can be loaded.
    files: ['api/**/*.js'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly' },
    },
    rules: { 'no-console': 'off' },
  },
);
