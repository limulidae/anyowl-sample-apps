// A small chat site. The answers come from the AI that each user already has. Needs only Java 21: java Server.java
//
// The parts, from the top: what to change for your own site, what the page needs, asking a question, the WebSocket that AnyOwl
// connects to (/owl), and at the end the HTTP and JSON code that a framework would do for you.

import java.io.*;
import java.math.BigDecimal;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Stream;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.stream.Collectors.joining;

public class Server {
    static final int PORT = Integer.parseInt(System.getenv().getOrDefault("PORT", "7792"));

    // For your own site: change its public address (wss://your.site/owl), its name, and who the AI is.
    static final String DOOR = "ws://127.0.0.1:" + PORT + "/owl";
    static final String NAME = "Small talk", ABOUT = "A small chat";
    static final String SYSTEM = "You are good company in a small chat. Answer briefly, in the language you are spoken to.";

    // For your own site: return the user who is signed in. Here every user is the same person.
    static String me(Request request) { return "me@example.com"; }

    // For your own site: use a table in your database. Here it is a file with one line for each connected computer: the SHA-256
    // of its token, and the account. The token itself is never stored.
    static final Path TOKENS = Path.of("tokens.txt");
    static final Map<String, Computer> computers = new ConcurrentHashMap<>();

    static synchronized void save() throws IOException {
        Files.write(TOKENS, computers.entrySet().stream().map(e -> e.getKey() + " " + e.getValue().account).toList());
    }

    /** A computer that is connected to this site. It stays in the list when its connection is lost, because it soon connects again. */
    static class Computer {
        final String account;
        volatile Line line;
        volatile long lastHere = System.currentTimeMillis();

        Computer(String account) { this.account = account; }

        boolean connected() { return line != null && line.open() && line.status != null; }

        /** Laptops sleep and connections are lost. The site treats a computer as off only after 75 seconds. */
        boolean mayComeBack() { return System.currentTimeMillis() - lastHere < 75_000; }
    }

    /** A question that is being answered. Events from the computer, and a request to stop, arrive in the inbox. */
    static class Question {
        final BlockingQueue<Map<String, Object>> inbox = new LinkedBlockingQueue<>();
        volatile Computer computer;
    }

    record Code(String account, long until) {}

    static final Map<String, Object> STOP = Map.of();
    static final Map<String, Code> codes = new ConcurrentHashMap<>();
    static final Set<String> refused = ConcurrentHashMap.newKeySet(); // The accounts that said no in AnyOwl
    static final Map<String, Question> questions = new ConcurrentHashMap<>(); // By account and id, so that nobody can reach another person's question.
    static final SecureRandom random = new SecureRandom();

    public static void main(String[] args) throws IOException {
        if (Files.exists(TOKENS)) for (String line : Files.readAllLines(TOKENS)) {
            String[] part = line.split(" ", 2);
            computers.put(part[0], new Computer(part[1]));
        }
        try (var server = new ServerSocket(PORT, 50, InetAddress.getByName("127.0.0.1"))) {
            System.out.println("Small talk is at http://127.0.0.1:" + PORT);
            while (true) {
                Socket socket = server.accept();
                Thread.startVirtualThread(() -> serve(socket));
            }
        }
    }

    // ---- What the page needs

    static void serve(Socket socket) {
        try (socket) {
            socket.setSoTimeout(10_000);
            var in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
            var out = socket.getOutputStream();
            Request request = Request.read(in);
            String account = me(request), from = request.headers.getOrDefault("sec-fetch-site", "none");
            if (request.method.equals("POST") && !Set.of("same-origin", "none").contains(from)) {
                reply(out, "403 Forbidden", "text/plain", "Requests from other sites are not allowed.");
                return;
            }
            switch (request.method + " " + request.path) {
                case "GET /" -> page(out, "index.html", "text/html");
                case "GET /chat.css" -> page(out, "chat.css", "text/css");
                case "GET /chat.js" -> page(out, "chat.js", "text/javascript");
                case "GET /owl" -> new Line(socket, in, out).run(request.headers.get("sec-websocket-key"));
                case "GET /api/me" -> {
                    Computer computer = newest(account);
                    reply(out, "200 OK", "application/json", Json.write(object("linked", computersOf(account).findAny().isPresent(),
                        "refused", refused.contains(account), "status", computer == null ? null : computer.line.status)));
                }
                case "POST /api/link" -> {
                    String code = newCode(account);
                    String open = "anyowl://link?site=" + URLEncoder.encode(DOOR, UTF_8) + "&code=" + code;
                    reply(out, "200 OK", "application/json", Json.write(object("code", code, "site", DOOR, "open", open)));
                }
                case "POST /api/soon" -> { // The user began to write. The AI's program is then open when the question comes.
                    Computer computer = newest(account);
                    if (computer != null) computer.line.say(object("type", "soon", "system", SYSTEM, "remember", true, "after", text(Json.read(request.body), "after")));
                    reply(out, "204 No Content", "text/plain", "");
                }
                case "POST /api/ask" -> ask(account, Json.read(request.body), socket);
                case "POST /api/stop" -> {
                    Question question = questions.get(account + " " + text(Json.read(request.body), "id"));
                    if (question != null) question.inbox.add(STOP);
                    reply(out, "204 No Content", "text/plain", "");
                }
                default -> reply(out, "404 Not Found", "text/plain", "This page does not exist.");
            }
        } catch (IOException | InterruptedException e) {
            // The caller is gone, or did not send valid HTTP. Just close the connection.
        }
    }

