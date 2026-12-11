// The mini player's window (KAN-78, mini.html): its own page, which loads
// only the player, in the appearance the main window last showed.
import React from "react";
import ReactDOM from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
// The fonts of the Appearance page, as in main.tsx.
import "@fontsource/atkinson-hyperlegible/latin-400.css";
import "@fontsource/atkinson-hyperlegible/latin-ext-400.css";
import "@fontsource/atkinson-hyperlegible/latin-700.css";
import "@fontsource/atkinson-hyperlegible/latin-ext-700.css";
import "@fontsource/nunito/latin-400.css";
import "@fontsource/nunito/latin-ext-400.css";
import "@fontsource/nunito/latin-600.css";
import "@fontsource/nunito/latin-ext-600.css";
import "@fontsource/nunito/latin-700.css";
import "@fontsource/nunito/latin-ext-700.css";
import "./App.css";
import "./themes.css";
import "./mini.css";
import { MiniPlayer } from "./components/MiniPlayer";
import { alwaysDark, applyAppearance, cachedAppearance } from "./lib/appearance";

async function start() {
  // Its colours, font and text size are the main window's; always the dark
  // ones, since its text sits on a dark veil.
  applyAppearance(document.documentElement, alwaysDark(cachedAppearance()), "dark");

  // In a plain browser (npm run dev, /mini.html) a fake backend answers,
  // a few tracks already playing. Dropped from production builds.
  if (import.meta.env.DEV && !isTauri()) {
    const { installMockBackend } = await import("./dev/mockBackend");
    installMockBackend({ window: "mini" });
  }

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <MiniPlayer />
    </React.StrictMode>,
  );
}

void start();
