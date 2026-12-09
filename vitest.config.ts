import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Session encryption needs a secret; tests never touch real cookies.
    env: { SESSION_SECRET: "test-secret-for-vitest-only" },
  },
});