    static void page(OutputStream out, String file, String type) throws IOException {
        reply(out, "200 OK", type + "; charset=utf-8", Files.readString(Path.of("../page", file)));
    }

    static Stream<Computer> computersOf(String account) {
        return computers.values().stream().filter(c -> c.account.equals(account));
    }

    /** The computer to ask: the one that connected last. A computer that is ready comes before one that is not. */
    static Computer newest(String account) {
        return computersOf(account).filter(Computer::connected)
            .max(Comparator.comparing((Computer c) -> c.line.status.get("ready") == Boolean.TRUE).thenComparing(c -> c.lastHere))
            .orElse(null);
    }

    /** A code works once, for ten minutes. */
    static String newCode(String account) {
        long now = System.currentTimeMillis();
        codes.values().removeIf(c -> c.until < now);
        String code = random.ints(8, 0, 31).mapToObj(i -> "ABCDEFGHJKMNPQRSTUVWXYZ23456789".substring(i, i + 1)).collect(joining());
        codes.put(code, new Code(account, now + 600_000));
        refused.remove(account);
        return code;
    }

    // ---- Asking

    /** Asks the question and passes on each event as it happens. If the connection is lost, continues on the next one. */
    static void ask(String account, Map<String, Object> body, Socket browser) throws IOException, InterruptedException {
        String id = text(body, "id"), key = account + " " + id;
        // `remember` keeps the conversation: the answer contains a `conversation`, and the page sends it back as `after`.
        var ask = object("type", "ask", "id", id, "text", text(body, "text"), "system", SYSTEM, "remember", true,
            "after", text(body, "after"));
        var stop = object("type", "stop", "id", id);
        var question = new Question();
        if (id.isEmpty() || questions.putIfAbsent(key, question) != null) {
            reply(browser.getOutputStream(), "400 Bad Request", "text/plain", "Every question needs its own id.");
            return;
        }
        browser.setSoTimeout(0);
        Thread.startVirtualThread(() -> { // The browser sends nothing more. This read ends when the browser is gone. Then nobody needs the answer.
            try {
                browser.getInputStream().transferTo(OutputStream.nullOutputStream());
            } catch (IOException e) { /* The browser is gone too. */ }
            question.inbox.add(STOP);
        });
        try {
            reply(browser.getOutputStream(), "200 OK", "application/x-ndjson; charset=utf-8", "");
            boolean stopping = false;
            int seen = 0;
            for (Line line = null; ; ) {
                if (line == null || !line.open()) {
                    // A question stays with the computer that got it, because that computer may already have the answer.
                    Computer computer = question.computer != null ? question.computer : newest(account);
                    if (computer != null && computer.connected()) {
                        question.computer = computer;
                        line = computer.line;
                        if (seen > 0) ask.put("seen", seen);
                        line.say(ask);
                        if (stopping) line.say(stop);
                    } else if (computer != null ? !computer.mayComeBack() : computersOf(account).noneMatch(Computer::mayComeBack)) {
                        tell(browser, trouble(ask, "computer_off"));
                        return;
                    }
                }
                Map<String, Object> event = question.inbox.poll(200, TimeUnit.MILLISECONDS);
                if (event == STOP && !stopping) {
                    stopping = true;
                    if (line != null && line.open()) line.say(stop); // The last event then says that the question was stopped.
                    else {
                        tell(browser, trouble(ask, "stopped"));
                        browser.close();
                        if (line == null) return; // Otherwise the computer is still working on it, and gets the stop when it is back.
                    }
                } else if (event != null && event != STOP) {
                    boolean last = Set.of("done", "error").contains(text(event, "type"));
                    int n = event.get("n") instanceof Number number ? number.intValue() : 0;
                    if (n <= seen && !last) continue; // This event came twice, before and after a lost connection.
                    seen = n;
                    tell(browser, event);
                    if (last) return;
                }
            }
        } finally {
            questions.remove(key);
        }
    }

