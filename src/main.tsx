// Primero: define window.dockApi en Tauri antes de que los stores se hidraten (no hace nada en Electron)
import "./lib/tauri-bridge";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import "./index.css";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Idioma de los componentes de HeroUI (calendarios, fechas, etc.) */}
    <I18nProvider locale="es-MX">
      <App />
    </I18nProvider>
  </StrictMode>,
);
