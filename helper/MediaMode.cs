using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;

/// <summary>
/// Módulo multimedia: lee lo que se reproduce en Windows (SMTC) y acepta comandos.
///
/// Salida (solo cuando algo cambia):
///   {"type":"status","status":"ready|error","message":"..."}
///   {"type":"media","state":null}                                   -> no hay nada reproduciéndose
///   {"type":"media","state":{title,artist,album,app,status,canPrevious,canNext,thumbnail}}
///
/// Entrada: toggle | next | previous
///
/// Funciona por eventos (cambio de sesión, de canción o de estado) en lugar de consultar cada
/// segundo. Una comprobación lenta de respaldo cubre a las apps que no siempre los emiten.
/// </summary>
internal static class MediaMode
{
    private const string Source = "media";
    private const int MaxThumbnailBytes = 600 * 1024;
    private const int MaxThumbnailTries = 5; // algunos reproductores publican la portada con retraso
    private const int ThumbnailRetryMs = 1000;
    private const int DebounceMs = 120; // un cambio de canción dispara varios eventos seguidos
    private const int SafetyPollMs = 15_000;

    private static GlobalSystemMediaTransportControlsSessionManager? _manager;
    private static GlobalSystemMediaTransportControlsSession? _watched;
    private static readonly SemaphoreSlim Gate = new(1, 1); // una lectura a la vez
    private static readonly object ScheduleLock = new();
    private static CancellationTokenSource? _pending;

    // Estado de la última lectura
    private static string? _trackKey;
    private static string? _thumbnail;
    private static int _thumbnailTries;
    private static string? _lastStateKey;

    // Guardados en campos para poder desuscribirse al cambiar de sesión
    private static readonly TypedEventHandler<GlobalSystemMediaTransportControlsSession, MediaPropertiesChangedEventArgs> OnProperties =
        (_, _) => Schedule();
    private static readonly TypedEventHandler<GlobalSystemMediaTransportControlsSession, PlaybackInfoChangedEventArgs> OnPlayback =
        (_, _) => Schedule();

    /// Devuelve 3 si no se pudo iniciar (modo suelto).
    public static async Task<int> Run(CancellationToken exit)
    {
        try
        {
            _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        }
        catch (Exception ex)
        {
            Emit(new { type = "status", status = "error", message = ex.Message });
            return 3;
        }

        _manager.CurrentSessionChanged += (_, _) => Schedule();
        _manager.SessionsChanged += (_, _) => Schedule();

        Emit(new { type = "status", status = "ready", message = "Escuchando multimedia de Windows (por eventos)" });
        await Refresh();

        while (!exit.IsCancellationRequested)
        {
            try { await Task.Delay(SafetyPollMs, exit); }
            catch (OperationCanceledException) { break; }
            await Refresh();
        }

        Watch(null);
        return 0;
    }

    public static void HandleCommand(string command) => _ = HandleAsync(command);