    static void tell(Socket browser, Map<String, Object> event) {
        try {
            browser.getOutputStream().write((Json.write(event) + "\n").getBytes(UTF_8));
        } catch (IOException e) {
            // The browser is gone. Stop the question and wait for its end.
        }
    }

    /** The errors of the site itself, when no computer can answer: what happened and what to do. */
    static final Map<String, List<String>> TROUBLES = Map.of(
        "computer_off", List.of("Your computer is not connected.", "Make sure that it is on and that AnyOwl is running. Then ask again."),
        "stopped", List.of("The question was stopped.", ""));

    static Map<String, Object> trouble(Map<String, Object> ask, String code) {
        return object("type", "error", "id", ask.get("id"), "code", code,
            "message", TROUBLES.get(code).get(0), "fix", TROUBLES.get(code).get(1));
    }

    // ---- The WebSocket that AnyOwl on a user's computer connects to

    static class Line {
        final Socket socket;
        final DataInputStream in;
        final OutputStream out;
        final ReentrantLock writing = new ReentrantLock();
        volatile Map<String, Object> status; // Which AIs it has, and if they are ready. Null until the first status arrives.

        Line(Socket socket, DataInputStream in, OutputStream out) { this.socket = socket; this.in = in; this.out = out; }

        boolean open() { return !socket.isClosed(); }

