using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

/// <summary>
/// Qué apps fijadas en la barra del dock tienen ventanas abiertas (y cuál está activa), con el
/// mismo criterio que la barra de tareas de Windows: el AppUserModelID de cada ventana (el que le
/// da el shell, que incluye el que se pone su proceso) o, si no lo tiene, el ejecutable de su
/// proceso.
///
/// La UI envía los "targets" de las apps fijadas (ids de shell:AppsFolder o rutas a .exe/.lnk).
/// Cada uno se resuelve una vez a sus AppUserModelIDs y ejecutables posibles; luego se recorren
/// las ventanas cada segundo (la información de cada ventana se guarda: solo se consulta la nueva)
/// y solo se avisa si algo cambió:
///   {"type":"running","apps":{"<target>":{"windows":2,"active":true}}}
///
/// Con la barra de tareas propia del dock ("windows on") también se informa de todas las
/// ventanas que saldrían en la barra de tareas de Windows, en el orden en que se abrieron:
///   {"type":"windows","windows":[{hwnd,title,appId,exe,name,pinned,active,minimized}]}
/// `pinned` es el target de la app fijada a la que pertenece (o null). Y se puede actuar sobre
/// una ventana concreta (ver WindowAction).
///
/// Se ejecuta en el hilo STA de AppsMode (las API del shell lo exigen).
/// </summary>
internal static class RunningApps
{
    private const string Source = "apps";
    private const int PollMs = 1000;

    // Ventanas del propio shell que no son apps (si no, el Explorador estaría siempre "abierto")
    private static readonly HashSet<string> ShellClasses = new(StringComparer.Ordinal)
    {
        "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
    };

    private sealed record Matcher(string Target, HashSet<string> AppIds, HashSet<string> Exes);
    private sealed record WindowInfo(uint Pid, string? AppId, string? Exe);

    private static List<Matcher> _matchers = [];
    private static readonly Dictionary<IntPtr, WindowInfo> WindowCache = [];
    private static string? _lastKey;
    private static long _lastPoll;

    // Lista de ventanas para la barra de tareas propia
    private static bool _listWindows;
    private static string? _lastWindowsKey;
    // Orden de llegada de cada ventana: la barra no las reordena al cambiar de ventana activa
    private static readonly Dictionary<IntPtr, long> Arrival = [];
    private static long _arrivals;
    // Nombre de cada ejecutable (descripción del archivo)
    private static readonly Dictionary<string, string> Names = new(StringComparer.OrdinalIgnoreCase);
    private const int MaxWindows = 80;
    private const int MaxTitle = 260;

    public static bool Watching => _matchers.Count > 0 || _listWindows;

    /// windows on|off: informar de todas las ventanas (solo con la barra de tareas propia)
    public static void ListWindows(bool on)
    {
        _listWindows = on;
        _lastWindowsKey = null;
        if (on) Poll(force: true);
    }

    /// Tras actuar sobre una ventana: la próxima vuelta revisa ya, sin esperar al segundo
    public static void PollSoon() => _lastPoll = 0;

    /// watch ["target", ...]: sustituye la lista de apps a vigilar
    public static void Watch(string json)
    {
        var targets = JsonSerializer.Deserialize<string[]>(json) ?? [];
        _matchers = targets
            .Where(t => !string.IsNullOrWhiteSpace(t))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(64)
            .Select(Resolve)
            .ToList();
        _lastKey = null; // reenvía el estado con la lista nueva
        Poll(force: true);
    }

