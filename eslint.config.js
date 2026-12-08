// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Enforcement is mechanical, not documentary. These rules are the
 * architecture: break one and lint fails, rather than a README being
 * quietly ignored.
 */
export default tseslint.config(
  { ignores: ['node_modules/**', 'evidence/**', 'graph/**', '.audit/**', 'engagements/*/runbook.html'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // 1. Only core/config may read the environment.
  {
    files: ['**/*.ts'],
    ignores: ['core/config/**'],
    rules: {
      'no-restricted-properties': ['error', {
        object: 'process', property: 'env',
        message: 'Read secrets through core/config (secret()/optionalSecret()), never process.env.',
      }],
      'no-restricted-syntax': ['error', {
        selector: "MemberExpression[object.name='process'][property.name='env']",
        message: 'Read secrets through core/config (secret()/optionalSecret()), never process.env.',
      }],
      'no-restricted-imports': ['error', {
        paths: [
          { name: 'dotenv', message: 'core/config is the only place that loads .env.' },
          { name: '@playwright/test', message: 'Use the playwright LIBRARY; core/runner owns execution.' },
        ],
      }],
    },
  },

  // 2. Only core/safety/guard.ts may touch the network. Both the bare
  //    `fetch(...)` and the `globalThis.fetch(...)` spellings are blocked,
  //    so the chokepoint cannot be stepped around by changing the call style.
  {
    files: ['**/*.ts'],
    ignores: ['core/safety/guard.ts'],
    rules: {
      'no-restricted-globals': ['error', {
        name: 'fetch',
        message: 'Every request goes through SafetyGuard.fetch so the staging-only policy is enforced.',
      }],
      'no-restricted-properties': ['error', {
        object: 'globalThis', property: 'fetch',
        message: 'Every request goes through SafetyGuard.fetch so the staging-only policy is enforced.',
      }],
    },
  },

  // 3. core/contracts imports nothing.
  {
    files: ['core/contracts/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['*'] }],
    },
  },

  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'eqeqeq': ['error', 'always'],
      'no-console': 'off',
    },
  },

  { files: ['tests/**/*.ts'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },

  // Throwaway investigation scrapers. These are one-off `page.evaluate` probes
  // written during a single session to answer a single question — they are NOT
  // system code, are never imported by core/, and are kept only as a record of
  // how a finding was reached. The DOM shapes they read back are genuinely
  // untyped, so `any` here is accurate rather than lazy.
  {
    files: ['scripts/dev/rb/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-empty': 'off',
    },
  },

  // Dev helpers: plain Node ESM, plus browser globals inside page.evaluate.
  {
    files: ['scripts/dev/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        process: 'readonly', console: 'readonly', URL: 'readonly',
        document: 'readonly', setTimeout: 'readonly',
      },
    },
  },
);
