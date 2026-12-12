using System.Net.NetworkInformation;
using System.Runtime.InteropServices;

/// <summary>
/// Uso del equipo para la píldora del monitor: CPU, memoria, GPU y red. Solo mide mientras la
/// UI lo pide ("stats &lt;ms&gt;", 0 = parar) y al ritmo que pide.
///   {"type":"stats","cpu":12.5,"ram":{"used":..,"total":..},"gpu":34.0|null,"net":{"down":..,"up":..}}
/// cpu/gpu en %, ram en bytes, red en bytes por segundo.
/// </summary>
internal static class SystemStats
{
    private static readonly object Gate = new();
    private static readonly AutoResetEvent Wake = new(false);
    private static Thread? _thread;
    private static int _intervalMs; // 0 = parado
    private static Action<object>? _emit;

    public static void SetInterval(int ms, Action<object> emit)
    {
        lock (Gate)
        {
            _intervalMs = ms <= 0 ? 0 : Math.Clamp(ms, 250, 60_000);
            _emit = emit;
            if (_intervalMs > 0 && _thread is null)
            {
                _thread = new Thread(Loop) { IsBackground = true, Name = "stats" };
                _thread.Start();
            }
        }
        Wake.Set(); // aplica el nuevo ritmo ya
    }

    private static void Loop()
    {
        var cpu = new CpuSampler();
        var net = new NetSampler();
        using var gpu = GpuSampler.TryCreate();

        while (true)
        {
            int interval;
            lock (Gate) interval = _intervalMs;
            if (interval == 0)
            {
                Wake.WaitOne(); // parado: no gasta nada hasta que se pida otra vez
                continue;
            }

            try
            {
                var (used, total) = Memory();
                var (down, up) = net.Sample();
                _emit?.Invoke(new
                {
                    type = "stats",
                    cpu = cpu.Sample(),
                    ram = new { used, total },
                    gpu = gpu?.Sample(),
                    net = new { down, up },
                });
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Monitor: {ex.Message}");
            }

            Wake.WaitOne(interval);
        }
    }

    // ---- CPU: proporción de tiempo no ocioso entre dos lecturas ----

    private sealed class CpuSampler
    {
        private ulong _idle, _total;

        public double? Sample()
        {
            if (!GetSystemTimes(out var idleFt, out var kernelFt, out var userFt)) return null;
            ulong idle = ToUlong(idleFt), total = ToUlong(kernelFt) + ToUlong(userFt); // kernel incluye el ocioso
            var first = _total == 0;
            var dIdle = idle - _idle;
            var dTotal = total - _total;
            _idle = idle;
            _total = total;
            if (first || dTotal == 0) return null;
            return Math.Round(Math.Clamp(100.0 * (1 - (double)dIdle / dTotal), 0, 100), 1);
        }

        private static ulong ToUlong(FILETIME ft) => ((ulong)ft.High << 32) | ft.Low;
    }

    // ---- Memoria ----

    private static (ulong Used, ulong Total) Memory()
    {
        var status = new MEMORYSTATUSEX { Length = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        if (!GlobalMemoryStatusEx(ref status)) return (0, 0);
        return (status.TotalPhys - status.AvailPhys, status.TotalPhys);
    }

    // ---- Red: bytes por segundo, sumando las interfaces activas (sin bucle local ni túneles) ----

    private sealed class NetSampler
    {
        private long _received, _sent, _at;

        public (double Down, double Up) Sample()
        {
            long received = 0, sent = 0;
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up) continue;
                if (nic.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                try
                {
                    var stats = nic.GetIPStatistics();
                    received += stats.BytesReceived;
                    sent += stats.BytesSent;
                }
                catch { /* interfaz que desaparece a mitad */ }
            }

            var now = Environment.TickCount64;
            var seconds = (now - _at) / 1000.0;
            var first = _at == 0;
            // Un contador que baja (se reinició o cambió de interfaz) no es tráfico negativo
            var down = first || seconds <= 0 ? 0 : Math.Max(0, received - _received) / seconds;
            var up = first || seconds <= 0 ? 0 : Math.Max(0, sent - _sent) / seconds;
            (_received, _sent, _at) = (received, sent, now);
            return (Math.Round(down), Math.Round(up));
        }
    }

