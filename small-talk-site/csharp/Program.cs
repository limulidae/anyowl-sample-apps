// A small chat site that has no AI. AnyOwl on each person's computer answers with that person's AI.
// Run it with `dotnet run` and open http://127.0.0.1:7793. For your own site, change the parts marked YOURS.
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Threading.Channels;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://127.0.0.1:" + (Environment.GetEnvironmentVariable("PORT") ?? "7793"));
builder.Logging.SetMinimumLevel(LogLevel.Warning);
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(1)); // Otherwise open connections would delay a restart.
var app = builder.Build();
var folder = app.Environment.ContentRootPath; // The folder of this file.

// YOURS: return the account of the user who is signed in. Here every user is the same person.
string Me(HttpContext http) => "me@example.com";

// YOURS: use a table in your database. Store only the SHA-256 of each token, with the account it belongs to.
var file = Path.Combine(folder, "tokens.json");
var tokens = File.Exists(file) ? JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(file))! : [];
var computers = tokens.ToDictionary(t => t.Key, t => new Computer(t.Key, t.Value));
void Save() => File.WriteAllText(file, JsonSerializer.Serialize(computers.ToDictionary(c => c.Key, c => c.Value.Account)));
string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

var codes = new Dictionary<string, (string Account, DateTime Until)>();
var refused = new HashSet<string>(); // The accounts that said no in AnyOwl
var questions = new Dictionary<string, Question>(); // The questions that have no answer yet, by id.
var door = new object(); // Lock this before you read or change any of these.

// ---- The requests of the page

app.Use(async (http, next) =>
{
    if (http.Request.Method == "POST") http.Request.ContentType = "application/json"; // Even if the sender gives another type.
    // Refuse requests that come from the pages of other sites.
    var from = http.Request.Headers["Sec-Fetch-Site"].ToString();
    if (http.Request.Method == "POST" && from is not ("" or "same-origin")) http.Response.StatusCode = 403;
    else await next();
});
app.UseRouting(); // This must come after the code above, so that it sees the new content type.
app.UseFileServer(new FileServerOptions { FileProvider = new PhysicalFileProvider(Path.GetFullPath("../page", folder)) });
app.UseWebSockets();

app.MapGet("/api/me", (HttpContext http) =>
{
    lock (door) return Results.Json(new { linked = computers.Values.Any(c => c.Account == Me(http)), refused = refused.Contains(Me(http)), status = Best(Me(http))?.Status?.DeepClone() });
});

app.MapPost("/api/link", (HttpContext http) =>
{
    var code = RandomNumberGenerator.GetString("ABCDEFGHJKMNPQRSTUVWXYZ23456789", 8);
    lock (door)
    {
        foreach (var old in codes.Where(c => c.Value.Until < DateTime.UtcNow)) codes.Remove(old.Key);
        codes[code] = (Me(http), DateTime.UtcNow.AddMinutes(10));
        refused.Remove(Me(http));
    }
    // YOURS: behind a proxy, write your public address here, as https://your.site/owl
    var site = $"{http.Request.Scheme}://{http.Request.Host}/owl";
    return Results.Json(new { code, site, open = $"anyowl://link?site={Uri.EscapeDataString(site)}&code={code}" });
});

app.MapPost("/api/ask", async (Ask ask, HttpContext http) =>
{
    if (string.IsNullOrEmpty(ask.Id) || string.IsNullOrEmpty(ask.Text)) return Results.BadRequest();
    var question = new Question(Me(http), ask with { Type = "ask", After = ask.After == "" ? null : ask.After });
    lock (door) if (!questions.TryAdd(ask.Id, question)) return Results.Conflict();
    using var watch = new Timer(_ => GiveUp(question), null, 0, 1000);
    http.Response.ContentType = "application/x-ndjson";
    var answered = false;
    Give(question.Account);
    try
    {
        await foreach (var e in question.Events.Reader.ReadAllAsync(http.RequestAborted))
        {
            answered = (string?)e["type"] is "done" or "error";
            await http.Response.WriteAsync(e.ToJsonString() + "\n");
            await http.Response.Body.FlushAsync();
        }
    }
    catch (OperationCanceledException) { } // The user closed the page.
    if (!answered) Stop(question);
    lock (door) questions.Remove(ask.Id);
    return Results.Empty;
});