    private static async Task HandleAsync(string command)
    {
        var session = _manager?.GetCurrentSession();
        if (session is null) return;

        try
        {
            switch (command)
            {
                case "toggle": await session.TryTogglePlayPauseAsync(); break;
                case "next": await session.TrySkipNextAsync(); break;
                case "previous": await session.TrySkipPreviousAsync(); break;
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Comando multimedia '{command}' falló: {ex.Message}");
        }
    }

    // Agrupa ráfagas de eventos en una sola lectura
    private static void Schedule(int delayMs = DebounceMs)
    {
        CancellationTokenSource cts;
        lock (ScheduleLock)
        {
            _pending?.Cancel();
            _pending = cts = new CancellationTokenSource();
        }

        _ = Task.Delay(delayMs, cts.Token).ContinueWith(
            t => { if (!t.IsCanceled) _ = Refresh(); },
            TaskScheduler.Default);
    }

    // Se suscribe a los cambios de la sesión actual (y suelta la anterior)
    private static void Watch(GlobalSystemMediaTransportControlsSession? session)
    {
        if (ReferenceEquals(session, _watched)) return;

        if (_watched is not null)
        {
            try
            {
                _watched.MediaPropertiesChanged -= OnProperties;
                _watched.PlaybackInfoChanged -= OnPlayback;
            }
            catch { /* la sesión ya no existe */ }
        }

        _watched = session;
        if (session is not null)
        {
            session.MediaPropertiesChanged += OnProperties;
            session.PlaybackInfoChanged += OnPlayback;
        }
    }

    private static async Task Refresh()
    {
        if (_manager is null) return;
        await Gate.WaitAsync();
        try
        {
            var session = _manager.GetCurrentSession();
            Watch(session);

            if (session is null)
            {
                EmitNone();
                return;
            }

            var props = await session.TryGetMediaPropertiesAsync();
            var info = session.GetPlaybackInfo();

            var title = props.Title ?? "";
            var artist = props.Artist ?? "";
            var album = props.AlbumTitle ?? "";
            var app = CleanAppId(session.SourceAppUserModelId);

            // Sesiones sin datos útiles (p. ej. pestañas sin título) se tratan como "nada"
            if (title.Length == 0 && artist.Length == 0)
            {
                EmitNone();
                return;
            }

            // La portada solo se vuelve a leer cuando cambia la canción
            var key = $"{app}|{title}|{artist}|{album}";
            if (key != _trackKey)
            {
                _trackKey = key;
                _thumbnail = null;
                _thumbnailTries = 0;
            }
            if (_thumbnail is null && _thumbnailTries < MaxThumbnailTries && props.Thumbnail is not null)
            {
                _thumbnailTries++;
                _thumbnail = await ReadThumbnail(props.Thumbnail);
                // Sin portada todavía: se reintenta en un momento (antes lo hacía el sondeo)
                if (_thumbnail is null && _thumbnailTries < MaxThumbnailTries) Schedule(ThumbnailRetryMs);
            }

            var status = info.PlaybackStatus switch
            {
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => "playing",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => "paused",
                _ => "stopped",
            };
            var canPrevious = info.Controls.IsPreviousEnabled;
            var canNext = info.Controls.IsNextEnabled;

            var stateKey = $"{key}|{status}|{canPrevious}|{canNext}|{(_thumbnail is null ? 0 : 1)}";
            if (stateKey == _lastStateKey) return;
            _lastStateKey = stateKey;

            Emit(new
            {
                type = "media",
                state = new { title, artist, album, app, status, canPrevious, canNext, thumbnail = _thumbnail },
            });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Error al leer multimedia: {ex.Message}");
        }
        finally
        {
            Gate.Release();
        }
    }

    private static void EmitNone()
    {
        _trackKey = null;
        if (_lastStateKey == "none") return;
        _lastStateKey = "none";
        Emit(new { type = "media", state = (object?)null });
    }

    private static async Task<string?> ReadThumbnail(IRandomAccessStreamReference reference)
    {
        try
        {
            using var stream = await reference.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > MaxThumbnailBytes) return null;

            var reader = new DataReader(stream);
            await reader.LoadAsync((uint)stream.Size);
            var bytes = new byte[stream.Size];
            reader.ReadBytes(bytes);

            var type = string.IsNullOrEmpty(stream.ContentType) ? "image/jpeg" : stream.ContentType;
            return $"data:{type};base64,{Convert.ToBase64String(bytes)}";
        }
        catch
        {
            return null;
        }
    }

    /// "SpotifyAB.SpotifyMusic_xxx!Spotify" -> "Spotify" ; "chrome.exe" -> "chrome"
    private static string CleanAppId(string? id)
    {
        var s = id ?? "";
        var bang = s.IndexOf('!');
        if (bang >= 0) s = s[(bang + 1)..];
        if (s.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) s = s[..^4];
        return s;
    }

    private static void Emit(object payload) => Output.Emit(Source, payload);
}
