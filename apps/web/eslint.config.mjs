import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*/packages/**', '../../*/packages/**', '../../../*/packages/**', '../../../../*/packages/**', '../../../../../*/packages/**', '../../../../../../*/packages/**', '../packages/**', '../../packages/**', '../../../packages/**', '../../../../packages/**', '../../../../../packages/**', '../../../../../../packages/**'],
              message: 'Import workspace packages via their public @incept/* exports instead of relative paths.',
            },
            {
              group: ['../apps/**', '../../apps/**', '../../../apps/**', '../../../../apps/**', '../../../../../apps/**', '../../../../../../apps/**'],
              message: 'Import workspace apps via their public package exports instead of relative paths.',
            },
          ],
        },
      ],
    },
  },
  globalIgnores(['.next/**', 'next-env.d.ts', 'src/features/docs/importer/docs-push/**']),
]);