// The user began to write. The AI's program is then open when the question comes.
app.MapPost("/api/soon", (Ask ask, HttpContext http) =>
{
    lock (door) _ = Best(Me(http))?.Line?.Say(ask with { Type = "soon", After = ask.After == "" ? null : ask.After });
    return Results.NoContent();
});

app.MapPost("/api/stop", (Ask ask, HttpContext http) =>
{
    lock (door) if (questions.TryGetValue(ask.Id ?? "", out var question) && question.Account == Me(http)) Stop(question);
    return Results.NoContent();
});

// ---- The WebSocket for the computers

app.Map("/owl", async (HttpContext http) =>
{
    if (!http.WebSockets.IsWebSocketRequest) { http.Response.StatusCode = 400; return; }
    using var socket = await http.WebSockets.AcceptWebSocketAsync();
    var line = new Line(socket);
    if (await Meet(line) is not { } computer) return;
    try { await Listen(computer, line); }
    finally
    {
        lock (door) if (computer.Line == line) (computer.Line, computer.Status, computer.Since) = (null, null, DateTime.UtcNow);
        Give(computer.Account); // Another computer of this person can take the questions that this one has not started.
    }
});

app.Run();

// Who is connecting? A code connects a new computer. A token comes from a computer we know. Anyone else is refused.
async Task<Computer?> Meet(Line line)
{
    var hello = await line.Hear(TimeSpan.FromSeconds(10));
    if ((string?)hello?["type"] != "hello") return null;
    Computer? computer = null;
    if ((string?)hello["code"] is { } code)
    {
        (string Account, DateTime Until) link;
        lock (door) codes.Remove(code, out link);
        if (link.Until > DateTime.UtcNow)
        {
            // YOURS: the name of your site, and what it uses the AI for.
            await line.Say(new { type = "who", app = "Small talk", account = link.Account, about = "A small chat" });
            var said = (string?)(await line.Hear(TimeSpan.FromMinutes(16)))?["type"];
            if (said == "no") lock (door) refused.Add(link.Account);
            if (said != "agree") return null;
            var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            computer = new Computer(Hash(token), link.Account);
            lock (door) { computers[computer.Hash] = computer; Save(); }
            await line.Say(new { type = "linked", token });
        }
    }
    else if ((string?)hello["token"] is { } token)
    {
        lock (door) computers.TryGetValue(Hash(token), out computer);
        if (computer != null)
        {
            line.Most = 32 * 1024 * 1024;
            await line.Say(new { type = "welcome" });
        }
    }
    if (computer == null) await line.Say(new { type = "refused" });
    else lock (door) (computer.Line, computer.Status, computer.Since) = (line, null, DateTime.UtcNow);
    return computer;
}

async Task Listen(Computer computer, Line line)
{
    // ASP.NET answers AnyOwl's pings but does not show them to us. So we send our own pings to check the connection.
    using var ping = new Timer(_ => _ = line.Say(new { type = "ping" }), null, 25_000, 25_000);
    while (await line.Hear(TimeSpan.FromSeconds(70)) is { } m)
    {
        if (computer.Line != line) return; // It has already connected again.
        var type = (string?)m["type"];
        if (type == "status")
        {
            lock (door)
            {
                computer.Status = m;
                foreach (var id in computer.Stops) _ = line.Say(new { type = "stop", id });
                computer.Stops.Clear();
            }
            Give(computer.Account);
        }
        else if (type == "bye") // The person disconnected this site.
        {
            lock (door) { computers.Remove(computer.Hash); Save(); }
            return;
        }
        // Accept each event once, and only from the computer that was asked. Pass on event types that we do not know, too.
        else lock (door)
            if ((string?)m["id"] is { } id && questions.TryGetValue(id, out var q) && q.Line == line && (int?)m["n"] > q.Seen)
            {
                q.Seen = (int)m["n"]!;
                q.Tell(m);
            }
    }
}

// The best computer: one that is ready if possible, and the one that connected last.
Computer? Best(string account) => computers.Values.Where(c => c.Account == account && c.Status != null)
    .OrderByDescending(c => (bool?)c.Status!["ready"]).ThenByDescending(c => c.Since).FirstOrDefault();