        void run(String key) throws IOException {
            if (key == null) {
                reply(out, "426 Upgrade Required", "text/plain", "This address is for AnyOwl.");
                return;
            }
            String accept = Base64.getEncoder().encodeToString(hash("SHA-1", key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
            out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(UTF_8));
            Map<String, Object> hello = hear();
            socket.setSoTimeout(70_000); // AnyOwl sends a ping every 25 seconds. If nothing arrives for 70 seconds, the connection is lost.
            if (!text(hello, "type").equals("hello")) return;
            if (hello.containsKey("code")) link(text(hello, "code").toUpperCase()); else welcome(sha256(text(hello, "token")));
            send(8, new byte[0]);
        }

        /** The first time, with the code that the page showed. */
        void link(String shown) throws IOException {
            Code code = codes.remove(shown);
            if (code == null || code.until < System.currentTimeMillis()) {
                say(object("type", "refused"));
                return;
            }
            say(object("type", "who", "app", NAME, "about", ABOUT, "account", code.account));
            if (!text(hear(), "type").equals("agree")) { // The person said no.
                refused.add(code.account);
                return;
            }
            byte[] secret = new byte[32];
            random.nextBytes(secret);
            String token = HexFormat.of().formatHex(secret);
            computers.put(sha256(token), new Computer(code.account));
            save();
            say(object("type", "linked", "token", token)); // The computer connects again with this token.
        }

        /** Every time after that. */
        void welcome(String token) throws IOException {
            Computer computer = computers.get(token);
            if (computer == null) {
                say(object("type", "refused"));
                return;
            }
            Line before = computer.line;
            computer.line = this;
            computer.lastHere = System.currentTimeMillis();
            if (before != null) before.socket.close();
            say(object("type", "welcome"));
            try {
                while (true) {
                    Map<String, Object> message = hear();
                    if (text(message, "type").equals("status")) status = message;
                    if (text(message, "type").equals("bye")) {
                        computers.remove(token);
                        save();
                        return;
                    }
                    // A message with an id is about a question. Accept it only from the computer that was asked.
                    Question question = questions.get(computer.account + " " + text(message, "id"));
                    if (question != null && question.computer == computer) question.inbox.add(message);
                }
            } finally {
                computer.lastHere = computers.containsKey(token) ? System.currentTimeMillis() : 0; // After the person disconnects it, it never comes back.
                socket.close();
            }
        }

        void say(Map<String, Object> message) {
            try {
                send(1, Json.write(message).getBytes(UTF_8));
            } catch (IOException e) {
                // The connection is lost. hear() notices this too, and the questions continue on the next connection.
            }
        }

        /** Sends a WebSocket frame: 1 is text, 8 is close, 10 is the answer to a ping. */
        void send(int kind, byte[] data) throws IOException {
            var bytes = new ByteArrayOutputStream();
            var frame = new DataOutputStream(bytes);
            frame.write(128 | kind);
            frame.write(data.length < 126 ? data.length : data.length < 65536 ? 126 : 127);
            if (data.length >= 65536) frame.writeLong(data.length); else if (data.length >= 126) frame.writeShort(data.length);
            frame.write(data);
            writing.lock();
            try { bytes.writeTo(out); } finally { writing.unlock(); }
        }

        /** Waits for the next message, which can have several frames. Answers pings while it waits. */
        Map<String, Object> hear() throws IOException {
            for (var message = new ByteArrayOutputStream(); ; ) {
                int first = in.readUnsignedByte(), second = in.readUnsignedByte(), kind = first & 15, size = second & 127;
                long length = size == 126 ? in.readUnsignedShort() : size == 127 ? in.readLong() : size;
                if (second < 128 || length < 0 || message.size() + length > 32 << 20) throw new IOException("Not AnyOwl");
                byte[] mask = in.readNBytes(4), data = in.readNBytes((int) length);
                if (data.length < length) throw new EOFException();
                for (int i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
                if (kind == 8) {
                    send(8, data);
                    throw new EOFException();
                }
                if (kind == 9) send(10, data);
                if (kind < 2) message.write(data);
                if (kind < 2 && first >= 128) return Json.read(message.toByteArray());
            }
        }
    }

    static byte[] hash(String how, String text) {
        try {
            return MessageDigest.getInstance(how).digest(text.getBytes(UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static String sha256(String token) { return HexFormat.of().formatHex(hash("SHA-256", token)); }

    // ---- HTTP. A framework would do this for you

    record Request(String method, String path, Map<String, String> headers, byte[] body) {
        static Request read(InputStream in) throws IOException {
            String[] first = line(in).split("[ ?]");
            var headers = new HashMap<String, String>();
            for (String line; !(line = line(in)).isEmpty(); ) {
                String[] part = line.split(":", 2);
                if (part.length < 2 || headers.size() > 100) throw new IOException("Not HTTP");
                headers.put(part[0].toLowerCase(), part[1].strip());
            }
            String length = headers.getOrDefault("content-length", "0");
            if (first.length < 3 || !length.matches("\\d{1,6}")) throw new IOException("Not HTTP, or too long");
            return new Request(first[0], first[1], headers, in.readNBytes(Integer.parseInt(length)));
        }

        static String line(InputStream in) throws IOException {
            var line = new ByteArrayOutputStream();
            for (int b; (b = in.read()) != '\n'; line.write(b)) if (b < 0 || line.size() > 8000) throw new IOException("Not HTTP");
            return line.toString(UTF_8).strip();
        }
    }

    static void reply(OutputStream out, String status, String type, String body) throws IOException {
        out.write(("HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
            + body).getBytes(UTF_8));
    }

    // ---- JSON: objects are maps, arrays are lists, numbers are BigDecimal. In your own site, use a library.

    /** Makes an object. The arguments are a name, its value, the next name, its value, and so on. */
    static Map<String, Object> object(Object... pairs) {
        var map = new LinkedHashMap<String, Object>();
        for (int i = 0; i < pairs.length; i += 2) map.put((String) pairs[i], pairs[i + 1]);
        return map;
    }

    /** The text with this name, or "" if there is none. */
    static String text(Map<String, Object> map, String name) { return map.get(name) instanceof String text ? text : ""; }

    static class Json {
        final String s;
        int at;

        Json(String s) { this.s = s; }

        @SuppressWarnings("unchecked")
        static Map<String, Object> read(byte[] bytes) throws IOException {
            try {
                return (Map<String, Object>) new Json(new String(bytes, UTF_8)).value();
            } catch (RuntimeException | StackOverflowError e) {
                throw new IOException("Not a JSON object", e);
            }
        }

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

        static String write(Object value) {
            if (value instanceof Map<?, ?> map) return map.entrySet().stream()
                .map(e -> write(e.getKey()) + ":" + write(e.getValue())).collect(joining(",", "{", "}"));
            if (value instanceof List<?> list) return list.stream().map(Json::write).collect(joining(",", "[", "]"));
            if (!(value instanceof String text)) return String.valueOf(value);
            return text.chars().mapToObj(c -> c == '"' || c == '\\' ? "\\" + (char) c : c < ' ' ? String.format("\\u%04x", c)
                : String.valueOf((char) c)).collect(joining("", "\"", "\""));
        }
    }
}
