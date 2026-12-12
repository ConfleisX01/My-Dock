using System.Runtime.InteropServices;

/// <summary>
/// Módulo del portapapeles: avisa cuando cambia (sin sondear) y pega con Ctrl+V.
/// El contenido lo lee Electron (su módulo clipboard); aquí solo se detecta el cambio y si se
/// puede guardar: los gestores de contraseñas marcan lo que copian para que no quede en ningún
/// historial (las mismas marcas que respeta el historial de Windows, Win+V).
///
/// Salida:   {"type":"changed","skip":false}       (skip: no guardar en el historial)
/// Entrada:  paste                                  -> Ctrl+V en la ventana activa
/// </summary>
internal static class ClipboardMode
{
    private const string Source = "clipboard";

    private const uint WM_CLOSE = 0x0010;
    private const uint WM_DESTROY = 0x0002;
    private const uint WM_CLIPBOARDUPDATE = 0x031D;
    private static readonly IntPtr HWND_MESSAGE = new(-3);

    // El delegado debe seguir vivo mientras exista la ventana (si el GC lo recoge, Windows salta a la nada)
    private static readonly WndProc Proc = WindowProc;
    private static IntPtr _hwnd;

    // Formatos con los que una app pide que lo copiado no se guarde
    private static readonly uint ExcludeFormat = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
    private static readonly uint ViewerIgnoreFormat = RegisterClipboardFormat("Clipboard Viewer Ignore");
    private static readonly uint HistoryFormat = RegisterClipboardFormat("CanIncludeInClipboardHistory");

    public static Task<int> Run(CancellationToken exit)
    {
        var done = new TaskCompletionSource<int>();
        var thread = new Thread(() =>
        {
            try { done.TrySetResult(Loop(exit)); }
            catch (Exception ex)
            {
                Output.Emit(Source, new { type = "status", status = "error", message = ex.Message });
                done.TrySetResult(3);
            }
        })
        { IsBackground = true, Name = "clipboard" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        return done.Task;
    }

    private static int Loop(CancellationToken exit)
    {
        var instance = GetModuleHandle(null);
        var cls = new WNDCLASSEX
        {
            cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(),
            lpfnWndProc = Marshal.GetFunctionPointerForDelegate(Proc),
            hInstance = instance,
            lpszClassName = "MyDockClipboardListener",
        };
        if (RegisterClassEx(ref cls) == 0) throw new InvalidOperationException("No se pudo registrar la ventana del portapapeles");

        // Ventana solo de mensajes: invisible, no aparece en ningún sitio
        _hwnd = CreateWindowEx(0, cls.lpszClassName, "", 0, 0, 0, 0, 0, HWND_MESSAGE, IntPtr.Zero, instance, IntPtr.Zero);
        if (_hwnd == IntPtr.Zero || !AddClipboardFormatListener(_hwnd))
            throw new InvalidOperationException("No se pudo vigilar el portapapeles");

        Output.Emit(Source, new { type = "status", status = "ready", message = "Vigilando el portapapeles" });
        using var stop = exit.Register(() => PostMessage(_hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero));

        while (GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0)
        {
            TranslateMessage(ref msg);
            DispatchMessage(ref msg);
        }
        return 0;
    }

    private static IntPtr WindowProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        switch (msg)
        {
            case WM_CLIPBOARDUPDATE:
                Output.Emit(Source, new { type = "changed", skip = Excluded() });
                return IntPtr.Zero;
            case WM_CLOSE:
                RemoveClipboardFormatListener(hwnd);
                DestroyWindow(hwnd);
                return IntPtr.Zero;
            case WM_DESTROY:
                PostQuitMessage(0);
                return IntPtr.Zero;
        }
        return DefWindowProc(hwnd, msg, wParam, lParam);
    }

    // ¿Pidió la app que no se guarde? (contraseñas, datos sensibles)
    private static bool Excluded()
    {
        if (IsClipboardFormatAvailable(ExcludeFormat) || IsClipboardFormatAvailable(ViewerIgnoreFormat)) return true;
        if (!IsClipboardFormatAvailable(HistoryFormat)) return false;

        // CanIncludeInClipboardHistory: un DWORD; 0 = no incluir. Si no se puede leer, mejor no guardar
        if (!OpenClipboard(_hwnd)) return true;
        try
        {
            var data = GetClipboardData(HistoryFormat);
            if (data == IntPtr.Zero) return true;
            var ptr = GlobalLock(data);
            if (ptr == IntPtr.Zero) return true;
            try { return Marshal.ReadInt32(ptr) == 0; }
            finally { GlobalUnlock(data); }
        }
        finally
        {
            CloseClipboard();
        }
    }

    public static void HandleCommand(string command)
    {
        if (command == "paste") Paste();
    }

    // Ctrl+V en la ventana activa (el dock no le quita el foco al hacer clic en él)
    private static void Paste()
    {
        const byte VK_CONTROL = 0x11, VK_V = 0x56;
        const uint KEYUP = 0x0002;
        keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
        keybd_event(VK_V, 0, 0, UIntPtr.Zero);
        keybd_event(VK_V, 0, KEYUP, UIntPtr.Zero);
        keybd_event(VK_CONTROL, 0, KEYUP, UIntPtr.Zero);
    }

    // ---- Win32 ----

    private delegate IntPtr WndProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WNDCLASSEX
    {
        public uint cbSize;
        public uint style;
        public IntPtr lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public string? lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int x;
        public int y;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string? name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern ushort RegisterClassEx(ref WNDCLASSEX cls);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateWindowEx(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] private static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr DefWindowProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] private static extern bool TranslateMessage(ref MSG msg);
    [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref MSG msg);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern void PostQuitMessage(int code);
    [DllImport("user32.dll")] private static extern bool AddClipboardFormatListener(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool RemoveClipboardFormatListener(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] private static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] private static extern bool CloseClipboard();
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr mem);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr mem);
    [DllImport("user32.dll")] private static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
}
