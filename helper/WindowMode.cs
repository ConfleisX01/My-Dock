using System.Runtime.InteropServices;
using System.Text;

/// <summary>
/// Módulo de ventana activa. Vigila la ventana activa (en primer plano) de Windows con
/// SetWinEventHook, sin sondeo, para que Electron decida si el dock va encima o detrás.
///
/// Salida (una línea JSON por cambio). Coordenadas en píxeles físicos:
///   {"type":"status","status":"ready|error","message":"..."}
///   {"type":"foreground","window":null}
///   {"type":"foreground","window":{hwnd,pid,className,minimized,cloaked,fullscreen,rect:{x,y,width,height}}}
///
/// Entrada (una línea por comando):
///   below &lt;dockHwnd&gt; &lt;otherHwnd&gt;   -> coloca el dock justo detrás de otra ventana (sin activarlo)
/// </summary>
internal static class WindowMode
{
    private const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
    private const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
    private const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
    private const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
    private const uint WINEVENT_OUTOFCONTEXT = 0x0000;
    private const uint WINEVENT_SKIPOWNPROCESS = 0x0002;
    private const int OBJID_WINDOW = 0;
    private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    private const int DWMWA_CLOAKED = 14;
    private const uint MONITOR_DEFAULTTONEAREST = 2;
    private const uint SWP_NOSIZE = 0x0001, SWP_NOMOVE = 0x0002, SWP_NOACTIVATE = 0x0010, SWP_NOOWNERZORDER = 0x0200;
    private const uint WM_QUIT = 0x0012;
    private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new(-4);

    // Se guarda en un campo para que el GC no recoja el delegado mientras el hook está vivo
    private static WinEventProc? _proc;
    private const string Source = "window";
    private static string? _lastJson;

    /// Bloquea el hilo que la llama con su bucle de mensajes hasta que se cancela `exit`.
    /// En modo --all corre en un hilo propio: los hooks se entregan al hilo que los registró.
    public static int Run(CancellationToken exit)
    {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

        var hookThread = GetCurrentThreadId();
        // Al cancelar (Electron cerró stdin) se sale del bucle de mensajes
        using var stop = exit.Register(() => PostThreadMessage(hookThread, WM_QUIT, IntPtr.Zero, IntPtr.Zero));
        if (exit.IsCancellationRequested) return 0;

        _proc = OnEvent;
        var flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
        var hooks = new[]
        {
            SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, _proc, 0, 0, flags),
            SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, IntPtr.Zero, _proc, 0, 0, flags),
            SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, _proc, 0, 0, flags),
        };

        if (hooks.Any(h => h == IntPtr.Zero))
        {
            Emit(new { type = "status", status = "error", message = "No se pudo registrar SetWinEventHook" });
            return 3;
        }

        Emit(new { type = "status", status = "ready", message = "Vigilando la ventana activa" });
        Report(force: true);

        // Los hooks fuera de contexto se entregan a través de la cola de mensajes de este hilo
        while (GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0)
        {
            TranslateMessage(ref msg);
            DispatchMessage(ref msg);
        }

        foreach (var h in hooks) UnhookWinEvent(h);
        return 0;
    }

    private static void OnEvent(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
    {
        if (idObject != OBJID_WINDOW) return;

        // LOCATIONCHANGE llega de cualquier ventana (y de cursores, carets...): solo nos importa la activa
        if (ev == EVENT_OBJECT_LOCATIONCHANGE && hwnd != GetForegroundWindow()) return;

        Report();
    }

    private static void Report(bool force = false)
    {
        var json = Output.Serialize(Source, new { type = "foreground", window = Describe(GetForegroundWindow()) });
        if (!force && json == _lastJson) return; // arrastrar una ventana genera muchos eventos repetidos
        _lastJson = json;
        Output.WriteLine(json);
    }

    private static object? Describe(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero || !IsWindowVisible(hwnd)) return null;

        GetWindowThreadProcessId(hwnd, out var pid);

        var cls = new StringBuilder(256);
        GetClassName(hwnd, cls, cls.Capacity);

        // Límites visibles (sin los bordes invisibles de redimensión de Windows 10)
        if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out RECT rect, Marshal.SizeOf<RECT>()) != 0)
            GetWindowRect(hwnd, out rect);
        GetWindowRect(hwnd, out var outer);

        DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out int cloaked, sizeof(int));

        // Pantalla completa: la ventana cubre todo el monitor (no solo el área de trabajo, como al
        // maximizar). Una ventana maximizada con barra de título no cuenta: con la barra de tareas
        // en ocultación automática (o la del dock en su lugar) también cubre todo el monitor
        var fullscreen = false;
        var info = new MONITORINFO { cbSize = Marshal.SizeOf<MONITORINFO>() };
        var maximizedWindow = IsZoomed(hwnd) && (GetWindowLongPtr(hwnd, GWL_STYLE).ToInt64() & WS_CAPTION) == WS_CAPTION;
        if (!maximizedWindow && GetMonitorInfo(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), ref info))
        {
            var m = info.rcMonitor;
            fullscreen = outer.Left <= m.Left && outer.Top <= m.Top && outer.Right >= m.Right && outer.Bottom >= m.Bottom;
        }

        return new
        {
            hwnd = hwnd.ToInt64().ToString(),
            pid,
            className = cls.ToString(),
            minimized = IsIconic(hwnd),
            cloaked = cloaked != 0,
            fullscreen,
            rect = new { x = rect.Left, y = rect.Top, width = rect.Right - rect.Left, height = rect.Bottom - rect.Top },
        };
    }

    public static void HandleCommand(string line)
    {
        var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 3 && parts[0] == "below"
            && long.TryParse(parts[1], out var dock) && long.TryParse(parts[2], out var other))
        {
            // Insertar detrás de una ventana normal también le quita al dock el "siempre encima"
            SetWindowPos(new IntPtr(dock), new IntPtr(other), 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        }
    }

    private static void Emit(object payload) => Output.Emit(Source, payload);

    // ---- Win32 ----

    private delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x, y; }

    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr hmod, WinEventProc proc, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    private const int GWL_STYLE = -16;
    private const long WS_CAPTION = 0x00C00000;
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] private static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] private static extern bool TranslateMessage(ref MSG msg);
    [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref MSG msg);
    [DllImport("user32.dll")] private static extern bool PostThreadMessage(uint thread, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
}
