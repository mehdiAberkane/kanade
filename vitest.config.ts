// Tests: the Vite config plus coverage of the whole interface (logic,
// components, fake backend). Component tests run in jsdom, chosen per file
// (`// @vitest-environment jsdom`); the others in Node.
// `npm run test:coverage` fails when coverage drops below the thresholds, set
// just under the level reached: raise them as tests are added, never lower
// them.
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      // The first test of a component file loads the whole App: under
      // coverage, on a busy machine, it went past the 5 s of the default.
      testTimeout: 15_000,
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        // main.tsx only mounts App; it runs in the real app and the preview.
        exclude: ["src/**/*.test.{ts,tsx}", "src/main.tsx", "src/vite-env.d.ts"],
        reporter: ["text", "html"],
        // Reached on 02/12/2026, with the ratings written into the files
        // (KAN-49): 99.93 / 99.41 / 99.95 / 99.96 %.
        thresholds: { statements: 99.92, branches: 99.45, functions: 99.94, lines: 99.95 },
      },
    },
  }),
);
