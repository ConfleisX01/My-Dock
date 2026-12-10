using System.Collections.Concurrent;
using System.IO.Compression;
using System.Runtime.InteropServices;
using Windows.ApplicationModel;
using Windows.Storage.Streams;

/// <summary>
/// Módulo de aplicaciones: la lista de apps instaladas (la misma carpeta virtual que usa el menú
/// Inicio, shell:AppsFolder, con apps de escritorio y de la Microsoft Store) y sus iconos.
///
/// Entrada (una orden por línea):
///   list &lt;req&gt;                      -> todas las apps con un icono pequeño
///   icon &lt;req&gt; &lt;tamaño&gt; &lt;nombre&gt;   -> icono de un elemento del shell (shell:AppsFolder\id o ruta de archivo)
///   watch ["target", ...]              -> vigila qué apps fijadas están abiertas (ver RunningApps)
///   windows on|off                     -> además, todas las ventanas de la barra de tareas
///   window <req> <acción> <hwnd>       -> activate | minimize | close sobre una de ellas
///   focus &lt;req&gt; &lt;target&gt;           -> trae al frente la app (o minimiza / pasa a su siguiente ventana)
/// Salida:
///   {"type":"list","req":"..","apps":[{"id":"..","name":"..","icon":"data:image/png;base64,.."}]}
///   {"type":"icon","req":"..","icon":"data:image/png;base64,.."|null}
///   {"type":"error","req":"..","message":".."}
///
/// Las API del shell esperan un hilo STA: todo se atiende en uno propio, en orden.
/// </summary>
internal static class AppsMode
{
    private const string Source = "apps";
    private const int ListIconSize = 48;

    private static readonly BlockingCollection<string> Queue = new();

    // Elementos que aparecen en el menú Inicio pero no son apps que interese fijar
    private static readonly string[] SkipNames = ["uninstall", "desinstalar", "readme", "léame", "release notes", "help", "ayuda"];
    private static readonly string[] SkipExtensions = [".chm", ".txt", ".pdf", ".html", ".htm", ".url", ".rtf", ".ini"];

