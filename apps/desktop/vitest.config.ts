import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    // Only the pure helpers are testable here; the rest of electron/ needs a
    // running Electron.
    include: ["electron/**/*.test.ts"],
  },
});