    /// Llamada en cada vuelta del hilo de AppsMode; solo trabaja cada PollMs
    public static void Poll(bool force = false)
    {
        if (!Watching) return;
        var now = Environment.TickCount64;
        if (!force && now - _lastPoll < PollMs) return;
        _lastPoll = now;

        var windows = new List<IntPtr>();
        EnumWindows((hwnd, _) =>
        {
            if (IsTaskbarWindow(hwnd)) windows.Add(hwnd);
            return true;
        }, IntPtr.Zero);

        var foreground = GetForegroundWindow();
        var state = new SortedDictionary<string, (int Windows, bool Active)>(StringComparer.Ordinal);
        var alive = new HashSet<IntPtr>();
        var pinnedOf = new Dictionary<IntPtr, string>();

        foreach (var hwnd in windows)
        {
            alive.Add(hwnd);
            if (!Arrival.ContainsKey(hwnd)) Arrival[hwnd] = _arrivals++;
            var info = Describe(hwnd);
            foreach (var m in _matchers)
            {
                var match = (info.AppId is not null && m.AppIds.Contains(info.AppId))
                    || (info.Exe is not null && m.Exes.Contains(info.Exe));
                if (!match) continue;
                var (count, active) = state.GetValueOrDefault(m.Target);
                state[m.Target] = (count + 1, active || hwnd == foreground);
                pinnedOf[hwnd] = m.Target;
                break; // una ventana cuenta para una sola app
            }
        }

        // Ventanas que ya no existen: fuera de la caché
        foreach (var gone in WindowCache.Keys.Where(h => !alive.Contains(h)).ToList()) WindowCache.Remove(gone);
        foreach (var gone in Arrival.Keys.Where(h => !alive.Contains(h)).ToList()) Arrival.Remove(gone);

        if (_listWindows) EmitWindows(windows, foreground, pinnedOf);

        var key = string.Join("|", state.Select(kv => $"{kv.Key}:{kv.Value.Windows}:{kv.Value.Active}"));
        if (key == _lastKey) return;
        _lastKey = key;

        Output.Emit(Source, new
        {
            type = "running",
            apps = state.ToDictionary(kv => kv.Key, kv => new { windows = kv.Value.Windows, active = kv.Value.Active }),
        });
    }

    private static void EmitWindows(List<IntPtr> windows, IntPtr foreground, Dictionary<IntPtr, string> pinnedOf)
    {
        var list = windows
            .OrderBy(h => Arrival.GetValueOrDefault(h))
            .Take(MaxWindows)
            .Select(hwnd =>
            {
                var info = Describe(hwnd);
                var title = WindowTitle(hwnd);
                var minimized = IsIconic(hwnd);
                return new
                {
                    hwnd = hwnd.ToInt64().ToString(),
                    title,
                    appId = info.AppId,
                    exe = info.Exe,
                    name = AppName(info, title),
                    pinned = pinnedOf.GetValueOrDefault(hwnd),
                    // Tras minimizar, Windows puede seguir dándola como activa: minimizada nunca lo está
                    active = hwnd == foreground && !minimized,
                    minimized,
                };
            })
            .ToList();

        var key = string.Join("\n", list.Select(w => $"{w.hwnd}|{w.title}|{w.pinned}|{w.active}|{w.minimized}"));
        if (key == _lastWindowsKey) return;
        _lastWindowsKey = key;
        Output.Emit(Source, new { type = "windows", windows = list });
    }

    private static string WindowTitle(IntPtr hwnd)
    {
        var text = new StringBuilder(MaxTitle + 1);
        GetWindowText(hwnd, text, text.Capacity);
        return text.ToString();
    }

    /// Nombre de la app de una ventana: la descripción de su ejecutable (como el Administrador de
    /// tareas). Las apps de la Store van dentro de ApplicationFrameHost: su título es su nombre
    private static string AppName(WindowInfo info, string title)
    {
        if (info.Exe is null) return title;
        if (Path.GetFileName(info.Exe).Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)) return title;
        if (Names.TryGetValue(info.Exe, out var cached)) return cached;

