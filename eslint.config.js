import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["homeassistant/www/sol-app.js", "_site/", "**/.venv/"] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: "module" },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
      "no-var": "error",
      "prefer-const": ["error", { destructuring: "all" }],
    },
  },
  {
    files: ["apps/sol-app/src/**", "homeassistant/www/**", "tests/sol-app/preview/**"],
    languageOptions: { globals: globals.browser },
  },
  { files: ["*.js", "**/*.mjs"], languageOptions: { globals: globals.node } },
];