    public static Task Run(CancellationToken exit)
    {
        var done = new TaskCompletionSource();
        var thread = new Thread(() =>
        {
            Output.Emit(Source, new { type = "status", status = "ready", message = "Aplicaciones disponibles" });
            try
            {
                while (!exit.IsCancellationRequested)
                {
                    // Vigilando apps abiertas: se despierta a menudo para recorrer las ventanas;
                    // si no, espera a la siguiente orden sin gastar nada
                    var wait = RunningApps.Watching ? 250 : Timeout.Infinite;
                    if (Queue.TryTake(out var line, wait, exit)) Handle(line);
                    try { RunningApps.Poll(); }
                    catch (Exception ex) { Console.Error.WriteLine($"Apps abiertas: {ex.Message}"); }
                }
            }
            catch (OperationCanceledException) { }
            done.TrySetResult();
        })
        { IsBackground = true, Name = "apps-sta" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        return done.Task;
    }

    public static void HandleCommand(string line) => Queue.Add(line);

    private static void Handle(string line)
    {
        // El JSON puede llevar espacios: no pasa por el Split de las demás órdenes
        if (line.StartsWith("watch ", StringComparison.Ordinal))
        {
            try { RunningApps.Watch(line[6..]); }
            catch (Exception ex) { Output.Emit(Source, new { type = "error", req = "", message = ex.Message }); }
            return;
        }

        // focus <req> <target>: el target puede llevar espacios (rutas), así que va al final entero
        if (line.StartsWith("focus ", StringComparison.Ordinal))
        {
            var focus = line.Split(' ', 3);
            if (focus.Length < 3) return;
            try { Output.Emit(Source, new { type = "focus", req = focus[1], result = RunningApps.Focus(focus[2]) }); }
            catch (Exception ex) { Output.Emit(Source, new { type = "error", req = focus[1], message = ex.Message }); }
            return;
        }

        var parts = line.Split(' ', 4);
        var req = parts.Length > 1 ? parts[1] : "";
        try
        {
            switch (parts[0])
            {
                case "list":
                    Output.Emit(Source, new { type = "list", req, apps = ListApps() });
                    break;

                // windows on|off: lista de ventanas para la barra de tareas propia
                case "windows" when parts.Length == 2:
                    RunningApps.ListWindows(parts[1] == "on");
                    break;

                // window <req> <activate|minimize|close> <hwnd>
                case "window" when parts.Length == 4 && long.TryParse(parts[3], out var hwnd):
                    Output.Emit(Source, new { type = "window", req, result = RunningApps.WindowAction(parts[2], new IntPtr(hwnd)) });
                    break;

                case "icon" when parts.Length == 4 && int.TryParse(parts[2], out var size):
                    Output.Emit(Source, new { type = "icon", req, icon = IconFor(parts[3], Math.Clamp(size, 16, 256)) });
                    break;
            }
        }
        catch (Exception ex)
        {
            Output.Emit(Source, new { type = "error", req, message = ex.Message });
        }
    }

    // ---- Lista de apps ----

    private static List<object> ListApps()
    {
        var apps = new List<object>();
        Shell.SHGetKnownFolderItem(Shell.FOLDERID_AppsFolder, 0, IntPtr.Zero, typeof(Shell.IShellItem).GUID, out var folder);
        folder.BindToHandler(IntPtr.Zero, Shell.BHID_EnumItems, typeof(Shell.IEnumShellItems).GUID, out var enumPtr);
        var items = (Shell.IEnumShellItems)Marshal.GetObjectForIUnknown(enumPtr);
        Marshal.Release(enumPtr);

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (items.Next(1, out var item, out var fetched) == 0 && fetched == 1)
        {
            try
            {
                item.GetDisplayName(Shell.SIGDN_NORMALDISPLAY, out var name);
                // Para los elementos de AppsFolder es el AppUserModelId (o la ruta de la app de escritorio)
                item.GetDisplayName(Shell.SIGDN_PARENTRELATIVEPARSING, out var id);
                if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(id)) continue;

                var lower = name.ToLowerInvariant();
                if (SkipNames.Any(lower.Contains)) continue;
                if (SkipExtensions.Any(e => id.EndsWith(e, StringComparison.OrdinalIgnoreCase))) continue;
                if (id.StartsWith("http", StringComparison.OrdinalIgnoreCase) || !seen.Add(id)) continue;

                apps.Add(new { id, name, icon = PackagedLogo(id, ListIconSize) ?? IconOf(item, ListIconSize) });
            }
            catch
            {
                // Un elemento raro no debe tumbar la lista entera
            }
            finally
            {
                Marshal.ReleaseComObject(item);
            }
        }

        Marshal.ReleaseComObject(items);
        Marshal.ReleaseComObject(folder);
        return apps;
    }

    // ---- Iconos ----

    private static string? IconFor(string parsingName, int size)
    {
        const string prefix = @"shell:AppsFolder\";
        if (parsingName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
            && PackagedLogo(parsingName[prefix.Length..], size) is { } logo)
            return logo;

        Shell.SHCreateItemFromParsingName(parsingName, IntPtr.Zero, typeof(Shell.IShellItem).GUID, out var item);
        try { return IconOf(item, size); }
        finally { Marshal.ReleaseComObject(item); }
    }

    // Apps de la Microsoft Store (su id lleva "!"): el shell las pinta pequeñas sobre una placa de
    // color; el logo que declara la propia app se ve igual que en las notificaciones
    private static string? PackagedLogo(string appId, int size)
    {
        if (!appId.Contains('!')) return null;
        // Las operaciones asíncronas de WinRT se esperan fuera de este hilo STA
        return Task.Run(async () =>
        {
            try
            {
                var info = AppInfo.GetFromAppUserModelId(appId);
                var reference = info?.DisplayInfo?.GetLogo(new Windows.Foundation.Size(size, size));
                if (reference is null) return null;

                using var stream = await reference.OpenReadAsync();
                if (stream.Size == 0 || stream.Size > 512 * 1024) return null;
                var reader = new DataReader(stream);
                await reader.LoadAsync((uint)stream.Size);
                var bytes = new byte[stream.Size];
                reader.ReadBytes(bytes);
                var type = string.IsNullOrEmpty(stream.ContentType) ? "image/png" : stream.ContentType;
                return $"data:{type};base64,{Convert.ToBase64String(bytes)}";
            }
            catch
            {
                return null;
            }
        }).GetAwaiter().GetResult();
    }

