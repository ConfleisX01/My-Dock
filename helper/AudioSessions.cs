using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

/// <summary>
/// Mezclador: el volumen de cada app que tiene sonido en la salida predeterminada (sesiones de
/// audio de Core Audio, lo mismo que el mezclador de volumen de Windows).
///
/// Una app puede tener varias sesiones (un navegador, una por pestaña o proceso): se agrupan por
/// ejecutable y se cambian todas a la vez. Cada grupo lleva un id corto (8 hex) para las órdenes,
/// así el dock nunca manda rutas ni nombres por stdin.
/// </summary>
internal static partial class AudioVolume
{
    public sealed record Session(string Id, string Name, string? Exe, int Level, bool Muted, bool Active, bool System);

    private const int SessionActive = 1;
    private const int SessionExpired = 2;
    private static readonly ConcurrentDictionary<string, string> ExeNames = new(StringComparer.OrdinalIgnoreCase);

    /// Apps con sesión de audio ahora (las que sonaron y siguen abiertas, no solo las que suenan)
    public static List<Session> Sessions() => WithSessions(groups => groups.Select(Describe).ToList()) ?? [];

    /// Fija el volumen (0-100) de una app; si estaba silenciada y se sube, se quita el silencio
    public static List<Session> SetSessionVolume(string id, int level) => Apply(id, volume =>
    {
        var context = DockContext;
        var clamped = Math.Clamp(level, 0, 100);
        Marshal.ThrowExceptionForHR(volume.SetMasterVolume(clamped / 100f, ref context));
        if (clamped > 0) Marshal.ThrowExceptionForHR(volume.SetMute(false, ref context));
    });

    /// Silencia o quita el silencio a una app (todas sus sesiones quedan igual)
    public static List<Session> ToggleSessionMute(string id)
    {
        var muted = Sessions().FirstOrDefault(s => s.Id == id)?.Muted;
        if (muted is null) return Sessions();
        return Apply(id, volume =>
        {
            var context = DockContext;
            Marshal.ThrowExceptionForHR(volume.SetMute(!muted.Value, ref context));
        });
    }

    private static List<Session> Apply(string id, Action<ISimpleAudioVolume> action)
    {
        WithSessions<object>(groups =>
        {
            foreach (var entry in groups.Where(g => GroupId(g.Key) == id).SelectMany(g => g))
            {
                try { action((ISimpleAudioVolume)entry.Control); }
                catch (Exception ex) { Console.Error.WriteLine($"Mezclador: {ex.Message}"); }
            }
            return groups;
        });
        return Sessions();
    }

    private sealed record Entry(IAudioSessionControl2 Control, int State, uint Pid, bool System, string? Exe, string? DisplayName);