    // ---- GPU: como el Administrador de tareas, motor 3D sumado por adaptador, el mayor ----

    private sealed class GpuSampler : IDisposable
    {
        private const string Path = @"\GPU Engine(*engtype_3D)\Utilization Percentage";
        private const uint PDH_FMT_DOUBLE = 0x200;
        private const int PDH_MORE_DATA = unchecked((int)0x800007D2);
        private readonly IntPtr _query;
        private readonly IntPtr _counter;

        private GpuSampler(IntPtr query, IntPtr counter)
        {
            _query = query;
            _counter = counter;
            PdhCollectQueryData(_query); // los porcentajes necesitan dos lecturas
        }

        public static GpuSampler? TryCreate()
        {
            if (PdhOpenQuery(null, IntPtr.Zero, out var query) != 0) return null;
            if (PdhAddEnglishCounter(query, Path, IntPtr.Zero, out var counter) != 0)
            {
                PdhCloseQuery(query);
                return null; // equipo sin contadores de GPU (controlador antiguo, máquina virtual)
            }
            return new GpuSampler(query, counter);
        }

        public double? Sample()
        {
            // El comodín se vuelve a expandir en cada lectura: incluye procesos que empiezan después
            if (PdhCollectQueryData(_query) != 0) return null;
            uint size = 0;
            var result = PdhGetFormattedCounterArray(_counter, PDH_FMT_DOUBLE, ref size, out _, IntPtr.Zero);
            if (result != PDH_MORE_DATA || size == 0) return 0;

            var buffer = Marshal.AllocHGlobal((int)size);
            try
            {
                if (PdhGetFormattedCounterArray(_counter, PDH_FMT_DOUBLE, ref size, out var count, buffer) != 0) return null;
                var byAdapter = new Dictionary<string, double>();
                // PDH_FMT_COUNTERVALUE_ITEM_W en x64: nombre (puntero), CStatus (+8), valor double (+16)
                const int itemSize = 24;
                for (var i = 0; i < count; i++)
                {
                    var item = buffer + i * itemSize;
                    var name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(item)) ?? "";
                    if (Marshal.ReadInt32(item, 8) != 0) continue; // valor no válido
                    var value = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(item, 16));
                    // "pid_1234_luid_0x00000000_0x0000C3F6_phys_0_eng_0_engtype_3D" -> adaptador
                    var luid = name.Split("_phys_")[0].Split("luid_").ElementAtOrDefault(1) ?? name;
                    byAdapter[luid] = byAdapter.GetValueOrDefault(luid) + value;
                }
                return byAdapter.Count == 0 ? 0 : Math.Round(Math.Clamp(byAdapter.Values.Max(), 0, 100), 1);
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        public void Dispose() => PdhCloseQuery(_query);
    }

    // ---- Win32 ----

    [StructLayout(LayoutKind.Sequential)]
    private struct FILETIME { public uint Low; public uint High; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORYSTATUSEX
    {
        public uint Length;
        public uint MemoryLoad;
        public ulong TotalPhys;
        public ulong AvailPhys;
        public ulong TotalPageFile;
        public ulong AvailPageFile;
        public ulong TotalVirtual;
        public ulong AvailVirtual;
        public ulong AvailExtendedVirtual;
    }

    [DllImport("kernel32.dll")] private static extern bool GetSystemTimes(out FILETIME idle, out FILETIME kernel, out FILETIME user);
    [DllImport("kernel32.dll")] private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX status);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern int PdhOpenQuery(string? source, IntPtr user, out IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern int PdhAddEnglishCounter(IntPtr query, string path, IntPtr user, out IntPtr counter);
    [DllImport("pdh.dll")] private static extern int PdhCollectQueryData(IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] private static extern int PdhGetFormattedCounterArray(IntPtr counter, uint format, ref uint size, out uint count, IntPtr buffer);
    [DllImport("pdh.dll")] private static extern int PdhCloseQuery(IntPtr query);
}
