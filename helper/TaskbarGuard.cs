using System.Runtime.InteropServices;

/// <summary>
/// Red de seguridad de la barra de tareas propia del dock (src-tauri/src/taskbar.rs).
///
/// Cuando el dock oculta la barra de tareas de Windows lo avisa aquí cada pocos segundos:
///   taskbar guard <0|1>   (1 = la barra ya estaba en ocultación automática antes del dock)
///   taskbar release       (el dock la ha devuelto él mismo)
/// Si el dock muere sin devolverla (lo cierran desde el Administrador de tareas, se cuelga...),
/// stdin se cierra y el helper la vuelve a mostrar al salir, con la ocultación automática como
/// estaba. Así el usuario nunca se queda sin barra de tareas.
/// </summary>
internal static class TaskbarGuard
{
    private static readonly object Lock = new();
    // null = nada que devolver
    private static bool? _autohideBefore;

    public static void HandleCommand(string command)
    {
        lock (Lock)
        {
            if (command == "guard 0") _autohideBefore = false;
            else if (command == "guard 1") _autohideBefore = true;
            else if (command == "release") _autohideBefore = null;
        }
    }

    public static void Restore()
    {
        bool before;
        lock (Lock)
        {
            if (_autohideBefore is not bool value) return;
            before = value;
            _autohideBefore = null;
        }

        try
        {
            var primary = FindWindow("Shell_TrayWnd", null);
            if (primary != IntPtr.Zero) ShowWindow(primary, SW_SHOWNA);
            var secondary = IntPtr.Zero;
            while ((secondary = FindWindowEx(IntPtr.Zero, secondary, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero)
                ShowWindow(secondary, SW_SHOWNA);

            if (!before && primary != IntPtr.Zero)
            {
                var data = new APPBARDATA { cbSize = Marshal.SizeOf<APPBARDATA>(), hWnd = primary };
                var state = (int)SHAppBarMessage(ABM_GETSTATE, ref data);
                data.lParam = (IntPtr)(state & ~ABS_AUTOHIDE);
                SHAppBarMessage(ABM_SETSTATE, ref data);
            }
            Console.Error.WriteLine("[taskbar] el dock se cerró: barra de tareas de Windows restaurada");
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[taskbar] no se pudo restaurar la barra de tareas: {ex.Message}");
        }
    }

    private const int SW_SHOWNA = 8;
    private const uint ABM_GETSTATE = 0x4;
    private const uint ABM_SETSTATE = 0xA;
    private const int ABS_AUTOHIDE = 0x1;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct APPBARDATA
    {
        public int cbSize;
        public IntPtr hWnd;
        public uint uCallbackMessage;
        public uint uEdge;
        public RECT rc;
        public IntPtr lParam;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string cls, string? name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string? name);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("shell32.dll")] private static extern UIntPtr SHAppBarMessage(uint message, ref APPBARDATA data);
}
