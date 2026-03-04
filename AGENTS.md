Preferences:

- Don't read anything inside of `docs/` unless I explicitly tell you to.
- Prefer to use `pnpm` over `npm` (i.e. `pnpm format` rather than `npm run format`)

Handy npm scripts:

```json
"scripts": {
  "clean": "rm -rf dist",
  "prebuild": "pnpm run clean",
  "build": "tsc -p tsconfig.build.json",
  "typecheck": "tsc",
  "pretest": "pnpm run build",
  "test": "vitest run",
  "test:coverage": "vitest run --coverage",
  "test:watch": "vitest",
  "lint": "eslint .",
  "format": "prettier --write ."
}
```
