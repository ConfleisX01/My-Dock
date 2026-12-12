using System.Text;
using System.Text.Json;

/// <summary>
/// Salida hacia Electron: una línea JSON por evento en stdout.
///
/// En modo "--all" (un solo proceso con todos los módulos) cada mensaje lleva además
/// "source": "notifications" | "media" | "window", para que Electron lo reparta.
/// Los módulos escriben desde hilos distintos, así que la escritura va protegida con un lock.
/// </summary>
internal static class Output
{
    private static readonly object Gate = new();

    /// true en modo "--all": añade el campo source a cada mensaje
    public static bool Tagged { get; set; }

    public static void Init() => Console.OutputEncoding = new UTF8Encoding(false);

    public static string Serialize(string source, object payload)
    {
        if (!Tagged) return JsonSerializer.Serialize(payload);

        var node = JsonSerializer.SerializeToNode(payload)!.AsObject();
        node["source"] = source;
        return node.ToJsonString();
    }

    public static void Emit(string source, object payload) => WriteLine(Serialize(source, payload));

    public static void WriteLine(string json)
    {
        lock (Gate)
        {
            Console.Out.WriteLine(json);
            Console.Out.Flush();
        }
    }
}
