using Windows.Storage.Streams;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;

/// <summary>
/// Módulo de notificaciones: lee el centro de notificaciones de Windows.
///
/// Salida:
///   {"type":"status","status":"ready|denied|error","message":"..."}
///   {"type":"snapshot","ids":["12","15"]}          -> ids presentes en el centro al arrancar
///   {"type":"icon","appId":"..","icon":"data:image/png;base64,.."}   -> una vez por app y ejecución
///   {"type":"notification","id":"..","appId":"..","app":"WhatsApp","title":"..","message":"..","variant":"default"}
///   {"type":"removed","id":".."}                   -> desapareció del centro (descartada en Windows o por la app)
/// Entrada:
///   remove &lt;id&gt;                                -> la quita del centro de notificaciones de Windows
///
/// Se sondea cada segundo: el evento NotificationChanged no es fiable para apps de escritorio
/// (solo funciona como tarea en segundo plano de una app empaquetada).
/// </summary>
internal static class NotificationsMode
{
    private const string Source = "notifications";
    private const int MaxIconBytes = 256 * 1024;
    private const int PollMs = 1000;

    private static UserNotificationListener? _listener;

    /// Devuelve el código de salida del modo suelto: 2 = permiso denegado, 3 = error al iniciar.
    public static async Task<int> Run(CancellationToken exit)
    {
        try
        {
            _listener = UserNotificationListener.Current;

            var access = _listener.GetAccessStatus();
            if (access == UserNotificationListenerAccessStatus.Unspecified)
                access = await _listener.RequestAccessAsync();

            if (access != UserNotificationListenerAccessStatus.Allowed)
            {
                Emit(new { type = "status", status = "denied", message = "Permiso de notificaciones no concedido. Revisa la configuración de privacidad de Windows." });
                return 2;
            }
        }
        catch (Exception ex)
        {
            Emit(new { type = "status", status = "error", message = ex.Message });
            return 3;
        }

        var seen = new HashSet<uint>();
        var iconSent = new HashSet<string>(); // apps cuyo icono ya se envió en esta ejecución
        var firstScan = true;

        while (!exit.IsCancellationRequested)
        {
            try
            {
                var list = await _listener.GetNotificationsAsync(NotificationKinds.Toast);
                var current = new HashSet<uint>();

                foreach (var n in list)
                {
                    current.Add(n.Id);
                    var isNew = seen.Add(n.Id);

                    // En el primer escaneo solo memorizamos las que ya existían (no las reenviamos)
                    if (!isNew || firstScan) continue;

                    var (title, message) = ReadText(n);
                    if (title.Length == 0 && message.Length == 0) continue;

                    var appId = ReadAppId(n);
                    if (appId.Length > 0 && iconSent.Add(appId))
                    {
                        var icon = await ReadIcon(n);
                        if (icon is not null) Emit(new { type = "icon", appId, icon });
                    }

                    Emit(new
                    {
                        type = "notification",
                        id = n.Id.ToString(),
                        appId,
                        title,
                        message,
                        app = ReadSource(n), // nombre visible de la app ("source" es el módulo en modo --all)
                        variant = "default",
                    });
                }

                // Las que ya no están: descartadas en Windows, en el teléfono o retiradas por la app
                if (!firstScan)
                    foreach (var gone in seen.Where(id => !current.Contains(id)))
                        Emit(new { type = "removed", id = gone.ToString() });

                seen.IntersectWith(current);
                if (firstScan)
                {
                    firstScan = false;
                    Emit(new { type = "snapshot", ids = current.Select(id => id.ToString()).ToArray() });
                    Emit(new { type = "status", status = "ready", message = "Escuchando notificaciones de Windows" });
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Error al leer notificaciones: {ex.Message}");
            }

            try { await Task.Delay(PollMs, exit); }
            catch (OperationCanceledException) { break; }
        }

        return 0;
    }

    public static void HandleCommand(string line)
    {
        var parts = line.Split(' ', 2);
        if (parts.Length == 2 && parts[0] == "remove" && uint.TryParse(parts[1], out var id))
        {
            try { _listener?.RemoveNotification(id); }
            catch (Exception ex) { Console.Error.WriteLine($"No se pudo quitar {id}: {ex.Message}"); }
        }
    }

    private static void Emit(object payload) => Output.Emit(Source, payload);

    private static (string title, string message) ReadText(UserNotification n)
    {
        try
        {
            var binding = n.Notification.Visual.GetBinding(KnownNotificationBindings.ToastGeneric);
            if (binding is null) return ("", "");

            var texts = binding.GetTextElements()
                .Select(t => t.Text)
                .Where(t => !string.IsNullOrWhiteSpace(t))
                .ToList();

            return (texts.FirstOrDefault() ?? "", string.Join("\n", texts.Skip(1)));
        }
        catch
        {
            return ("", "");
        }
    }

    private static string ReadSource(UserNotification n)
    {
        try { return n.AppInfo?.DisplayInfo?.DisplayName ?? "Windows"; }
        catch { return "Windows"; }
    }

    // Identificador con el que Windows lanza la app (shell:AppsFolder\<id>)
    private static string ReadAppId(UserNotification n)
    {
        try { return n.AppInfo?.AppUserModelId ?? ""; }
        catch { return ""; }
    }

    private static async Task<string?> ReadIcon(UserNotification n)
    {
        try
        {
            var reference = n.AppInfo?.DisplayInfo?.GetLogo(new Windows.Foundation.Size(64, 64));
            if (reference is null) return null;

            using var stream = await reference.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > MaxIconBytes) return null;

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
    }
}
