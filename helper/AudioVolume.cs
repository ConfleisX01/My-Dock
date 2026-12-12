using System.Runtime.InteropServices;

/// <summary>
/// Volumen general de Windows (dispositivo de salida predeterminado) con Core Audio.
/// SMTC, que usa MediaMode para la música, no permite cambiar el volumen.
///
/// Cada operación vuelve a pedir el dispositivo predeterminado: si cambias de altavoces a
/// auriculares, el siguiente gesto ya actúa sobre los nuevos.
///
/// Además avisa (sin sondear) de los cambios que vienen de fuera: teclas de volumen, el control
/// de Windows u otra app, y el cambio de dispositivo de salida (p. ej. conectar unos auriculares).
/// </summary>
internal static partial class AudioVolume
{
    public readonly record struct State(int Level, bool Muted);

    // Contexto con el que el dock firma sus propios cambios: el aviso de Core Audio lo devuelve y
    // así se distingue un cambio hecho desde el dock (ya tiene su indicador) de uno externo
    private static readonly Guid DockContext = new("6F1C0C8E-4B57-4C49-9E3A-2B7D5D1E9A10");

    /// Nivel actual (0-100) y si está silenciado; null si no hay dispositivo de salida
    public static State? Get() => WithEndpoint(ReadState);

    /// Fija el nivel (0-100). Si estaba silenciado y se sube, se quita el silencio
    public static State? Set(int level) => WithEndpoint(ep =>
    {
        var clamped = Math.Clamp(level, 0, 100);
        var context = DockContext;
        Marshal.ThrowExceptionForHR(ep.SetMasterVolumeLevelScalar(clamped / 100f, ref context));
        if (clamped > 0)
        {
            Marshal.ThrowExceptionForHR(ep.GetMute(out var muted));
            if (muted) Marshal.ThrowExceptionForHR(ep.SetMute(false, ref context));
        }
        return ReadState(ep);
    });

    public static State? Change(int delta)
    {
        var current = Get();
        return current is null ? null : Set(current.Value.Level + delta);
    }

    public static State? ToggleMute() => WithEndpoint(ep =>
    {
        var context = DockContext;
        Marshal.ThrowExceptionForHR(ep.GetMute(out var muted));
        Marshal.ThrowExceptionForHR(ep.SetMute(!muted, ref context));
        return ReadState(ep);
    });

    private static State ReadState(IAudioEndpointVolume ep)
    {
        Marshal.ThrowExceptionForHR(ep.GetMasterVolumeLevelScalar(out var level));
        Marshal.ThrowExceptionForHR(ep.GetMute(out var muted));
        return new State((int)Math.Round(level * 100), muted);
    }