        string name;
        try
        {
            var version = FileVersionInfo.GetVersionInfo(info.Exe);
            name = new[] { version.FileDescription, version.ProductName }
                .Select(n => n?.Trim())
                .FirstOrDefault(n => !string.IsNullOrEmpty(n)) ?? Path.GetFileNameWithoutExtension(info.Exe);
        }
        catch
        {
            name = Path.GetFileNameWithoutExtension(info.Exe);
        }
        Names[info.Exe] = name;
        return name;
    }

    // ---- Una ventana concreta (barra de tareas propia) ----

    /// <summary>
    /// activate: como un clic en la barra de tareas de Windows (al frente, o minimizarla si ya lo
    /// estaba) · minimize · close (le pide cerrarse, como la X: puede preguntar si guardar).
    /// Solo ventanas que saldrían en la barra de tareas: nunca una cualquiera del sistema.
    /// </summary>
    public static string WindowAction(string action, IntPtr hwnd)
    {
        if (!IsWindow(hwnd) || !IsTaskbarWindow(hwnd)) return "gone";
        PollSoon();
        switch (action)
        {
            case "activate":
                if (GetForegroundWindow() == hwnd && !IsIconic(hwnd))
                {
                    ShowWindow(hwnd, SW_MINIMIZE);
                    return "minimized";
                }
                return BringToFront(hwnd) ? "focused" : "failed";
            case "minimize":
                ShowWindow(hwnd, SW_MINIMIZE);
                return "minimized";
            case "close":
                PostMessage(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                return "closed";
            default:
                return "unknown";
        }
    }

    // ---- Llevar al frente (clic en la barra de apps) ----

    /// <summary>
    /// Como la barra de tareas de Windows: si la app no tiene ventanas, "not-running" (el dock la
    /// lanza); si no está delante, trae al frente su ventana más reciente ("focused"); si ya lo está,
    /// pasa a la siguiente de sus ventanas ("cycled") o, si solo tiene una, la minimiza ("minimized").
    /// </summary>
    public static string Focus(string target)
    {
        var matcher = _matchers.FirstOrDefault(m => m.Target.Equals(target, StringComparison.OrdinalIgnoreCase)) ?? Resolve(target);

        // EnumWindows recorre de arriba abajo (orden Z): la primera es la usada más recientemente
        var windows = new List<IntPtr>();
        EnumWindows((hwnd, _) =>
        {
            if (!IsTaskbarWindow(hwnd)) return true;
            var info = Describe(hwnd);
            if ((info.AppId is not null && matcher.AppIds.Contains(info.AppId)) || (info.Exe is not null && matcher.Exes.Contains(info.Exe)))
                windows.Add(hwnd);
            return true;
        }, IntPtr.Zero);

        if (windows.Count == 0) return "not-running";

        // Tras minimizar, Windows puede seguir dando esa ventana como la activa: minimizada nunca está "delante"
        var foreground = GetForegroundWindow();
        var inFront = windows.Contains(foreground) && !IsIconic(foreground);
        if (!inFront) return BringToFront(windows.Contains(foreground) ? foreground : windows[0]) ? "focused" : "failed";

        if (windows.Count == 1)
        {
            ShowWindow(windows[0], SW_MINIMIZE);
            return "minimized";
        }
        // Varias ventanas y una ya está delante: la del fondo pasa al frente (clics seguidos las recorren todas)
        return BringToFront(windows[^1]) ? "cycled" : "failed";
    }

    // Windows no deja que un proceso en segundo plano (el helper) le quite el foco a otro: se enlaza
    // un momento la entrada del helper con la de la ventana activa y, si aun así no basta, se usa
    // SwitchToThisWindow (lo mismo que Alt+Tab)
    private static bool BringToFront(IntPtr hwnd)
    {
        if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);

        var foreground = GetForegroundWindow();
        var foregroundThread = GetWindowThreadProcessId(foreground, out _);
        var ownThread = GetCurrentThreadId();
        var attached = foregroundThread != 0 && foregroundThread != ownThread && AttachThreadInput(ownThread, foregroundThread, true);
        try
        {
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
        }
        finally
        {
            if (attached) AttachThreadInput(ownThread, foregroundThread, false);
        }

        if (GetForegroundWindow() != hwnd) SwitchToThisWindow(hwnd, true);
        return GetForegroundWindow() == hwnd;
    }

    // ---- Apps fijadas: a qué AppUserModelIDs y ejecutables corresponde cada una ----

    private static Matcher Resolve(string target)
    {
        var appIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { target };
        var exes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void AddExe(string? file)
        {
            if (string.IsNullOrWhiteSpace(file)) return;
            var expanded = ExpandKnownFolder(Environment.ExpandEnvironmentVariables(file.Trim('"')));
            if (expanded.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                try { exes.Add(Path.GetFullPath(expanded)); } catch { /* ruta inválida */ }
            }
        }

        try
        {
            // Rutas: el propio .exe o, si es un acceso directo, a dónde apunta y su AppUserModelID
            // Ids de AppsFolder: un AppUserModelID ("Chrome", "Microsoft.WindowsCalculator_...!App")
            // o una ruta con carpeta conocida ("{6D809377-...}\Mozilla Firefox\firefox.exe")
            var parsing = Path.IsPathRooted(target) ? target : $"shell:AppsFolder\\{target}";
            AddExe(target); // un .exe, o un id de AppsFolder que ya es una ruta

            // Las carpetas del Explorador no llevan AppUserModelID propio ni su elemento de AppsFolder
            // apunta a un ejecutable: se reconocen por explorer.exe (el escritorio y la barra de
            // tareas, del mismo proceso, ya se excluyen por su clase de ventana)
            if (target.Equals("Microsoft.Windows.Explorer", StringComparison.OrdinalIgnoreCase))
                AddExe(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"));

            if (ReadProperties(parsing, out var linkTarget, out var appId))
            {
                AddExe(linkTarget);
                if (!string.IsNullOrWhiteSpace(appId)) appIds.Add(appId);
            }
        }
        catch
        {
            // Sin resolver: al menos se compara por el target tal cual
        }

        return new Matcher(target, appIds, exes);
    }

    // "{GUID}\resto" -> ruta de esa carpeta conocida + resto
    private static string ExpandKnownFolder(string path)
    {
        if (path.Length < 39 || path[0] != '{' || path[37] != '}') return path;
        if (!Guid.TryParse(path[..38], out var folder)) return path;
        if (SHGetKnownFolderPath(folder, 0, IntPtr.Zero, out var root) != 0) return path;
        try
        {
            return Path.Combine(Marshal.PtrToStringUni(root) ?? "", path[38..].TrimStart('\\'));
        }
        finally
        {
            Marshal.FreeCoTaskMem(root);
        }
    }

    private static bool ReadProperties(string parsingName, out string? linkTarget, out string? appId)
    {
        linkTarget = null;
        appId = null;
        var iid = typeof(IPropertyStore).GUID;
        if (SHGetPropertyStoreFromParsingName(parsingName, IntPtr.Zero, 0 /* GPS_DEFAULT */, ref iid, out var store) != 0) return false;
        try
        {
            linkTarget = ReadString(store, PKEY_Link_TargetParsingPath);
            appId = ReadString(store, PKEY_AppUserModel_ID);
            return true;
        }
        finally
        {
            Marshal.ReleaseComObject(store);
        }
    }

    // ---- Ventanas ----

    private static bool IsTaskbarWindow(IntPtr hwnd)
    {
        if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return false;
        if ((GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64() & WS_EX_TOOLWINDOW) != 0) return false;
        if (GetWindowTextLength(hwnd) == 0) return false;
        // Ocultas por el sistema (otro escritorio virtual, apps de la Store suspendidas)
        if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out int cloaked, sizeof(int)) == 0 && cloaked != 0) return false;

        var cls = new StringBuilder(64);
        GetClassName(hwnd, cls, cls.Capacity);
        return !ShellClasses.Contains(cls.ToString());
    }

    private static WindowInfo Describe(IntPtr hwnd)
    {
        GetWindowThreadProcessId(hwnd, out var pid);
        // Un hwnd puede reutilizarse para otra ventana: se comprueba el proceso
        if (WindowCache.TryGetValue(hwnd, out var cached) && cached.Pid == pid) return cached;

        // El del shell (como la barra de Windows); sin él, el de la ventana o el del proceso (lo
        // tienen las apps empaquetadas de la Store)
        var info = new WindowInfo(pid, ShellAppId(hwnd) ?? WindowAppId(hwnd) ?? ProcessAppId(pid), ProcessPath(pid));
        WindowCache[hwnd] = info;
        return info;
    }

    /// <summary>
    /// AppUserModelID explícito de la ventana según el shell: el que la barra de tareas de Windows
    /// usa para agrupar. Además del de la propia ventana, incluye el que se pone su proceso
    /// (SetCurrentProcessExplicitAppUserModelID, lo que hacen las apps de Electron como Discord,
    /// VS Code o NZXT CAM): sin él, la ventana de Discord (Discord.exe) no casaba con su acceso
    /// directo (Update.exe) y salía duplicada junto a la app fijada. null si no tiene uno explícito
    /// (el shell la agrupa por su ejecutable, como ya se hace aquí) o si el shell no responde.
    /// </summary>
    private static string? ShellAppId(IntPtr hwnd)
    {
        if (_resolverFailed) return null;
        IntPtr id = IntPtr.Zero;
        try
        {
            _resolver ??= (IApplicationResolver)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_AppResolver, throwOnError: true)!)!;
            if (_resolver.GetAppIDForWindow(hwnd, out id, out _, out var isExplicit, out _) != 0 || isExplicit == 0) return null;
            var text = id == IntPtr.Zero ? null : Marshal.PtrToStringUni(id);
            return string.IsNullOrWhiteSpace(text) ? null : text;
        }
        catch
        {
            // Sin el resolvedor del shell se sigue con la propiedad de la ventana y la del proceso
            _resolverFailed = true;
            return null;
        }
        finally
        {
            if (id != IntPtr.Zero) Marshal.FreeCoTaskMem(id);
        }
    }

    // AppUserModelID explícito de la ventana (el que usa la barra de tareas para agrupar)
    private static string? WindowAppId(IntPtr hwnd)
    {
        var iid = typeof(IPropertyStore).GUID;
        if (SHGetPropertyStoreForWindow(hwnd, ref iid, out var store) != 0) return null;
        try
        {
            return ReadString(store, PKEY_AppUserModel_ID);
        }
        catch
        {
            return null;
        }
        finally
        {
            Marshal.ReleaseComObject(store);
        }
    }

    private static string? ProcessAppId(uint pid)
    {
        var process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (process == IntPtr.Zero) return null;
        try
        {
            var length = 0;
            // Proceso sin paquete: APPMODEL_ERROR_NO_APPLICATION, sin AppUserModelID
            if (GetApplicationUserModelId(process, ref length, null) != ERROR_INSUFFICIENT_BUFFER) return null;
            var buffer = new StringBuilder(length);
            return GetApplicationUserModelId(process, ref length, buffer) == 0 ? buffer.ToString() : null;
        }
        finally
        {
            CloseHandle(process);
        }
    }

    private static string? ProcessPath(uint pid)
    {
        var process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (process == IntPtr.Zero) return null;
        try
        {
            var buffer = new StringBuilder(1024);
            var size = buffer.Capacity;
            return QueryFullProcessImageName(process, 0, buffer, ref size) ? Path.GetFullPath(buffer.ToString()) : null;
        }
        catch
        {
            return null;
        }
        finally
        {
            CloseHandle(process);
        }
    }

    // ---- Propiedades del shell ----

    private static readonly PROPERTYKEY PKEY_AppUserModel_ID = new(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);
    private static readonly PROPERTYKEY PKEY_Link_TargetParsingPath = new(new Guid("B9B4B3FC-2B51-4A42-B5D8-324146AFCF25"), 2);

    private static string? ReadString(IPropertyStore store, PROPERTYKEY key)
    {
        var value = new PROPVARIANT();
        try
        {
            if (store.GetValue(ref key, ref value) != 0) return null;
            return value.vt == VT_LPWSTR && value.pointer != IntPtr.Zero ? Marshal.PtrToStringUni(value.pointer) : null;
        }
        finally
        {
            PropVariantClear(ref value);
        }
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private readonly struct PROPERTYKEY(Guid fmtid, uint pid)
    {
        public readonly Guid fmtid = fmtid;
        public readonly uint pid = pid;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointer;
    }

    private const ushort VT_LPWSTR = 31;

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PROPERTYKEY key);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
        // SetValue, Commit: no se usan
    }

    // IApplicationResolver: el componente del shell que decide el AppUserModelID de cada ventana.
    // No está documentado, pero es estable desde Windows 8 (lo usan Windhawk y 7+ Taskbar
    // Tweaker). Solo se declaran los métodos hasta el que se usa: el orden fija la tabla virtual
    [ComImport, Guid("DE25675A-72DE-44B4-9373-05170450C140"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IApplicationResolver
    {
        [PreserveSig] int GetAppIDForShortcut(IntPtr item, out IntPtr appId);
        [PreserveSig] int GetAppIDForShortcutObject(IntPtr link, IntPtr item, out IntPtr appId);
        [PreserveSig] int GetAppIDForWindow(IntPtr hwnd, out IntPtr appId, out int pinningPrevented, out int explicitAppId, out int embeddedShortcutValid);
    }

    private static readonly Guid CLSID_AppResolver = new("660B90C8-73A9-4B58-8CAE-355B7F55341B");
    // Se crea una vez, en el hilo STA de AppsMode (donde corre todo esto)
    private static IApplicationResolver? _resolver;
    private static bool _resolverFailed;

    // ---- Win32 ----

    private const int GW_OWNER = 4;
    private const uint WM_CLOSE = 0x0010;
    private const int SW_MINIMIZE = 6;
    private const int SW_RESTORE = 9;
    private const int GWL_EXSTYLE = -20;
    private const long WS_EX_TOOLWINDOW = 0x80;
    private const int DWMWA_CLOAKED = 14;
    private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc proc, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint attach, uint to, bool doAttach);
    [DllImport("user32.dll")] private static extern void SwitchToThisWindow(IntPtr hwnd, bool altTab);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder name, ref int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern int GetApplicationUserModelId(IntPtr process, ref int length, StringBuilder? id);
    private const int ERROR_INSUFFICIENT_BUFFER = 122;
    [DllImport("shell32.dll")] private static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern int SHGetPropertyStoreFromParsingName(string path, IntPtr bindCtx, int flags, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
    [DllImport("shell32.dll")] private static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid folder, uint flags, IntPtr token, out IntPtr path);
    [DllImport("ole32.dll")] private static extern int PropVariantClear(ref PROPVARIANT value);
}
