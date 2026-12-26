import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

/** The architecture's rules about who may import what (docs/architecture.md), as lint errors. */
const MAPLIBRE = {
  name: 'maplibre-gl',
  allowTypeImports: true,
  message: 'Only map-runtime.ts and lazily loaded modules may load MapLibre; use `import type` so the page shell stays small.',
}
const REACT = { regex: '^react(-dom)?(/|$)', message: 'core/ and state/ stay free of React.' }
const layer = (folders, message) => ({ regex: `^(@/|(\\.\\.?/)+)(${folders.join('|')})(/|$)`, message })
const CORE = [REACT, layer(['app', 'components', 'extensions', 'features', 'integrations', 'stories'], 'core/ only knows state/, style/, lib/ and types.')]
const imports = (patterns = [], paths = [MAPLIBRE]) => ({
  '@typescript-eslint/no-restricted-imports': ['error', { paths, patterns }],
  // The same for `import()`, which that rule doesn't look at. (A selector's regular expression can't contain a slash.)
  'no-restricted-syntax': ['error', ...patterns.map(({ regex, message }) => ({
    selector: `ImportExpression[source.value=/${regex.replaceAll('/', '\\u002F')}/]`,
    message,
  }))],
})

export default defineConfig(
  globalIgnores(['dist']),
  {
    extends: [js.configs.recommended, tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      ...imports(),
    },
  },
  {
    files: ['src/core/**/*.{ts,tsx}'],
    rules: imports(CORE),
  },
  {
    files: ['src/state/**/*.{ts,tsx}'],
    rules: imports([REACT, layer(['app', 'components', 'core', 'extensions', 'features', 'integrations', 'stories'], 'state/ is the bottom layer: it only knows style/, lib/ and types.')]),
  },
  {
    files: ['src/integrations/**/*.{ts,tsx}', 'src/stories/**/*.{ts,tsx}'],
    rules: imports([layer(['app', 'components', 'features'], 'Commands and stories work without the user interface.')]),
  },
  // The modules that need MapLibre at run time; each is loaded lazily.
  {
    files: ['src/core/maplibre-setup.ts', 'src/core/imagery/cog.ts', 'src/core/time/follow.ts', 'src/core/compare/compare-map.ts'],
    rules: imports(CORE, []),
  },
  {
    files: ['src/features/map/map-runtime.ts'],
    rules: imports([], []),
  },
)
