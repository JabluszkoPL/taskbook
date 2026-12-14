/**
 * Core must stay pure: no Node built-ins, no React, no DOM. Read every source
 * file with Vite's raw import (no fs needed) and check the imports.
 */
declare global {
  interface ImportMeta {
    /** Vite's static glob import (typed here to keep vite/client out). */
    glob(
      patterns: string[],
      options: { query: string; import: string; eager: true },
    ): Record<string, unknown>;
  }
}

const sources = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("core purity", () => {
  it("has sources to check", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(5);
  });

  it.each(Object.entries(sources))(
    "%s imports nothing outside core",
    (_file, text) => {
      const specifiers = [
        ...text.matchAll(/(?:import|export)[^"']*from\s+["']([^"']+)["']/g),
      ].map((m) => m[1]);
      for (const spec of specifiers) expect(spec.startsWith("./")).toBe(true);
      expect(text).not.toMatch(
        /\b(document|window|localStorage|process|require)\s*[.(]/,
      );
    },
  );
});
