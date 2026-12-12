// Primero: define window.dockApi en Tauri antes de que los stores se hidraten (no hace nada fuera de Tauri)
import { currentView } from "./lib/tauri-bridge";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import "./index.css";
import App from "./App.tsx";
import { TaskbarApp } from "./taskbar/TaskbarApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Idioma de los componentes de HeroUI (calendarios, fechas, etc.) */}
    <I18nProvider locale="es-MX">
      {/* La misma página sirve al dock y a la ventana de la barra de tareas (solo Tauri) */}
      {currentView() === "taskbar" ? <TaskbarApp /> : <App />}
    </I18nProvider>
  </StrictMode>,
);
