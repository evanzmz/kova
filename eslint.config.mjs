import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import eslintConfigPrettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    settings: {
      next: {
        rootDir: "apps/web/",
      },
    },
  },
  // Relax React Compiler strict rules for third-party generated coss ui primitives.
  {
    files: [
      "apps/web/src/components/ui/**/*.{ts,tsx}",
      "apps/web/src/components/chat/**/*.{ts,tsx}",
      "apps/web/src/hooks/use-composer-editor.ts",
      "apps/web/src/lib/composer-editor.ts",
    ],
    rules: {
      "react-hooks/purity": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/immutability": "off",
    },
  },
  eslintConfigPrettier,
  globalIgnores([
    ".next/**",
    "apps/web/.next/**",
    "out/**",
    "apps/web/out/**",
    "build/**",
    "next-env.d.ts",
    "apps/web/next-env.d.ts",
    "drizzle/**",
    "apps/web/drizzle/**",
    ".agents/**",
    ".kova-data/**",
    "packages/*/dist/**",
  ]),
]);

export default eslintConfig;
