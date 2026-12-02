import React from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { App } from "./App";
import { applyTheme, loadThemePref } from "./theme";

// Dropping a file anywhere outside the composer must not navigate the window to it.
for (const t of ["dragover", "drop"]) window.addEventListener(t, (e) => e.preventDefault());

// Apply the saved theme before the first render to avoid a flash.
applyTheme(loadThemePref());

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