// Sends this account's questions that are not on a working connection: new ones, and those that lost their connection.
void Give(string account)
{
    lock (door) foreach (var q in questions.Values.Where(q => q.Account == account && !q.OnLine))
    {
        var computer = q.Seen > 0 ? q.Computer : Best(account); // After a computer has started to answer, the question stays with it.
        if (computer?.Status == null) continue;
        if (computer != q.Computer) q.Computer?.Stops.Add(q.Ask.Id);
        (q.Computer, q.Line) = (computer, computer.Line);
        _ = q.Line!.Say(q.Ask with { Seen = q.Seen > 0 ? q.Seen : null });
    }
}

void Stop(Question q)
{
    lock (door)
    {
        if (q.OnLine) { _ = q.Line!.Say(new { type = "stop", id = q.Ask.Id }); return; } // The question ends with the error `stopped`.
        q.Computer?.Stops.Add(q.Ask.Id); // The computer gets the stop when it is back.
        q.Fail("stopped", "The question was stopped.", "");
    }
}

// Laptops sleep and connections are lost. A computer that was connected a moment ago has 75 seconds to come back.
void GiveUp(Question q)
{
    lock (door)
        if (!computers.Values.Any(c => (q.Seen > 0 ? c == q.Computer : c.Account == q.Account)
            && (c.Line != null || DateTime.UtcNow - c.Since < TimeSpan.FromSeconds(75))))
            q.Fail("computer_off", "Your computer is not connected.", "Start AnyOwl on it, then ask again.");
}

// A question as it is sent. YOURS: add the fields you need, such as `system`, which says who the AI is on your site.
record Ask(string Id, string Text, string? After, int? Seen)
{
    public string Type { get; init; } = "ask";
    public bool Remember => true; // The next question can then continue this conversation, with `after`.
}

class Question(string account, Ask ask)
{
    public readonly string Account = account;
    public readonly Ask Ask = ask;
    public readonly Channel<JsonObject> Events = Channel.CreateUnbounded<JsonObject>(); // The events for the page.
    public Computer? Computer; // The computer that was asked,
    public Line? Line; // the connection,
    public int Seen; // and the number of the last event that arrived.
    public bool OnLine => Line != null && Line == Computer?.Line;

    public void Tell(JsonObject e)
    {
        Events.Writer.TryWrite(e);
        if ((string?)e["type"] is "done" or "error") Events.Writer.TryComplete();
    }

    public void Fail(string code, string message, string fix) => Tell(new JsonObject
        { ["type"] = "error", ["id"] = Ask.Id, ["n"] = Seen + 1, ["code"] = code, ["message"] = message, ["fix"] = fix });
}

class Computer(string hash, string account)
{
    public readonly string Hash = hash, Account = account;
    public readonly HashSet<string> Stops = []; // Questions to stop when the computer is back.
    public Line? Line; // Null while it is not connected.
    public JsonObject? Status; // The last status it sent, while it is connected.
    public DateTime Since = DateTime.UtcNow; // When it connected or disconnected.
}

// One WebSocket. Each message is one JSON object.
class Line(WebSocket socket)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    readonly SemaphoreSlim turn = new(1); // A WebSocket sends one message at a time.

    public int Most = 10_000; // The longest message allowed. Unknown callers may send only short messages.

    // Never fails. If the connection is lost, Hear reports it.
    public async Task Say(object message)
    {
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        await turn.WaitAsync();
        try { await socket.SendAsync(JsonSerializer.SerializeToUtf8Bytes(message, Json), WebSocketMessageType.Text, true, limit.Token); }
        catch (Exception) { socket.Abort(); }
        finally { turn.Release(); }
    }

    // Returns the next message. Returns null if the connection is closed or lost, or if nothing arrives for longer than `patience`.
    public async Task<JsonObject?> Hear(TimeSpan patience)
    {
        using var limit = new CancellationTokenSource();
        var whole = new MemoryStream();
        var part = new byte[16 * 1024];
        try
        {
            while (whole.Length < Most)
            {
                limit.CancelAfter(patience);
                var got = await socket.ReceiveAsync(part, limit.Token);
                if (got.MessageType == WebSocketMessageType.Close) break;
                whole.Write(part, 0, got.Count);
                if (got.EndOfMessage) return JsonNode.Parse(whole.ToArray()) as JsonObject;
            }
        }
        catch (Exception e) when (e is WebSocketException or OperationCanceledException or JsonException) { }
        return null;
    }
}