    /// Recorre las sesiones de la salida predeterminada agrupadas por app y las suelta al terminar
    private static T? WithSessions<T>(Func<List<IGrouping<string, Entry>>, T> action) where T : class
    {
        IMMDeviceEnumerator? enumerator = null;
        IMMDevice? device = null;
        IAudioSessionManager2? manager = null;
        IAudioSessionEnumerator? sessions = null;
        var entries = new List<Entry>();
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            if (enumerator.GetDefaultAudioEndpoint(ERender, EMultimedia, out device) != 0 || device is null) return null;
            var iid = typeof(IAudioSessionManager2).GUID;
            Marshal.ThrowExceptionForHR(device.Activate(ref iid, ClsCtxAll, IntPtr.Zero, out var activated));
            manager = (IAudioSessionManager2)activated;
            Marshal.ThrowExceptionForHR(manager.GetSessionEnumerator(out sessions));
            Marshal.ThrowExceptionForHR(sessions.GetCount(out var count));

            for (var i = 0; i < count; i++)
            {
                if (sessions.GetSession(i, out var control) != 0 || control is null) continue;
                var session = (IAudioSessionControl2)control;
                session.GetState(out var state);
                session.GetProcessId(out var pid);
                var system = session.IsSystemSoundsSession() == 0;
                // Las que ya terminaron (app cerrada) no se muestran
                if (state == SessionExpired || (pid == 0 && !system))
                {
                    Release(session);
                    continue;
                }
                session.GetDisplayName(out var displayName);
                entries.Add(new Entry(session, state, pid, system, system ? null : ProcessPath(pid), displayName));
            }

            var groups = entries.GroupBy(GroupKey).ToList();
            return action(groups);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Mezclador: {ex.Message}");
            return null;
        }
        finally
        {
            foreach (var entry in entries) Release(entry.Control);
            Release(sessions);
            Release(manager);
            Release(device);
            Release(enumerator);
        }
    }

    private static string GroupKey(Entry e) => e.System ? "system" : e.Exe?.ToLowerInvariant() ?? $"pid:{e.Pid}";

    // FNV-1a de 32 bits en hexadecimal: corto, estable entre lecturas y seguro para una orden
    private static string GroupId(string key)
    {
        var hash = 2166136261u;
        foreach (var b in Encoding.UTF8.GetBytes(key))
        {
            hash ^= b;
            hash *= 16777619;
        }
        return hash.ToString("x8");
    }

    private static Session Describe(IGrouping<string, Entry> group)
    {
        var first = group.First();
        // El volumen y el silencio de la primera que suena (o de la primera, si no suena ninguna)
        var main = group.FirstOrDefault(e => e.State == SessionActive) ?? first;
        var volume = (ISimpleAudioVolume)main.Control;
        volume.GetMasterVolume(out var level);
        volume.GetMute(out var muted);
        return new Session(
            GroupId(group.Key),
            first.System ? "Sonidos del sistema" : SessionName(group),
            first.Exe,
            (int)Math.Round(level * 100),
            muted,
            group.Any(e => e.State == SessionActive),
            first.System);
    }

    // Como el mezclador de Windows: el nombre que pone la app y, si no, la descripción del .exe
    private static string SessionName(IGrouping<string, Entry> group)
    {
        var display = group.Select(e => e.DisplayName).FirstOrDefault(n => !string.IsNullOrWhiteSpace(n) && !n.StartsWith('@'));
        if (display is not null) return display.Trim();
        var exe = group.First().Exe;
        if (exe is null) return $"Proceso {group.First().Pid}";
        return ExeNames.GetOrAdd(exe, path =>
        {
            try
            {
                var info = FileVersionInfo.GetVersionInfo(path);
                var name = !string.IsNullOrWhiteSpace(info.FileDescription) ? info.FileDescription : info.ProductName;
                if (!string.IsNullOrWhiteSpace(name)) return name.Trim();
            }
            catch { /* sin acceso al archivo */ }
            return Path.GetFileNameWithoutExtension(path);
        });
    }

    private static string? ProcessPath(uint pid)
    {
        var process = OpenProcess(ProcessQueryLimitedInformation, false, pid);
        if (process == IntPtr.Zero) return null;
        try
        {
            var buffer = new StringBuilder(1024);
            var size = buffer.Capacity;
            return QueryFullProcessImageName(process, 0, buffer, ref size) ? buffer.ToString() : null;
        }
        finally
        {
            CloseHandle(process);
        }
    }

    private const uint ProcessQueryLimitedInformation = 0x1000;
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder name, ref int size);

    // -----------------------------------------------------------------------
    // Interfaces COM de las sesiones (audiopolicy.h). Una interfaz que hereda de otra repite
    // antes los métodos de la base: la vtable es una sola.
    // -----------------------------------------------------------------------

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2
    {
        // IAudioSessionManager
        [PreserveSig] int GetAudioSessionControl(IntPtr sessionGuid, uint flags, out IntPtr control);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr sessionGuid, uint flags, out IntPtr volume);
        // IAudioSessionManager2
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
        // RegisterSessionNotification y siguientes: no se usan
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2
    {
        // IAudioSessionControl
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid context);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid context);
        [PreserveSig] int GetGroupingParam(out Guid param);
        [PreserveSig] int SetGroupingParam(ref Guid param, ref Guid context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr events);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr events);
        // IAudioSessionControl2
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetProcessId(out uint pid);
        /// S_OK (0) si es la de los sonidos del sistema; S_FALSE (1) si no
        [PreserveSig] int IsSystemSoundsSession();
        // SetDuckingPreference: no se usa
    }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, ref Guid context);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
}
