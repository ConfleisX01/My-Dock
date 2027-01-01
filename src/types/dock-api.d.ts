import type { InstalledApp, OpenWindow, PinnedApp, RunningInfo, WindowAction } from "@/types/apps";
import type { DockDisplaySettings, DockDisplayState, DockLoginItem } from "@/types/display";
import type { AudioSession, DockMediaState, MediaCommand, MediaTimeline, MediaVolume, PrivacyState, SystemStats } from "@/types/media";
import type { DockNotification, NotificationsInfo, NotificationsStatus } from "@/types/notification";
import type { ShortcutAction, ShortcutMap, ShortcutStatus } from "@/lib/shortcuts";
import type { ClipItem } from "@/types/clipboard";
import type { Game } from "@/types/games";
import type { HueCatalog, HueCommand, HueScanResult, HueSnapshot, HueState, HueStatus } from "@/types/hue";
import type { RemoteFirewallResult, RemoteInfo } from "@/types/remote";
import type { DeckButton, DeckDockFunction, DeckDraft, DeckPatch, DeckSaveResult, DeckState } from "@/types/deck";
import type { BankAlert } from "@/lib/bank-movements";
import type { SubscriptionAction, SubscriptionAlert } from "@/lib/subscriptions";
import type { PackageAction, PackageAlert } from "@/lib/packages";
import type { CameraConfig, CameraConfigInput } from "@/types/camera";
import type { MapEvent, MapRect, MlLinked, MlPurchases, MlSession } from "@/types/mercadolibre";
import type { ShareAddResult, SharePatch, ShareState, ShareTarget } from "@/types/share";
import type { UpdaterState } from "@/types/updater";
import type { GameModeConfig, GameModeState } from "@/types/game-mode";
import type { AppInfo, FileOpen, SearchHits, SearchPatch, SearchState, SystemAction } from "@/types/search";
import type { BatteryState, TaskbarPeek, TaskbarPress, TaskbarSettings, TaskbarState, ThumbnailSlot, TrayClick, TrayIconInfo, DropTarget, FileDragEvent } from "@/types/taskbar";
import type { AudioDevices, RadioKind, RadiosState, TopBarAction, TopBarNativeSettings, TopBarRequest, TopBarState, TopBarStatus, WallpaperState, WindowPlacement } from "@/types/topbar";
import type { DeskLayout, DeskRect } from "@/types/desk";
import type { AiAlert, AiAlertAction, AiApiInfo, AiNotification, AiScriptMode, AiScriptState, BusyProgram, SaverConfig, SaverInfo, SaverState } from "@/types/ai";

