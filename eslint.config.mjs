import { defineConfig } from "eslint/config";
import next from "eslint-config-next";

export default defineConfig([
    {
        ignores: [
            ".next-dev/**",
            ".next/**",
            "dist/**",
            "coverage/**",
            "playwright-report/**",
            "test-results/**",
            ".audit-backups/**",
            "public/downloads/**",
            "supabase/**",
            "packages/**/__pycache__/**",
        ],
    },
    {
        extends: [...next],
    },
]);