    private static string? IconOf(Shell.IShellItem item, int size)
    {
        if (item is not Shell.IShellItemImageFactory factory) return null;
        // Solo el icono (no una miniatura del contenido), escalado al tamaño pedido
        if (factory.GetImage(new Shell.SIZE { cx = size, cy = size }, Shell.SIIGBF_ICONONLY, out var hbitmap) != 0 || hbitmap == IntPtr.Zero)
            return null;

        try
        {
            var png = Png.FromHBitmap(hbitmap);
            return png is null ? null : $"data:image/png;base64,{Convert.ToBase64String(png)}";
        }
        finally
        {
            Shell.DeleteObject(hbitmap);
        }
    }
}

/// <summary>De HBITMAP (32 bits, alfa premultiplicado) a PNG, sin dependencias externas.</summary>
internal static class Png
{
    public static byte[]? FromHBitmap(IntPtr hbitmap)
    {
        if (Shell.GetObject(hbitmap, Marshal.SizeOf<Shell.BITMAP>(), out var bm) == 0) return null;
        int w = bm.bmWidth, h = bm.bmHeight;
        if (w <= 0 || h <= 0 || w > 512 || h > 512) return null;

        var info = new Shell.BITMAPINFO
        {
            bmiHeader = new Shell.BITMAPINFOHEADER
            {
                biSize = (uint)Marshal.SizeOf<Shell.BITMAPINFOHEADER>(),
                biWidth = w,
                biHeight = -h, // filas de arriba abajo
                biPlanes = 1,
                biBitCount = 32,
            },
        };

        var bgra = new byte[w * h * 4];
        var hdc = Shell.GetDC(IntPtr.Zero);
        try
        {
            if (Shell.GetDIBits(hdc, hbitmap, 0, (uint)h, bgra, ref info, 0) == 0) return null;
        }
        finally
        {
            Shell.ReleaseDC(IntPtr.Zero, hdc);
        }

        // Algunos iconos antiguos llegan sin canal alfa (todo 0): se tratan como opacos
        var hasAlpha = false;
        for (var i = 3; i < bgra.Length; i += 4) if (bgra[i] != 0) { hasAlpha = true; break; }

        var rgba = new byte[bgra.Length];
        for (var i = 0; i < bgra.Length; i += 4)
        {
            int b = bgra[i], g = bgra[i + 1], r = bgra[i + 2], a = hasAlpha ? bgra[i + 3] : 255;
            if (a > 0 && a < 255)
            {
                // Premultiplicado -> alfa directo (lo que espera PNG)
                r = Math.Min(255, r * 255 / a);
                g = Math.Min(255, g * 255 / a);
                b = Math.Min(255, b * 255 / a);
            }
            rgba[i] = (byte)r; rgba[i + 1] = (byte)g; rgba[i + 2] = (byte)b; rgba[i + 3] = (byte)a;
        }

        return Encode(rgba, w, h);
    }

    private static byte[] Encode(byte[] rgba, int w, int h)
    {
        using var png = new MemoryStream();
        png.Write([137, 80, 78, 71, 13, 10, 26, 10]);

        var ihdr = new byte[13];
        WriteBE(ihdr, 0, w);
        WriteBE(ihdr, 4, h);
        ihdr[8] = 8; // bits por canal
        ihdr[9] = 6; // RGBA
        Chunk(png, "IHDR", ihdr);

        // Cada fila va precedida de su filtro (0 = ninguno)
        var raw = new byte[h * (w * 4 + 1)];
        for (var y = 0; y < h; y++) System.Buffer.BlockCopy(rgba, y * w * 4, raw, y * (w * 4 + 1) + 1, w * 4);

        using (var data = new MemoryStream())
        {
            using (var z = new ZLibStream(data, CompressionLevel.Optimal, leaveOpen: true)) z.Write(raw);
            Chunk(png, "IDAT", data.ToArray());
        }

        Chunk(png, "IEND", []);
        return png.ToArray();
    }

