// Summarizes a text file with the AI you already have, through AnyOwl on this computer.
// In this folder: dotnet run -- notes.txt
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

const string app = "Sum up"; // The name of your program. The person sees it when AnyOwl asks them.

Console.OutputEncoding = new UTF8Encoding(false);
using var http = new HttpClient(new SocketsHttpHandler { UseProxy = false }) { Timeout = Timeout.InfiniteTimeSpan };
var settings = OperatingSystem.IsWindows() ? Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData) : Folder("XDG_CONFIG_HOME", ".config");
var tokenFile = Path.Combine(settings, app, "anyowl.token");
try
{
    if (args.Length != 1) throw new Problem("Which file do you want to summarize?", "dotnet run -- notes.txt");
    var text = File.ReadAllText(args[0]);
    http.BaseAddress = new Uri("http://127.0.0.1:" + Port());
    var known = File.Exists(tokenFile);
    var token = known ? File.ReadAllText(tokenFile) : await Connect();
    try { await SumUp(text, token); }
    catch (Problem p) when (known && p.Code == "not_linked") { await SumUp(text, await Connect()); } // The person disconnected this program.
    return 0;
}
catch (Problem p) { Console.Error.WriteLine($"{p.Message} {p.Fix}"); }
catch (HttpRequestException) // There is no file with a port, or nothing answers at that port.
{
    Console.Error.WriteLine("AnyOwl is not running on this computer. Start it, then try again.");
}
catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Console.Error.WriteLine(e.Message); }
return 1;

// Asks for a summary and prints the text as it arrives.
async Task SumUp(string text, string token)
{
    var question = new { system = "Sum up the text you are given in three sentences, in its own language.", text, title = "Sum up " + Path.GetFileName(args[0]), stream = true };
    using var answer = await Send(HttpMethod.Post, "/v1/ask", question, token);
    using var lines = new StreamReader(await answer.Content.ReadAsStreamAsync());
    var shown = "";
    while (await lines.ReadLineAsync() is { } line)
    {
        var e = JsonNode.Parse(line)!;
        var words = (string?)e["text"] ?? "";
        switch ((string?)e["type"])
        {
            case "text":
                Console.Write(words);
                shown += words;
                break;
            case "done": // This text is the final answer. Usually it has already been shown.
                Console.WriteLine(words.StartsWith(shown, StringComparison.Ordinal) ? words[shown.Length..] : "\n\n" + words);
                return;
            case "error":
                throw new Problem(e);
        }
    }
    throw new Problem("AnyOwl stopped before the answer was complete.", "Try again.");
}

// Asks the person if this program may use their AI, and stores the token for the next time.
async Task<string> Connect()
{
    using var asked = await Send(HttpMethod.Post, "/v1/connect", new { app, about = "Sums up a text file" });
    var link = await Read(asked);
    Console.Error.WriteLine((bool)link["opened"]! ? "AnyOwl opened a page in your browser. Press Allow there." : $"Open the AnyOwl page and press Allow there: {link["open"]}");
    Console.Error.WriteLine($"The page shows the same four characters: {link["check"]}\n");
    while (true)
    {
        using var said = await Send(HttpMethod.Get, $"/v1/connect/{link["id"]}?wait=25");
        var answer = await Read(said);
        if ((string?)answer["status"] == "no") throw new Problem("You did not allow it.", "Run this again if you change your mind.");
        if ((string?)answer["token"] is not { } token) continue;
        Directory.CreateDirectory(Path.GetDirectoryName(tokenFile)!);
        var onlyMine = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows()) onlyMine.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        using var file = new StreamWriter(tokenFile, onlyMine);
        file.Write(token);
        return token;
    }
}

async Task<HttpResponseMessage> Send(HttpMethod method, string path, object? body = null, string? token = null)
{
    var request = new HttpRequestMessage(method, path);
    if (body != null) request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
    if (token != null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    var answer = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead); // Do not wait for the end of the response.
    return answer.IsSuccessStatusCode ? answer : throw new Problem(await Read(answer));
}

async Task<JsonNode> Read(HttpResponseMessage answer) => JsonNode.Parse(await answer.Content.ReadAsStringAsync())!;

// AnyOwl writes its port to a file while it runs. It is 7717, unless another program already used that port.
int Port()
{
    var file = Path.Combine(Folder("ANYOWL_HOME", ".anyowl"), "daemon.json");
    return File.Exists(file) ? (int)JsonNode.Parse(File.ReadAllText(file))!["port"]! : throw new HttpRequestException();
}

// The folder that the variable names, or this one in the person's home folder.
string Folder(string variable, string name) => Environment.GetEnvironmentVariable(variable) is { Length: > 0 } set ? set
    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), name);

// What went wrong and what to do next. Both can be shown to the person.
class Problem(string message, string? fix, string? code = null) : Exception(message)
{
    public Problem(JsonNode e) : this((string?)e["message"] ?? "Something went wrong.", (string?)e["fix"], (string?)e["code"]) { }
    public string? Fix => fix;
    public string? Code => code;
}
