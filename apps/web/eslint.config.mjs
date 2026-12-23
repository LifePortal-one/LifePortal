import nextEslintPluginNext from '@next/eslint-plugin-next';
import nx from '@nx/eslint-plugin';
import baseConfig from '../../eslint.config.mjs';

export default [
  { plugins: { '@next/next': nextEslintPluginNext } },
  ...baseConfig,
  ...nx.configs['flat/react-typescript'],
  {
    // public/pose/vision-*: MediaPipe's own build, copied there by next.config.js.
    ignores: ['.next/**/*', '.next-native/**/*', 'public/pose/vision-*'],
  },
  {
    // LP-364: SWR's own `mutate` is lost on a tab out of sight; `lib/mutate.ts` remembers it.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/lib/mutate.ts', 'src/lib/hooks.ts', 'src/**/*.spec.ts', 'src/**/*.spec.tsx'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'swr', importNames: ['mutate'], message: "Use `mutate` from lib/mutate.ts." }] }],
    },
  },
];
