// Helper nativo de My Dock. Electron lo lanza con "--all": un solo proceso (un solo runtime de .NET)
// con todos los módulos funcionando a la vez:
//
//   notifications  lee el centro de notificaciones de Windows      (NotificationsMode.cs)
//   media          lo que se reproduce y sus controles             (MediaMode.cs)
//   window         la ventana activa, para colocar el dock         (WindowMode.cs)
//   apps           apps instaladas e iconos, para la barra de apps (AppsMode.cs)
//   clipboard      avisa de los cambios del portapapeles y pega    (ClipboardMode.cs)
//
// Protocolo: una línea JSON por evento en stdout. En "--all" cada mensaje lleva "source" con el
// módulo; las órdenes por stdin llevan el módulo delante:  "media toggle", "notifications remove 12",
// "window below <dock> <otra>". Si stdin se cierra (Electron se cerró), el helper termina.
//
// Los modos sueltos siguen disponibles para depurar un módulo aislado, sin "source" ni prefijo:
//   (sin argumentos) = notificaciones · --media · --window · --apps · --clipboard
// Códigos de salida del modo suelto: 2 = permiso denegado, 3 = error al iniciar.
// En "--all" un módulo que falla avisa con su status y los demás siguen funcionando.

Output.Init();

var mode = args.Contains("--all") ? "all"
    : args.Contains("--media") ? "media"
    : args.Contains("--window") ? "window"
    : args.Contains("--apps") ? "apps"
    : args.Contains("--clipboard") ? "clipboard"
    : "notifications";
Output.Tagged = mode == "all";

var exit = new CancellationTokenSource();

_ = Task.Run(async () =>
{
    try
    {
        string? line;
        while ((line = await Console.In.ReadLineAsync()) is not null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;

            if (mode != "all")
            {
                Dispatch(mode, line);
                continue;
            }

            var parts = line.Split(' ', 2);
            if (parts.Length == 2) Dispatch(parts[0], parts[1]);
        }
    }
    catch { }
    // El dock se cerró (o murió): si había ocultado la barra de tareas de Windows, vuelve
    TaskbarGuard.Restore();
    exit.Cancel();
});

switch (mode)
{
    case "media":
        return await MediaMode.Run(exit.Token);

    case "window":
        return WindowMode.Run(exit.Token);

    case "notifications":
        return await NotificationsMode.Run(exit.Token);

    case "apps":
        await AppsMode.Run(exit.Token);
        return 0;

    case "clipboard":
        return await ClipboardMode.Run(exit.Token);
}

// --all: la ventana activa necesita un hilo con su propio bucle de mensajes;
// notificaciones y multimedia son asíncronos y comparten el pool de hilos.
var windowThread = new Thread(() =>
{
    try { WindowMode.Run(exit.Token); }
    catch (Exception ex) { Output.Emit("window", new { type = "status", status = "error", message = ex.Message }); }
})
{ IsBackground = true, Name = "window-hooks" };
windowThread.Start();

await Task.WhenAll(
    Guard("notifications", () => NotificationsMode.Run(exit.Token)),
    Guard("media", () => MediaMode.Run(exit.Token)),
    Guard("apps", async () => { await AppsMode.Run(exit.Token); return 0; }),
    Guard("clipboard", () => ClipboardMode.Run(exit.Token)));

// Un módulo que termina pronto (p. ej. sin permiso) no debe cerrar el proceso: se espera a stdin
try { await Task.Delay(Timeout.Infinite, exit.Token); } catch (OperationCanceledException) { }
windowThread.Join(TimeSpan.FromSeconds(1));
return 0;

static void Dispatch(string module, string command)
{
    switch (module)
    {
        case "notifications": NotificationsMode.HandleCommand(command); break;
        case "media": MediaMode.HandleCommand(command); break;
        case "window": WindowMode.HandleCommand(command); break;
        case "apps": AppsMode.HandleCommand(command); break;
        case "clipboard": ClipboardMode.HandleCommand(command); break;
        case "taskbar": TaskbarGuard.HandleCommand(command); break;
    }
}

// Un fallo inesperado en un módulo se avisa y no tumba a los demás
static async Task Guard(string module, Func<Task<int>> run)
{
    try { await run(); }
    catch (Exception ex) { Output.Emit(module, new { type = "status", status = "error", message = ex.Message }); }
}
