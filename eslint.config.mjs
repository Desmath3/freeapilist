import { defineConfig, globalIgnores } from "eslint/config"
import js from "@eslint/js"
import ts from "typescript-eslint"
import astro from "eslint-plugin-astro"
import globals from "globals"

export default defineConfig(
  globalIgnores([
    "**/.*/**",
    "node_modules/**",
    "dist/**",
    "test-results/**",
    "playwright-report/**",
    "docs/mockup/**",
    "docs/refresh/**",
  ]),
  {
    files: ["**/*.{js,mjs,ts}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["**/*.ts"],
    extends: [ts.configs.recommended],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
  },
  astro.configs.recommended,
)
