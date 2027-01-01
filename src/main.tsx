// Primero: define window.dockApi en Tauri antes de que los stores se hidraten (no hace nada fuera de Tauri)
import { currentView } from "./lib/tauri-bridge";
import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { MotionConfig } from "motion/react";
import "./index.css";

// Cada ventana carga solo lo suyo: la barra de tareas no necesita las píldoras, la configuración
// ni la paleta del dock (y el dock no necesita la ventana de la barra). La del escritorio, la barra
// superior, los widgets y la barra de tareas principal; la tarjeta del centro de la pantalla, solo
// la tarjeta; la ventana de Configuración, solo la configuración; la del salvapantallas, solo el reloj
const view = currentView();
// eslint-disable-next-line react-refresh/only-export-components -- punto de entrada: aquí no hay recarga en caliente
const View = view === "desk"
  ? lazy(() => import("./desk/DeskApp").then((m) => ({ default: m.DeskApp })))
  : view === "taskbar"
  ? lazy(() => import("./taskbar/TaskbarApp").then((m) => ({ default: m.TaskbarApp })))
  : view === "alert"
    ? lazy(() => import("./alert/AlertApp").then((m) => ({ default: m.AlertApp })))
    : view === "settings"
      ? lazy(() => import("./settings/SettingsApp").then((m) => ({ default: m.SettingsApp })))
      : view === "saver"
        ? lazy(() => import("./saver/SaverApp").then((m) => ({ default: m.SaverApp })))
        : lazy(() => import("./App.tsx"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Idioma de los componentes de HeroUI (calendarios, fechas, etc.) */}
    <I18nProvider locale="es-MX">
      {/* Con "Efectos de animación" desactivado en Windows, sin desplazamientos ni escalas (la
          opacidad sí se anima): para todo el dock, no solo las islas */}
      <MotionConfig reducedMotion="user">
        {/* La misma página sirve al dock y a la ventana de la barra de tareas (solo Tauri) */}
        <Suspense fallback={null}>
          <View />
        </Suspense>
      </MotionConfig>
    </I18nProvider>
  </StrictMode>,
);
