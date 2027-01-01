// Tests: the Vite config plus coverage of the whole interface (logic,
// components, fake backend). Component tests run in jsdom, chosen per file
// (`// @vitest-environment jsdom`); the others in Node.
// `npm run test:coverage` fails when coverage drops below the thresholds, set
// just under the level reached: raise them as tests are added, never lower
// them.
import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      // The first test of a component file loads the whole App: under
      // coverage, on a busy machine, it went past the 5 s of the default.
      testTimeout: 15_000,
      // Kanade opens on the music in the tests, where most of them begin.
      setupFiles: ["src/dev/testSetup.ts"],
      // The music line for Claude Code (claude-mod, KAN-119): what it makes of the
      // script's lines is plain code, tested here too, its test kit read as
      // Vitest. The rest needs Claude Code itself (`claude plugin test`).
      alias: { "claude-code/testing": "vitest" },
      exclude: [...configDefaults.exclude, "claude-mod/tests/band.test.tsx"],
      // Stylesheets are empty in the tests, but for those read as text
      // (`./App.css?raw`): styles.test.ts checks the page they make.
      css: { include: [/\.css\?raw$/] },
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}", "claude-mod/hooks/player.ts"],
        // main.tsx and mini.tsx only mount App and the mini player (KAN-78);
        // they run in the real app and the preview.
        exclude: ["src/**/*.test.{ts,tsx}", "src/main.tsx", "src/mini.tsx", "src/vite-env.d.ts"],
        reporter: ["text", "html"],
        // Reached on 06/12/2026, with the listening statistics (KAN-50):
        // 99.93 / 99.56 / 100 / 99.97 %.
        thresholds: { statements: 99.94, branches: 99.6, functions: 99.99, lines: 99.97 },
      },
    },
  }),
);
