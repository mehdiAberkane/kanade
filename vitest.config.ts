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
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        // main.tsx only mounts App; it runs in the real app and the preview.
        exclude: ["src/**/*.test.{ts,tsx}", "src/main.tsx", "src/vite-env.d.ts"],
        reporter: ["text", "html"],
        // Reached on 30/11/2026, with the playlists (KAN-31): 99.88 / 99.38 /
        // 99.87 / 99.93 %.
        thresholds: { statements: 99.8, branches: 99.3, functions: 99.8, lines: 99.9 },
      },
    },
  }),
);