/** API del dock: la implementa src/lib/tauri-bridge.ts. */
declare global {
    interface Window {
        dockApi?: {
            storage: {
                getItem: (key: string) => string | null;
                setItem: (key: string, value: string) => void;
                removeItem: (key: string) => void;
                /** Otra ventana guardó `key` (value null = borrada). Solo Tauri: dock y barra de tareas */
                onChange?: (callback: (key: string, value: string | null) => void) => () => void;
            };
            setIgnoreMouseEvents: (ignore: boolean) => void;
            requestFocus: (focus: boolean) => void;
            setIslands: (rects: { x: number; y: number; width: number; height: number }[]) => void;
            onNotification: (callback: (notification: DockNotification) => void) => () => void;
            onMedia: (callback: (state: DockMediaState | null) => void) => () => void;
            mediaCommand: (command: MediaCommand) => void;
            getMedia: () => Promise<DockMediaState | null>;
            onMediaTimeline: (callback: (timeline: MediaTimeline | null) => void) => () => void;
            getMediaTimeline: () => Promise<MediaTimeline | null>;
            onMediaVolume?: (callback: (volume: MediaVolume | null) => void) => () => void;
            onAudioDevice?: (callback: (device: { name: string } | null) => void) => () => void;
            onPrivacy?: (callback: (privacy: PrivacyState | null) => void) => () => void;
            onSystemStats?: (callback: (stats: SystemStats) => void) => () => void;
            getNotificationsInfo: () => Promise<NotificationsInfo>;
            removeWindowsNotifications: (ids: string[]) => void;
            onNotificationRemoved: (callback: (windowsId: string) => void) => () => void;
            onNotificationIds: (callback: (ids: string[]) => void) => () => void;
            onAppIcon: (callback: (payload: { appId: string; icon: string }) => void) => () => void;
            onNotificationsStatus: (callback: (status: NotificationsStatus) => void) => () => void;
            openApp: (appId: string) => void;
            openSettings: (page: "notifications" | "privacy" | "focus" | "microphone" | "camera" | "battery") => void;
            registerHelperIdentity: () => Promise<{ ok: boolean; message: string }>;
            listApps: (refresh?: boolean) => Promise<{ ok: boolean; apps: InstalledApp[]; message?: string }>;
            getAppIcon: (id: string) => Promise<string | null>;
            pickAppFile: () => Promise<Omit<PinnedApp, "id"> | null>;
            launchApp: (item: Pick<PinnedApp, "kind" | "target">) => Promise<{ ok: boolean; message?: string }>;
            watchApps?: (targets: string[]) => void;
            activateApp?: (item: Pick<PinnedApp, "kind" | "target">) => Promise<{
                ok: boolean;
                action?: "focused" | "minimized" | "cycled" | "launched";
                message?: string;
            }>;
            webSearch?: (query: string) => void;
            /** Buscador del dock (src-tauri/src/search.rs): ajustes, índice propio y qué hacer con un resultado */
            search?: {
                get: () => Promise<SearchState>;
                set: (patch: SearchPatch) => Promise<SearchState>;
                pickFolder: () => Promise<SearchState>;
                query: (text: string) => Promise<SearchHits | null>;
                /** Rehace el índice si ya tiene un rato (o siempre, con force) */
                refresh: (force?: boolean) => void;
                open: (path: string, how: FileOpen) => Promise<boolean>;
                appInfo: (id: string) => Promise<AppInfo | null>;
                appAction: (id: string, how: "admin" | "reveal") => Promise<boolean>;
                system: (action: SystemAction) => Promise<boolean>;
                /** Icono de Windows de un archivo o programa (data URL) */
                icon: (path: string) => Promise<string | null>;
                onChange: (callback: (state: SearchState) => void) => () => void;
            };
            openLink?: (url: string) => Promise<boolean>; // solo http(s), en el navegador
            // Tus gastos en CSV: Windows pregunta dónde; la ruta guardada, o null si cancelas
            expenses?: {
                saveCsv: (name: string, csv: string) => Promise<string | null>;
            };
            fetchCalendar?: (url: string) => Promise<{ ok: true; text: string } | { ok: false; message: string }>;
            clipboard?: {
                list: () => Promise<ClipItem[]>;
                setEnabled: (enabled: boolean) => void;
                copy: (id: string) => Promise<boolean>;
                paste: (id: string, delayMs?: number) => Promise<boolean>;
                pin: (id: string, pinned: boolean) => void;
                remove: (id: string) => void;
                clear: () => void;
                onChange: (callback: (list: ClipItem[]) => void) => () => void;
            };
            /** Actualizaciones automáticas desde GitHub Releases */
            updater?: {
                get: () => Promise<UpdaterState>;
                /** Comprueba y, si hay versión nueva, la descarga. Devuelve el estado final */
                check: () => Promise<UpdaterState>;
                /** Instala la descargada: el dock se cierra y el instalador lo vuelve a abrir */
                install: () => Promise<UpdaterState>;
                /** Cambios de estado; llama también con el actual al suscribirse */
                onStatus: (callback: (state: UpdaterState) => void) => () => void;
            };
            /** Conexión con el teléfono por la red local (avisos e imágenes) */
            remote?: {
                info: () => Promise<RemoteInfo | null>;
                /** Token nuevo: el anterior deja de valer */
                regenerateToken: () => Promise<RemoteInfo | null>;
                /** Crea la regla del firewall de Windows (pide permiso de administrador) */
                allowFirewall: () => Promise<RemoteFirewallResult>;
            };
            /** Archivos entre el teléfono y la PC por la red local (mismo servidor y token) */
            share?: {
                get: () => Promise<ShareState | null>;
                set: (patch: SharePatch) => Promise<ShareState | null>;
                /** Diálogo de Windows para elegir la carpeta de las imágenes o del resto de lo recibido */
                pickFolder: (target: ShareTarget) => Promise<ShareState | null>;
                /** Diálogo de Windows para ofrecer archivos de la PC al teléfono */
                addFiles: () => Promise<ShareAddResult>;
                /** Ofrece lo que haya en el portapapeles (una captura o archivos copiados); `label`: nombre de la captura */
                addClipboard: (label: string) => Promise<ShareAddResult>;
                /** Deja de ofrecer un archivo (todos con null); el archivo no se borra */
                remove: (id: string | null) => Promise<ShareState | null>;
                /**
                 * Abre un archivo (o lo muestra en su carpeta con `reveal`; un programa, siempre así);
                 * null abre la carpeta de lo recibido (`target`, por defecto la de las imágenes)
                 */
                open: (id: string | null, reveal?: boolean, target?: ShareTarget) => void;
                onChange: (callback: (state: ShareState) => void) => () => void;
            };
            /** Botones del teléfono (como un Stream Deck): se configuran aquí y se pulsan en la página del teléfono */
            deck?: {
                get: () => Promise<DeckState | null>;
                set: (patch: DeckPatch) => Promise<DeckState | null>;
                /** Crea (sin id) o cambia un botón */
                save: (button: DeckDraft | DeckButton) => Promise<DeckSaveResult>;
                remove: (id: string) => Promise<DeckState | null>;
                /** Lo lleva a la posición `index` */
                move: (id: string, index: number) => Promise<DeckState | null>;
                /** Hace lo que diga un botón ya guardado, como si se pulsara en el teléfono */
                try: (id: string) => Promise<{ ok: boolean; error?: string }>;
                /** Diálogo de Windows para un botón "Abrir": archivo o carpeta. null si se cancela */
                pick: (folder: boolean) => Promise<string | null>;
                /** Un botón pidió una función que vive en la UI (No molestar, temporizador) */
                onAction: (callback: (action: DeckDockFunction) => void) => () => void;
            };
            /** Tarjeta en el centro de la pantalla, encima de todo (src-tauri/src/alert.rs) */
            alert?: {
                /** Desde el dock: la muestra (o la deja esperando a que termine la anterior) */
                show: (alert: BankAlert | SubscriptionAlert | PackageAlert | AiAlert) => Promise<void>;
                /** Desde la ventana de la tarjeta: la siguiente, o null (y la ventana se cierra) */
                next: () => Promise<BankAlert | SubscriptionAlert | PackageAlert | AiAlert | null>;
                /** Desde la ventana de la tarjeta: dónde están sus botones (el resto deja pasar el ratón) */
                setHitRegions: (rects: { x: number; y: number; width: number; height: number }[]) => void;
                /** Desde la ventana de la tarjeta: se pulsó un botón (lo recibe el dock) */
                action: (action: SubscriptionAction | PackageAction | AiAlertAction) => Promise<void>;
                /** En el dock: los botones pulsados en las tarjetas */
                onAction: (callback: (action: SubscriptionAction | PackageAction | AiAlertAction) => void) => () => void;
                /** Desde la ventana de la tarjeta, mientras se ve una que se queda («en tu puerta»): sigue viva */
                alive: () => Promise<void>;
                /** Desde el dock: la de «en tu puerta» de ese paquete ya no va (se quita de la pantalla y de la cola) */
                retire: (id: string) => Promise<void>;
                /** En la ventana de la tarjeta: la de «en tu puerta» de ese paquete ya no va */
                onRetire: (callback: (id: string) => void) => () => void;
            };
            /** La cámara de la entrada, para las tarjetas de los paquetes (src-tauri/src/camera.rs) */
            camera?: {
                /** Sus datos, sin la contraseña */
                config: () => Promise<CameraConfig>;
                /** Los guarda (la contraseña, cifrada). Si no valen, rechaza con el porqué */
                save: (config: CameraConfigInput) => Promise<CameraConfig>;
                /** Los borra */
                clear: () => Promise<CameraConfig>;
                /** Una foto (JPEG). Si no sale, rechaza con un CameraFail */
                snapshot: () => Promise<ArrayBuffer>;
            };
            /** Tu sesión de Mercado Libre y el mapa del repartidor en las tarjetas (src-tauri/src/mercadolibre.rs) */
            mercadolibre?: {
                /** Si el dock tiene tu sesión */
                session: () => Promise<MlSession>;
                /** Al iniciarla o cerrarla (también si Mercado Libre la cerró) */
                onSession: (callback: (session: MlSession) => void) => () => void;
                /** Abre la ventana para iniciar sesión (se cierra sola al entrar) */
                login: () => Promise<void>;
                /** Borra tu sesión (el perfil de Mercado Libre del dock) */
                logout: () => Promise<MlSession>;
                /** Desde el dock: tus compras de la lista de Mercado Libre, leídas con tu sesión en una ventana que no se ve. Rechaza con el porqué */
                purchases: () => Promise<MlPurchases>;
                /** El mapa encontró la página de la compra de un paquete (para guardarla con él) */
                onLinked: (callback: (linked: MlLinked) => void) => () => void;
                /** La página de la compra de un paquete ("test": la de la prueba), solo en memoria; null la olvida. Rechaza con el porqué si no es de Mercado Libre */
                remember: (id: string, url: string | null) => Promise<void>;
                /** Desde la tarjeta: abre el mapa encima de su hueco. El número de este mapa (sus avisos lo llevan) */
                openMap: (input: { id: string; product: string | null; url: string | null; order: string | null; rect: MapRect; radius: [number, number, number, number] }) => Promise<number>;
                /** Desde la tarjeta: el hueco se movió */
                moveMap: (rect: MapRect) => Promise<void>;
                /** Desde la tarjeta: se va; el mapa también */
                closeMap: () => Promise<void>;
                /** En la tarjeta: lo que pasa con su mapa */
                onMap: (callback: (event: MapEvent) => void) => () => void;
            };
            hue?: {
                setEnabled: (enabled: boolean) => void;
                /** Foco elegido (null = el de MY_DOCK_HUE_ADDRESS); si corre, el servicio se relanza. false si no es válida */
                setAddress: (address: string | null) => Promise<boolean>;
                /** Busca los focos Hue cercanos (unos 10 s) */
                scan: () => Promise<HueScanResult>;
                get: () => Promise<HueSnapshot | null>;
                command: (command: HueCommand) => Promise<boolean>;
                onStatus: (callback: (status: { status: HueStatus; message: string }) => void) => () => void;
                onState: (callback: (state: HueState) => void) => () => void;
                onCatalog: (callback: (catalog: HueCatalog) => void) => () => void;
                onError: (callback: (message: string) => void) => () => void;
            };
            onAppsRunning?: (callback: (running: Record<string, RunningInfo>) => void) => () => void;
            /** Barra de tareas propia: ventanas abiertas (solo Tauri). Devuelve la lista actual */
            listWindows?: (on: boolean) => Promise<OpenWindow[]>;
            onWindows?: (callback: (windows: OpenWindow[]) => void) => () => void;
            windowAction?: (action: WindowAction, hwnd: string) => Promise<{ ok: boolean; result: string }>;
            /** Fija la app de una ventana: Rust se lo pide al dock (onPinRequest) */
            pinWindow?: (hwnd: string) => Promise<boolean>;
            onPinRequest?: (callback: (item: Omit<PinnedApp, "id">) => void) => () => void;
            /** Accesos directos fijados en la barra de Windows, listos para fijar (solo Tauri) */
            getWindowsPins?: () => Promise<Omit<PinnedApp, "id">[]>;
            getDisplay: () => Promise<DockDisplayState | null>;
            setDisplay: (patch: Partial<DockDisplaySettings>) => Promise<DockDisplayState | null>;
            onDisplay: (callback: (state: DockDisplayState) => void) => () => void;
            getLoginItem: () => Promise<DockLoginItem>;
            getSystemAccent?: () => Promise<string | null>;
            setShortcuts?: (map: ShortcutMap) => Promise<Partial<Record<ShortcutAction, ShortcutStatus>>>;
            suspendShortcuts?: (suspend: boolean) => Promise<Partial<Record<ShortcutAction, ShortcutStatus>>>;
            onShortcut?: (callback: (action: string) => void) => () => void;
            /** Opciones de la bandeja del sistema que tiene que hacer la UI (solo Tauri) */
            onTrayAction?: (callback: (action: "settings") => void) => () => void;
            /** Mezclador: respuesta a mediaCommand("sessions-get") y a los cambios (solo Tauri) */
            onAudioSessions?: (callback: (sessions: AudioSession[]) => void) => () => void;
            onSystemAccent?: (callback: (color: string | null) => void) => () => void;
            setLoginItem: (openAtLogin: boolean) => Promise<DockLoginItem>;
            getGames: () => Promise<Game[]>;
            launchGame: (id: string) => Promise<void>; // id con la tienda delante ("steam:730")
            /**
             * La ventana del escritorio (solo Tauri): la barra superior, los widgets y la barra de
             * tareas principal, de lado a lado del monitor principal
             */
            desk?: {
                /** Dónde va cada parte: ahora y cada vez que cambia (null mientras no se sepa) */
                onLayout: (callback: (layout: DeskLayout | null) => void) => () => void;
                /** Las ventanas que se ven en su monitor (para esconder los widgets que pisan): ahora y al cambiar */
                onWindows: (callback: (windows: DeskRect[]) => void) => () => void;
            };
            /** Barra de tareas propia, en su ventana o en la del escritorio (solo Tauri) */
            taskbar?: {
                get: () => Promise<TaskbarState>;
                set: (patch: Partial<TaskbarSettings>) => Promise<TaskbarState>;
                /** Grosor de la barra en píxeles CSS, para reservarlo (0 = nada) */
                reserve: (thickness: number) => void;
                onChange: (callback: (state: TaskbarState) => void) => () => void;
                /** Desde la barra: abre la configuración en la ventana del dock */
                openPanel: (section?: string) => void;
                /** Botones que son atajos de Windows: Inicio, búsqueda, mostrar el escritorio */
                press: (action: TaskbarPress) => void;
                /** La barra de Windows asoma con la bandeja o el calendario del reloj */
                peek: (what: TaskbarPeek) => void;
                battery: () => Promise<BatteryState>;
                /** Vistas previas: miniaturas en vivo en esos huecos (vacío: ninguna). Devuelve las que se pintan */
                thumbnails: (slots: ThumbnailSlot[]) => Promise<string[]>;
                /** Iconos de la bandeja de Windows (vacío si no se pueden leer, p. ej. en Windows 11) */
                trayIcons: () => Promise<TrayIconInfo[]>;
                /** Clic en un icono de la bandeja; false si ya no está */
                trayClick: (key: string, click: TrayClick) => Promise<boolean>;
                /** La papelera (al final de la barra): si tiene algo */
                recycleBinFull: () => Promise<boolean>;
                /** Los iconos de Windows de la papelera, vacía y llena (null: no los dio) */
                recycleBinIcons: () => Promise<{ empty: string | null; full: string | null }>;
                /** Archivos soltados sobre un icono: se abren con esa app */
                openFiles: (target: DropTarget, files: string[]) => Promise<boolean>;
                /** Programas o accesos directos soltados en la barra: se fijan; devuelve cuántos */
                pinFiles: (files: string[]) => Promise<number>;
                /** Archivos arrastrados sobre la barra */
                onFileDrag: (callback: (event: FileDragEvent) => void) => () => void;
                /** El puntero entró en las zonas interactivas de esta barra o salió (aunque no llegue pointerleave) */
                onPointer?: (callback: (inside: boolean) => void) => () => void;
                /** Win+1…9 en la barra principal: posición (desde 0) y si iba con Mayús */
                onNumber: (callback: (index: number, shift: boolean) => void) => () => void;
                /** Desde la barra: nuevo orden de las apps fijadas (lo guarda el dock) */
                reorderPins: (ids: string[]) => void;
                /** En el dock: la barra reordenó las apps fijadas */
                onReorderPins: (callback: (ids: string[]) => void) => () => void;
                /** En el dock: la barra pidió abrir la configuración */
                onOpenPanel: (callback: (section: string | null) => void) => () => void;
            };
            /** Barra superior, arriba del monitor principal en la ventana del escritorio (solo Tauri) */
            topbar?: {
                get: () => Promise<TopBarState>;
                set: (patch: Partial<TopBarNativeSettings>) => Promise<TopBarState>;
                /** Alto de la barra en píxeles CSS, para reservarlo (0 = nada) */
                reserve: (thickness: number) => void;
                onChange: (callback: (state: TopBarState) => void) => () => void;
                /** El teclado, los escritorios y la red: ahora y cada vez que cambian */
                onStatus: (callback: (status: TopBarStatus) => void) => () => void;
                /** Actividades (el buscador del dock), la vista de tareas o ir a un escritorio (desde 0) */
                action: (action: TopBarAction, index?: number) => Promise<boolean>;
                /** Un clic fuera de lo que tiene abierto (la ventana no se activa: la página no se entera) */
                onOutside: (callback: () => void) => () => void;
                /** Desde la barra: lo que tiene que hacer el dock (descartar avisos, el tema oscuro) */
                request: (request: TopBarRequest) => void;
                /** En el dock: lo que pide la barra */
                onRequest: (callback: (request: TopBarRequest) => void) => () => void;
            };
            /** Ajustes rápidos de Windows (src-tauri/src/quick.rs; solo Tauri) */
            quick?: {
                /** Otro idioma del teclado para la ventana activa */
                setKeyboard: (id: string) => Promise<boolean>;
                radios: () => Promise<RadiosState>;
                setRadio: (kind: RadioKind, on: boolean) => Promise<boolean>;
                audio: () => Promise<AudioDevices>;
                /** Otra salida o entrada predeterminada */
                setDefaultDevice: (id: string) => Promise<boolean>;
                setMicrophone: (patch: { level?: number; muted?: boolean }) => Promise<boolean>;
                darkMode: () => Promise<boolean>;
                setDarkMode: (dark: boolean) => Promise<boolean>;
            };
            /** API de solo lectura para una IA local (src-tauri/src/ai_api.rs; solo Tauri) */
            aiApi?: {
                info: () => Promise<AiApiInfo>;
                setEnabled: (enabled: boolean) => Promise<AiApiInfo>;
                regenerate: () => Promise<AiApiInfo>;
                /** Desde el dock: su estado, para /api/state */
                publish: (snapshot: object) => void;
                /** Lo que responde /api/state ahora (con la hora, la batería y los procesos) */
                preview: () => Promise<Record<string, unknown> | null>;
                /** Encendida, apagada o token nuevo (desde cualquier ventana) */
                onChange: (callback: (info: AiApiInfo) => void) => () => void;
                /** En el dock: un aviso que mandó la IA (POST /api/notify) */
                onNotification: (callback: (notification: AiNotification) => void) => () => void;
                /** En el dock: si se enseñó (la respuesta de la petición) */
                notifyResult: (request: number, result: { shown: boolean; reason?: string }) => void;
            };
            /** El script de la IA local (src-tauri/src/ai_script.rs; solo Tauri): el botón de la barra superior */
            aiScript?: {
                /** La primera vez busca Python */
                get: () => Promise<AiScriptState>;
                /** Lo ejecuta con ese modo (si ya corre, nada) */
                run: (mode: AiScriptMode) => Promise<AiScriptState>;
                stop: () => Promise<AiScriptState>;
                set: (patch: { timeoutMinutes?: number; mode?: AiScriptMode; python?: null; redetect?: boolean }) => Promise<AiScriptState>;
                /** El diálogo de archivos: el script (.py) o su python.exe */
                pick: (what: "script" | "python") => Promise<AiScriptState>;
                /** El de ejemplo, con las instrucciones de la IA, en %APPDATA%\My Dock\ia */
                create: () => Promise<AiScriptState>;
                /** Mostrarlo en su carpeta o abrirlo en el Bloc de notas */
                open: (how: "reveal" | "edit") => Promise<boolean>;
                /** Cada cambio (lo que escribe, lo que contestó, la configuración), desde cualquier ventana */
                onChange: (callback: (state: AiScriptState) => void) => () => void;
            };
            /** Los programas que más trabajan ahora (src-tauri/src/processes.rs) */
            processes?: {
                top: (limit?: number, minCpu?: number) => Promise<BusyProgram[]>;
            };
            /** Salvapantallas (src-tauri/src/screensaver.rs; solo Tauri) */
            saver?: {
                get: () => Promise<SaverState>;
                set: (patch: Partial<SaverConfig>) => Promise<SaverState>;
                show: () => Promise<void>;
                hide: () => Promise<void>;
                /** Para su ventana: si es la del monitor principal */
                info: () => Promise<SaverInfo>;
                onState: (callback: (state: { showing: boolean }) => void) => () => void;
            };
            /** El fondo de pantalla, para el tema Vidrio Esmerilado (src-tauri/src/wallpaper.rs; solo Tauri) */
            wallpaper?: {
                /** El de cada monitor; `fresh` lo vuelve a capturar (al elegir el tema) */
                get: (fresh?: boolean) => Promise<WallpaperState | null>;
                /** Con otro tema ya no hace falta */
                release: () => void;
                /** Uno nuevo (para todas las ventanas) */
                onChange: (callback: (state: WallpaperState) => void) => () => void;
                /** Dónde está esta ventana (píxeles físicos y su escala): ahora y cada vez que se mueve */
                onPlacement: (callback: (placement: WindowPlacement) => void) => () => void;
            };
            /** La ventana de Configuración (solo Tauri) y los mensajes entre ella y el dock */
            settings?: {
                /** La abre en esa página (o la trae al frente) */
                open: (section?: string | null) => Promise<void>;
                close: () => Promise<void>;
                /** Desde la ventana de Configuración, ya pintada: se enseña; devuelve la página a la que iba */
                ready: (dark: boolean) => Promise<string | null>;
                onSection: (callback: (section: string) => void) => () => void;
                send: (to: "dock" | "settings", message: unknown) => void;
                onMessage: (callback: (message: unknown) => void) => () => void;
                /** La ventana no tiene marco: sus botones de minimizar y maximizar */
                minimize: () => Promise<void>;
                toggleMaximize: () => Promise<void>;
                /** Si está maximizada: ahora y cada vez que cambia de tamaño */
                onMaximized: (callback: (maximized: boolean) => void) => () => void;
            };
            /** Widgets del escritorio en el monitor principal (solo Tauri): en la ventana del escritorio, en esa esquina o en ninguna */
            desktopWidgets?: {
                set: (enabled: boolean, corner: "right" | "left") => Promise<void>;
            };
            /** Modo juego: detecta cuándo empiezas y terminas de jugar (solo Tauri) */
            gameMode?: {
                get: () => Promise<GameModeState>;
                configure: (config: GameModeConfig) => Promise<GameModeState>;
                onChange: (callback: (state: GameModeState) => void) => () => void;
            };
        };
    }
}

export {};