    private static void Chunk(Stream s, string type, byte[] data)
    {
        var len = new byte[4];
        WriteBE(len, 0, data.Length);
        s.Write(len);
        var typeBytes = System.Text.Encoding.ASCII.GetBytes(type);
        s.Write(typeBytes);
        s.Write(data);
        var crc = new byte[4];
        WriteBE(crc, 0, (int)Crc32(typeBytes, data));
        s.Write(crc);
    }

    private static void WriteBE(byte[] buf, int offset, int value)
    {
        buf[offset] = (byte)(value >> 24);
        buf[offset + 1] = (byte)(value >> 16);
        buf[offset + 2] = (byte)(value >> 8);
        buf[offset + 3] = (byte)value;
    }

    private static readonly uint[] CrcTable = Enumerable.Range(0, 256).Select(n =>
    {
        var c = (uint)n;
        for (var k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
        return c;
    }).ToArray();

    private static uint Crc32(byte[] a, byte[] b)
    {
        var c = 0xFFFFFFFFu;
        foreach (var x in a) c = CrcTable[(c ^ x) & 0xFF] ^ (c >> 8);
        foreach (var x in b) c = CrcTable[(c ^ x) & 0xFF] ^ (c >> 8);
        return c ^ 0xFFFFFFFFu;
    }
}

/// <summary>Interop mínimo con el shell de Windows.</summary>
internal static class Shell
{
    public static readonly Guid FOLDERID_AppsFolder = new("1e87508d-89c2-42f0-8a7e-645a0f50ca58");
    public static readonly Guid BHID_EnumItems = new("94f60519-2850-4924-aa5a-d15e84868039");
    public const uint SIGDN_NORMALDISPLAY = 0x00000000;
    public const uint SIGDN_PARENTRELATIVEPARSING = 0x80018001;
    public const int SIIGBF_ICONONLY = 0x4;

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IShellItem
    {
        void BindToHandler(IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
        void GetAttributes(uint mask, out uint attributes);
        void Compare(IShellItem other, uint hint, out int order);
    }

    [ComImport, Guid("70629033-e363-4a28-a567-0db78006e6d7"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IEnumShellItems
    {
        [PreserveSig] int Next(uint count, out IShellItem item, out uint fetched);
        void Skip(uint count);
        void Reset();
        void Clone(out IEnumShellItems copy);
    }

    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IShellItemImageFactory
    {
        [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr hbitmap);
    }

    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx, cy; }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public ushort bmPlanes, bmBitsPixel; public IntPtr bmBits; }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER
    {
        public uint biSize; public int biWidth, biHeight; public ushort biPlanes, biBitCount;
        public uint biCompression, biSizeImage; public int biXPelsPerMeter, biYPelsPerMeter; public uint biClrUsed, biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFO { public BITMAPINFOHEADER bmiHeader; public uint bmiColors; }

    [DllImport("shell32.dll", PreserveSig = false)]
    public static extern void SHGetKnownFolderItem([MarshalAs(UnmanagedType.LPStruct)] Guid folder, int flags, IntPtr token,
        [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem item);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    public static extern void SHCreateItemFromParsingName(string path, IntPtr pbc,
        [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem item);

    [DllImport("gdi32.dll")] public static extern int GetObject(IntPtr h, int size, out BITMAP bm);
    [DllImport("gdi32.dll")] public static extern int GetDIBits(IntPtr hdc, IntPtr hbm, uint start, uint lines, [Out] byte[] bits, ref BITMAPINFO info, uint usage);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);
}