    private static T? WithEndpoint<T>(Func<IAudioEndpointVolume, T> action) where T : struct
    {
        IMMDeviceEnumerator? enumerator = null;
        IMMDevice? device = null;
        IAudioEndpointVolume? endpoint = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            if (enumerator.GetDefaultAudioEndpoint(ERender, EMultimedia, out device) != 0 || device is null) return null;
            endpoint = Activate(device);
            return action(endpoint);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Volumen: {ex.Message}");
            return null;
        }
        finally
        {
            Release(endpoint);
            Release(device);
            Release(enumerator);
        }
    }

    private static IAudioEndpointVolume Activate(IMMDevice device)
    {
        var iid = typeof(IAudioEndpointVolume).GUID;
        Marshal.ThrowExceptionForHR(device.Activate(ref iid, ClsCtxAll, IntPtr.Zero, out var endpoint));
        return (IAudioEndpointVolume)endpoint;
    }

    private static void Release(object? com)
    {
        if (com is not null && Marshal.IsComObject(com)) Marshal.ReleaseComObject(com);
    }

    // -----------------------------------------------------------------------
    // Avisos: volumen cambiado desde fuera y cambio de dispositivo de salida
    // -----------------------------------------------------------------------

    private static readonly object WatchLock = new();
    private static IMMDeviceEnumerator? _watchEnumerator;
    private static IMMDevice? _watchDevice;
    private static IAudioEndpointVolume? _watchEndpoint;
    // Los objetos que recibe Windows deben seguir vivos: si el GC los recoge, los avisos se pierden
    private static DeviceNotifications? _deviceNotifications;
    private static VolumeNotifications? _volumeNotifications;
    private static Action<State>? _onVolume;
    private static Action<string?>? _onDevice;
    private static string? _deviceId;

    /// Empieza a avisar. onDevice recibe el nombre del nuevo dispositivo de salida (null = ninguno)
    public static void Watch(Action<State> onVolume, Action<string?> onDevice)
    {
        lock (WatchLock)
        {
            _onVolume = onVolume;
            _onDevice = onDevice;
            try
            {
                _watchEnumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                _deviceNotifications = new DeviceNotifications();
                Marshal.ThrowExceptionForHR(_watchEnumerator.RegisterEndpointNotificationCallback(_deviceNotifications));
                AttachDefault(announce: false);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Avisos de audio: {ex.Message}");
            }
        }
    }

    // Se suscribe al volumen del dispositivo predeterminado (y suelta el anterior)
    private static void AttachDefault(bool announce)
    {
        lock (WatchLock)
        {
            if (_watchEnumerator is null) return;

            if (_watchEndpoint is not null && _volumeNotifications is not null)
            {
                try { _watchEndpoint.UnregisterControlChangeNotify(_volumeNotifications); } catch { /* ya no existe */ }
            }
            Release(_watchEndpoint);
            Release(_watchDevice);
            _watchEndpoint = null;
            _watchDevice = null;

            string? name = null;
            string? id = null;
            if (_watchEnumerator.GetDefaultAudioEndpoint(ERender, EMultimedia, out var device) == 0 && device is not null)
            {
                _watchDevice = device;
                device.GetId(out id);
                name = FriendlyName(device);
                _watchEndpoint = Activate(device);
                _volumeNotifications ??= new VolumeNotifications();
                Marshal.ThrowExceptionForHR(_watchEndpoint.RegisterControlChangeNotify(_volumeNotifications));
            }

            // Windows avisa por cada "rol" (consola, multimedia, comunicaciones): solo cuenta si cambió
            if (announce && id != _deviceId) _onDevice?.Invoke(name);
            _deviceId = id;
        }
    }

    private static string? FriendlyName(IMMDevice device)
    {
        if (device.OpenPropertyStore(StgmRead, out var store) != 0 || store is null) return null;
        try
        {
            var key = PKEY_Device_FriendlyName;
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
        finally
        {
            Release(store);
        }
    }

    // Llegan en hilos de Core Audio: no se puede volver a llamar a Core Audio desde ellos (podría
    // bloquearse), así que el trabajo se pasa a otro hilo
    private sealed class DeviceNotifications : IMMNotificationClient
    {
        public int OnDeviceStateChanged(string deviceId, uint newState) => 0;
        public int OnDeviceAdded(string deviceId) => 0;
        public int OnDeviceRemoved(string deviceId) => 0;
        public int OnPropertyValueChanged(string deviceId, PROPERTYKEY key) => 0;

        public int OnDefaultDeviceChanged(int flow, int role, string? deviceId)
        {
            if (flow == ERender && role == EMultimedia) Task.Run(() => AttachDefault(announce: true));
            return 0;
        }
    }

    private sealed class VolumeNotifications : IAudioEndpointVolumeCallback
    {
        public int OnNotify(IntPtr data)
        {
            if (data == IntPtr.Zero) return 0;
            // AUDIO_VOLUME_NOTIFICATION_DATA: GUID contexto, BOOL silencio, float volumen, ...
            var context = Marshal.PtrToStructure<Guid>(data);
            if (context == DockContext) return 0; // lo cambió el propio dock
            var muted = Marshal.ReadInt32(data, 16) != 0;
            var level = BitConverter.Int32BitsToSingle(Marshal.ReadInt32(data, 20));
            var state = new State((int)Math.Round(level * 100), muted);
            Task.Run(() => _onVolume?.Invoke(state));
            return 0;
        }
    }

    // -----------------------------------------------------------------------
    // Interfaces COM de Core Audio (mmdeviceapi.h / endpointvolume.h). El orden de los métodos
    // debe ser el de la vtable; los que no se usan se declaran igualmente para respetarlo.
    // -----------------------------------------------------------------------

    private const int ClsCtxAll = 23;
    private const int ERender = 0;
    private const int EMultimedia = 1;
    private const int StgmRead = 0;
    private const ushort VT_LPWSTR = 31;
    private static readonly PROPERTYKEY PKEY_Device_FriendlyName = new(new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), 14);

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public readonly struct PROPERTYKEY(Guid fmtid, uint pid)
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

    [DllImport("ole32.dll")] private static extern int PropVariantClear(ref PROPVARIANT value);

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IMMNotificationClient client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IMMNotificationClient client);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object endpoint);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out uint state);
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PROPERTYKEY key);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
        // SetValue, Commit: no se usan
    }

    [ComImport, Guid("7991EEC9-7E89-4D85-8390-6C703CEC60C0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMNotificationClient
    {
        [PreserveSig] int OnDeviceStateChanged([MarshalAs(UnmanagedType.LPWStr)] string deviceId, uint newState);
        [PreserveSig] int OnDeviceAdded([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
        [PreserveSig] int OnDeviceRemoved([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
        [PreserveSig] int OnDefaultDeviceChanged(int flow, int role, [MarshalAs(UnmanagedType.LPWStr)] string? deviceId);
        [PreserveSig] int OnPropertyValueChanged([MarshalAs(UnmanagedType.LPWStr)] string deviceId, PROPERTYKEY key);
    }

    [ComImport, Guid("657804FA-D6AD-4496-8A60-352752AF4F89"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioEndpointVolumeCallback
    {
        [PreserveSig] int OnNotify(IntPtr notifyData);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IAudioEndpointVolumeCallback notify);
        [PreserveSig] int UnregisterControlChangeNotify(IAudioEndpointVolumeCallback notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid eventContext);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid eventContext);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid eventContext);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid eventContext);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDb);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid eventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
        // GetVolumeStepInfo, VolumeStepUp, VolumeStepDown, QueryHardwareSupport, GetVolumeRange: no se usan
    }
}
