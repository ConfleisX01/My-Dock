using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
using Windows.Management.Deployment;

/// <summary>
/// Qué apps están usando el micrófono o la cámara ahora mismo, con los mismos datos que usa
/// Windows para su icono de la barra de tareas:
///   HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\{microphone|webcam}
/// Cada app tiene una subclave (las de escritorio, dentro de "NonPackaged", con la ruta del .exe y
/// "#" en lugar de "\") con LastUsedTimeStart/LastUsedTimeStop: mientras la usa, Stop vale 0.
///
/// No sondea: espera a que cambie algo bajo esa clave (RegNotifyChangeKeyValue) y entonces relee.
/// Salida, solo cuando cambia:
///   {"type":"privacy","microphone":[{"id":"..","name":".."}],"camera":[...]}
/// </summary>
internal static class PrivacyWatcher
{
    private const string Root = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";
    private const int DebounceMs = 200; // Windows escribe Start y Stop por separado

    private static readonly Dictionary<string, string> Names = new(StringComparer.OrdinalIgnoreCase);
    private static string? _lastKey;

    public static void Run(Action<object> emit, CancellationToken exit)
    {
        var thread = new Thread(() =>
        {
            try { Loop(emit, exit); }
            catch (Exception ex) { Console.Error.WriteLine($"Privacidad: {ex.Message}"); }
        })
        { IsBackground = true, Name = "privacy" };
        thread.Start();
    }

    private static void Loop(Action<object> emit, CancellationToken exit)
    {
        using var root = Registry.CurrentUser.OpenSubKey(Root, writable: false);
        if (root is null) return; // Windows antiguo: no hay nada que vigilar
        using var changed = new AutoResetEvent(false);

        while (!exit.IsCancellationRequested)
        {
            Report(root, emit);

            // Se rearma en cada vuelta: avisa una vez por cambio
            var result = RegNotifyChangeKeyValue(root.Handle, true, REG_NOTIFY_CHANGE_NAME | REG_NOTIFY_CHANGE_LAST_SET,
                changed.SafeWaitHandle, true);
            if (result != 0) return;

            if (WaitHandle.WaitAny([changed, exit.WaitHandle]) == 1) return;
            Thread.Sleep(DebounceMs);
        }
    }

    private static void Report(RegistryKey root, Action<object> emit)
    {
        var microphone = InUse(root, "microphone");
        var camera = InUse(root, "webcam");
        var key = string.Join(",", microphone.Select(a => a.Id)) + "|" + string.Join(",", camera.Select(a => a.Id));
        if (key == _lastKey) return;
        _lastKey = key;
        emit(new
        {
            type = "privacy",
            microphone = microphone.Select(a => new { id = a.Id, name = a.Name }),
            camera = camera.Select(a => new { id = a.Id, name = a.Name }),
        });
    }

    private readonly record struct App(string Id, string Name);

    private static List<App> InUse(RegistryKey root, string capability)
    {
        var apps = new List<App>();
        using var store = root.OpenSubKey(capability);
        if (store is null) return apps;

        foreach (var name in store.GetSubKeyNames())
        {
            if (name.Equals("NonPackaged", StringComparison.OrdinalIgnoreCase)) continue;
            using var app = store.OpenSubKey(name);
            if (app is not null && IsActive(app)) apps.Add(new App(name, PackageName(name)));
        }

        using var desktop = store.OpenSubKey("NonPackaged");
        if (desktop is not null)
        {
            foreach (var name in desktop.GetSubKeyNames())
            {
                using var app = desktop.OpenSubKey(name);
                if (app is null || !IsActive(app)) continue;
                var exe = name.Replace('#', '\\');
                // Una app que se cerró de golpe puede dejar Stop a 0 para siempre: solo cuenta si sigue viva
                if (!IsRunning(exe)) continue;
                apps.Add(new App(exe, ExeName(exe)));
            }
        }
        return apps;
    }

    private static bool IsActive(RegistryKey app)
    {
        var start = app.GetValue("LastUsedTimeStart") is long s ? s : 0;
        var stop = app.GetValue("LastUsedTimeStop") is long e ? e : -1;
        return start > 0 && stop == 0;
    }

    private static bool IsRunning(string exe)
    {
        var processes = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe));
        try { return processes.Length > 0; }
        finally { foreach (var p in processes) p.Dispose(); }
    }

    // ---- Nombres para mostrar (se guardan: no cambian) ----

    // "C:\...\Discord.exe" -> la descripción del ejecutable ("Discord"), o su nombre
    private static string ExeName(string exe)
    {
        if (Names.TryGetValue(exe, out var cached)) return cached;
        var name = Path.GetFileNameWithoutExtension(exe);
        try
        {
            var description = FileVersionInfo.GetVersionInfo(exe).FileDescription;
            if (!string.IsNullOrWhiteSpace(description)) name = description.Trim();
        }
        catch { /* sin acceso al archivo */ }
        return Names[exe] = name;
    }

    // "Microsoft.WindowsCamera_8wekyb3d8bbwe" -> el nombre del paquete instalado ("Cámara")
    private static string PackageName(string familyName)
    {
        if (Names.TryGetValue(familyName, out var cached)) return cached;
        var name = familyName.Split('_')[0].Split('.').Last();
        try
        {
            var package = new PackageManager().FindPackagesForUser("", familyName).FirstOrDefault();
            var display = package?.DisplayName;
            if (!string.IsNullOrWhiteSpace(display)) name = display;
        }
        catch { /* sin acceso a la lista de paquetes */ }
        return Names[familyName] = name;
    }

    private const int REG_NOTIFY_CHANGE_NAME = 0x1;
    private const int REG_NOTIFY_CHANGE_LAST_SET = 0x4;

    [DllImport("advapi32.dll")]
    private static extern int RegNotifyChangeKeyValue(SafeRegistryHandle key, bool watchSubtree, int filter, SafeWaitHandle evt, bool asynchronous);
}
