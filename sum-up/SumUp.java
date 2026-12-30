// Summarizes a text file with the AI you already have, through AnyOwl on this computer: java SumUp.java notes.txt
// Needs only Java 21. For your own program, change APP, ABOUT and `question`.

import java.io.*;
import java.math.BigDecimal;
import java.net.*;
import java.net.http.*;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.stream.Collectors.joining;

public class SumUp {
    static final String APP = "Sum up", ABOUT = "Sums up a text file";

    static final Path HOME = Path.of(System.getProperty("user.home"));
    static final Path OWL = folder("ANYOWL_HOME", HOME.resolve(".anyowl"));
    static final Path TOKEN = folder("APPDATA", folder("XDG_CONFIG_HOME", HOME.resolve(".config"))).resolve(APP).resolve("anyowl.token");

    static final HttpClient http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).version(HttpClient.Version.HTTP_1_1).build();
    static final PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, UTF_8);
    static final PrintStream err = new PrintStream(new FileOutputStream(FileDescriptor.err), true, UTF_8);

    /** What happened and what to do next, in words for the person. */
    static class Trouble extends IOException {
        final Object code;

        Trouble(Object code, Object message, Object fix) {
            super(message + " " + fix);
            this.code = code;
        }
    }

    public static void main(String[] args) throws InterruptedException {
        try {
            if (args.length != 1) throw new Trouble("", "Which file?", "java SumUp.java notes.txt");
            String question = "{\"stream\": true, \"system\": \"Sum up the text in at most three sentences, in its own language.\", "
                + "\"text\": " + quoted(Files.readString(Path.of(args[0]))) + "}";
            if (!Files.exists(TOKEN)) connect();
            try {
                ask(question);
            } catch (Trouble trouble) {
                if (!trouble.code.equals("not_linked")) throw trouble;
                connect(); // The person disconnected this app. Ask if they want to connect it again.
                ask(question);
            }
        } catch (IOException e) {
            err.println(e instanceof Trouble ? e.getMessage() : e instanceof ConnectException
                ? "AnyOwl is not running on this computer. Start it and try again." : "This did not work: " + e);
            System.exit(1);
        }
    }

    /** Asks the person once if this app may use their AI, and stores the token. */
    static void connect() throws IOException, InterruptedException {
        Files.deleteIfExists(TOKEN);
        var asked = call("POST", "/v1/connect", "{\"app\": " + quoted(APP) + ", \"about\": " + quoted(ABOUT) + "}");
        err.println("AnyOwl asks if \"" + APP + "\" may use your AI. Press Allow if it shows the same characters: " + asked.get("check"));
        err.println((asked.get("opened").equals(true) ? "The AnyOwl page is open in your browser: " : "Please open the AnyOwl page: ") + asked.get("open"));
        Map<String, Object> answer;
        do answer = call("GET", "/v1/connect/" + asked.get("id") + "?wait=25", "");
        while (answer.get("status").equals("waiting"));
        if (!answer.get("status").equals("yes")) throw new Trouble("", "You did not allow it, so nothing was asked.", "");
        Files.createDirectories(TOKEN.getParent());
        // Only the owner can read this file from the start. On Windows, the folder already ensures that.
        if (FileSystems.getDefault().supportedFileAttributeViews().contains("posix"))
            Files.createFile(TOKEN, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
        Files.writeString(TOKEN, (String) answer.get("token"));
    }

    /** Asks the question, and prints the text as it arrives. */
    static void ask(String question) throws IOException, InterruptedException {
        var shown = new StringBuilder();
        try (var events = send("POST", "/v1/ask", question)) {
            for (String line; (line = events.readLine()) != null; ) {
                var event = json(line);
                String text = (String) event.getOrDefault("text", "");
                if (event.get("type").equals("text")) {
                    out.print(text);
                    shown.append(text);
                }
                if (event.get("type").equals("done")) { // This text is the final answer. Usually it has already been shown.
                    boolean same = text.strip().equals(shown.toString().strip());
                    out.println(same ? "" : shown.isEmpty() ? text : "\n\n" + text);
                    return;
                }
            }
        }
        throw new Trouble("", "AnyOwl stopped before the answer was complete.", "Try again.");
    }

    static Map<String, Object> call(String method, String path, String body) throws IOException, InterruptedException {
        return json(send(method, path, body).lines().collect(joining()));
    }

    static BufferedReader send(String method, String path, String body) throws IOException, InterruptedException {
        Path daemon = OWL.resolve("daemon.json"); // This file contains the port of AnyOwl.
        if (!Files.exists(daemon)) throw new ConnectException();
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + json(Files.readString(daemon)).get("port") + path))
            .method(method, BodyPublishers.ofString(body));
        if (Files.exists(TOKEN)) request.header("Authorization", "Bearer " + Files.readString(TOKEN).strip());
        return new BufferedReader(new InputStreamReader(http.send(request.build(), BodyHandlers.ofInputStream()).body(), UTF_8));
    }

    static Path folder(String variable, Path otherwise) {
        String path = System.getenv(variable);
        return path == null || path.isEmpty() ? otherwise : Path.of(path);
    }

    // ---- A small JSON parser. In your own program, use a library.

    static String quoted(String text) {
        return text.chars().mapToObj(c -> c == '"' || c == '\\' ? "\\" + (char) c : c < ' ' ? String.format("\\u%04x", c)
            : String.valueOf((char) c)).collect(joining("", "\"", "\""));
    }

    /** Reads an object. If it is an error, it is thrown. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> json(String text) throws IOException {
        var map = (Map<String, Object>) new Json(text).value();
        if ("error".equals(map.get("type"))) throw new Trouble(map.get("code"), map.get("message"), map.get("fix"));
        return map;
    }

    static class Json {
        final String s;
        int at;

        Json(String s) { this.s = s; }

        Object value() {
            if (next('"')) return string();
            if (next('{')) {
                var map = new LinkedHashMap<String, Object>();
                while (!next('}')) {
                    if (!map.isEmpty()) need(',');
                    need('"');
                    String name = string();
                    need(':');
                    map.put(name, value());
                }
                return map;
            }
            if (next('[')) {
                var list = new ArrayList<Object>();
                while (!next(']')) {
                    if (!list.isEmpty()) need(',');
                    list.add(value());
                }
                return list;
            }
            int from = at;
            while (at < s.length() && ",]} \t\r\n".indexOf(s.charAt(at)) < 0) at++;
            String word = s.substring(from, at);
            return switch (word) {
                case "true", "false" -> word.equals("true");
                case "null" -> null;
                default -> new BigDecimal(word);
            };
        }

        /** Skips spaces. If the next character is this one, moves past it. */
        boolean next(char wanted) {
            while (" \t\r\n".indexOf(s.charAt(at)) >= 0) at++;
            if (s.charAt(at) != wanted) return false;
            at++;
            return true;
        }

        void need(char wanted) { if (!next(wanted)) throw new IllegalArgumentException(wanted + " is missing"); }

        String string() {
            var text = new StringBuilder();
            for (char c; (c = s.charAt(at++)) != '"'; text.append(c)) if (c == '\\') {
                c = s.charAt(at++);
                int control = "bfnrt".indexOf(c);
                if (control >= 0) c = "\b\f\n\r\t".charAt(control);
                if (c == 'u') c = (char) Integer.parseInt(s.substring(at, at += 4), 16);
            }
            return text.toString();
        }
    }
}
