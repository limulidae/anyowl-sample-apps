<?php
// A small chat site that has no AI. Each user's own AI answers, through AnyOwl on their computer.
// Needs only PHP 8.1 or later. It is one process that keeps running: php server.php
//
// For your own site, change APP and account(), and store the tokens in your database instead of tokens.json. Put your web server
// in front for https, let it forward /owl as a WebSocket, and set DOOR to the public address: https://your.site/owl
declare(strict_types=1);

const APP = 'Small talk';
const TOKENS = __DIR__ . '/tokens.json';
const PAGES = __DIR__ . '/../page/';
const TYPES = ['html' => 'text/html', 'js' => 'text/javascript', 'css' => 'text/css'];
const OFFLINE = ['type' => 'error', 'code' => 'computer_off', 'message' => 'Your computer is not connected.',
    'fix' => 'Start AnyOwl on it, then try again.'];

/** The user who asks. Here every user is the same person. On your site: the user who is signed in, from the cookie in $headers. */
function account(array $headers): string {
    return 'me@example.com';
}

/** The text in a field of data that came from outside, or '' if there is none. */
function field(?object $from, string $name): string {
    return is_string($from->$name ?? null) ? $from->$name : '';
}

/** Reads a JSON object. Returns null if it is anything else, or not valid UTF-8. */
function read(string $json): ?object {
    $value = json_decode($json, null, 100);
    return is_object($value) ? $value : null;
}

function json(array|object $value): string {
    return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

final class Question {
    public ?Connection $line = null; // The connection it was sent on; null while that connection is lost
    public string $computer = '';    // The computer that got the question
    public int $seen = 0;            // The number of the last event that arrived
    public bool $stopped = false;

    public function __construct(public string $account, public array $ask, public ?Connection $browser) {}
}

final class Site {
    private array $connections = [];
    private array $codes = [];      // code => [account, valid until]
    private array $refused = [];    // account => true, after the person said no in AnyOwl
    private array $tokens = [];     // SHA-256 of a token => account
    private array $computers = [];  // SHA-256 of a token => its connection. The one that connected last is at the end.
    private array $questions = [];  // "account id" => Question, until it is answered
    private array $lastHere = [];   // account => when a computer of theirs was last connected

    public function __construct(private string $door, private int $started) {
        $this->tokens = is_file(TOKENS) ? json_decode(file_get_contents(TOKENS), true) : [];
    }

    // The requests of the page

    private function answer(Connection $c, string $what, array $headers, ?object $sent): void {
        $account = account($headers);
        $page = PAGES . ($what === 'GET /' ? 'index.html' : basename($what));
        if (!str_starts_with($what, 'GET ') && ($headers['sec-fetch-site'] ?? 'same-origin') !== 'same-origin') {
            $c->reply(403); // The request comes from the page of another website.
        } elseif ($what === 'GET /api/me') {
            $me = ['linked' => in_array($account, $this->tokens, true), 'refused' => isset($this->refused[$account]), 'status' => $this->computerOf($account)?->status];
            $c->reply(200, 'application/json', json($me));
        } elseif ($what === 'POST /api/link') {
            $code = strtoupper(bin2hex(random_bytes(6)));
            $this->codes = array_filter($this->codes, fn($known) => $known[1] > time()) + [$code => [$account, time() + 600]];
            unset($this->refused[$account]);
            $open = 'anyowl://link?site=' . rawurlencode($this->door) . "&code=$code";
            $c->reply(200, 'application/json', json(['code' => $code, 'site' => $this->door, 'open' => $open]));
        } elseif ($what === 'POST /api/soon') { // The user began to write. The AI's program is then open when the question comes.
            $this->computerOf($account)?->say(['type' => 'soon'] + $this->settings(field($sent, 'after')));
            $c->reply(204);
        } elseif ($what === 'POST /api/ask') {
            $this->ask($c, $account, $sent);
        } elseif ($what === 'POST /api/stop') {
            $q = $this->questions["$account " . field($sent, 'id')] ?? null;
            $q && $this->stop($q);
            $c->reply(204);
        } elseif (str_starts_with($what, 'GET ') && is_file($page)) {
            $c->reply(200, TYPES[pathinfo($page, PATHINFO_EXTENSION)] ?? 'text/plain', file_get_contents($page));
        } else {
            $c->reply(404);
        }
    }

    /** Add other fields of a question here: system, schema, web and so on. */
    private function settings(string $after): array {
        return ['remember' => true] + ($after === '' ? [] : ['after' => $after]);
    }

    private function ask(Connection $c, string $account, ?object $sent): void {
        [$id, $text, $after] = [field($sent, 'id'), trim(field($sent, 'text')), field($sent, 'after')];
        // The page allows 20,000 characters, which are at most 60,000 bytes.
        if (!preg_match('/^[\w.:-]{1,80}$/D', $id) || $text === '' || strlen($text) > 60_000 || isset($this->questions["$account $id"])) {
            $c->reply(400);
            return;
        }
        $c->out = "HTTP/1.1 200 \r\nContent-Type: application/x-ndjson\r\nCache-Control: no-store\r\n"
            . "X-Accel-Buffering: no\r\nConnection: close\r\n\r\n"; // This tells nginx to forward the text as it arrives.
        $c->patience = INF;
        $q = new Question($account, ['type' => 'ask', 'id' => $id, 'text' => $text] + $this->settings($after), $c);
        $this->questions["$account $id"] = $q;
        $this->give($q);
    }

    // Questions

    /** The computer that connected last and is ready. If none is ready, the one that connected last, because its error says why. */
    private function computerOf(string $account): ?Connection {
        $lines = array_filter($this->computers, fn($line) => $line->account === $account);
        $ready = array_filter($lines, fn($line) => $line->status->ready ?? false);
        return end($ready) ?: end($lines) ?: null;
    }

    /** Sends a question that is on no connection to a computer, for the first time or again. If there is no computer now, run() waits for one. */
    private function give(Question $q): void {
        // After a computer has started to answer a question, or has to stop it, no other computer gets it.
        $line = $q->seen || $q->stopped ? $this->computers[$q->computer] ?? null : $this->computerOf($q->account);
        if ($line && !$q->line) {
            [$q->line, $q->computer] = [$line, $line->computer];
            $line->say($q->ask + ($q->seen ? ['seen' => $q->seen] : []));
            $q->stopped && $this->stop($q);
        }
    }

    private function stop(Question $q): void {
        $q->stopped = true;
        if ($q->line) {
            $q->line->say(['type' => 'stop', 'id' => $q->ask['id']]); // The computer answers with the last event.
        } else {
            $this->tell($q, OFFLINE, true); // The computer gets the stop when it is back.
        }
    }

    private function tell(Question $q, array|object $event, bool $last): void {
        if ($q->browser) {
            $q->browser->out .= json($event) . "\n";
            $q->browser->closing = $last;
            $q->browser = $last ? null : $q->browser;
        }
    }

    // Messages from AnyOwl

    private function hear(Connection $c, string $text): void {
        $m = read($text);
        $type = field($m, 'type');
        if ($type === 'hello' && $c->account === '') {
            $this->hello($c, field($m, 'code'), hash('sha256', field($m, 'token')));
        } elseif ($type === 'no' && $c->account !== '' && $c->computer === '') {
            $this->refused[$c->account] = true;
            $this->drop($c);
        } elseif ($type === 'agree' && $c->account !== '' && $c->computer === '') {
            $token = bin2hex(random_bytes(32));
            $this->keep([hash('sha256', $token) => $c->account] + $this->tokens);
            $c->say(['type' => 'linked', 'token' => $token]);
            $c->account = ''; // It will send hello again, with the token.
        } elseif (!$m || $c->computer === '') {
            $this->drop($c); // This is not AnyOwl, or it has not said which account it belongs to.
        } elseif ($type === 'status') {
            $c->status = $m;
        } elseif ($type === 'bye') {
            $this->keep(array_diff_key($this->tokens, [$c->computer => '']));
            $this->drop($c);
        } else {
            $this->event($c, $type, $m);
        }
    }

    /** The first time, AnyOwl sends the code from the page, and then "agree" when the person allows it. After that, it sends its token. */
    private function hello(Connection $c, string $code, string $computer): void {
        [$account, $until] = $this->codes[$code] ?? ['', 0];
        unset($this->codes[$code]);
        $c->patience = 70; // AnyOwl sends a ping every 25 seconds.
        if ($until > time()) {
            $c->account = $account;
            $c->say(['type' => 'who', 'app' => APP, 'account' => $account]);
        } elseif (isset($this->tokens[$computer])) {
            isset($this->computers[$computer]) && $this->drop($this->computers[$computer]); // An older connection that was lost without a message
            [$c->account, $c->computer] = [$this->tokens[$computer], $computer];
            $this->computers[$computer] = $c;
            $c->say(['type' => 'welcome']);
            array_map($this->give(...), array_filter($this->questions, fn($q) => $q->account === $c->account));
        } else {
            $c->say(['type' => 'refused']);
            $c->closing = true;
        }
    }

    private function event(Connection $c, string $type, object $m): void {
        $key = "$c->account " . field($m, 'id');
        $q = $this->questions[$key] ?? null;
        $last = $type === 'done' || $type === 'error';
        $n = is_int($m->n ?? null) ? $m->n : 0;
        if ($q?->line === $c && ($n > $q->seen || $last)) { // This computer was asked, and the event is new
            $q->seen = $n;
            $this->tell($q, $m, $last);
            if ($last) {
                unset($this->questions[$key]);
            }
        }
    }

    private function keep(array $tokens): void {
        $this->tokens = $tokens;
        file_put_contents(TOKENS . '.new', json($tokens));
        rename(TOKENS . '.new', TOKENS);
    }

    // Connections

    /** Serves all connections at the same time. stream_select can hold about 1000 connections. For more, use an event loop such as ReactPHP. */
    public function run($server): never {
        while (true) {
            $read = [$server] + array_map(fn($c) => $c->socket, $this->connections);
            $write = array_map(fn($c) => $c->socket, array_filter($this->connections, fn($c) => $c->out !== '' || $c->closing));
            $except = null;
            stream_select($read, $write, $except, 1);
            if (isset($read[0]) && $socket = @stream_socket_accept($server, 0)) {
                stream_set_blocking($socket, false);
                $this->connections[(int) $socket] = $c = new Connection($socket);
                $c->fiber = new Fiber(fn() => $this->serve($c));
                $c->fiber->start();
            }
            foreach ($this->connections as $key => $c) {
                if (!isset($this->connections[$key])) {
                    continue; // A newer connection of the same computer has just replaced it.
                }
                $here = (!isset($write[$key]) || $c->send()) && (!isset($read[$key]) || $c->receive());
                if (!$here || time() - $c->heard > $c->patience) {
                    $this->drop($c);
                }
            }
            foreach ($this->questions as $key => $q) {
                // Laptops sleep and connections are lost. A computer that was connected a moment ago, or before this site restarted, gets 75 seconds to come back.
                $away = time() - max($this->started, $this->lastHere[$q->account] ?? 0);
                if (!$q->line && ($away > 75 || !in_array($q->account, $this->tokens, true))) {
                    $this->tell($q, OFFLINE, true);
                    unset($this->questions[$key]);
                }
            }
        }
    }

    /** Runs in the Fiber of the connection, from the first byte to the last. */
    private function serve(Connection $c): void {
        [$what, $headers, $body] = $c->request();
        if ($what !== 'GET /owl' || !isset($headers['sec-websocket-key'])) {
            $this->answer($c, $what, $headers, read($body));
            return;
        }
        $accept = base64_encode(sha1($headers['sec-websocket-key'] . '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', true));
        $c->out = "HTTP/1.1 101 \r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n";
        while (($message = $c->message()) !== null) {
            $this->hear($c, $message);
        }
        $c->closing = true;
    }

    private function drop(Connection $c): void {
        if (!isset($this->connections[(int) $c->socket])) {
            return;
        }
        unset($this->connections[(int) $c->socket]);
        fclose($c->socket);
        if ($c->computer !== '') {
            unset($this->computers[$c->computer]);
            $this->lastHere[$c->account] = time();
        }
        foreach ($this->questions as $q) {
            if ($q->line === $c) {
                $q->line = null;
                $this->give($q);
            } elseif ($q->browser === $c) {
                $q->browser = null;
                $this->stop($q); // The user closed the page.
            }
        }
    }
}

/** A request from a browser, or the WebSocket of AnyOwl. Each has a Fiber: while one waits for bytes in take(), the others continue. */
final class Connection {
    public Fiber $fiber;
    public string $out = '';         // Data that is not sent yet
    public bool $closing = false;    // Close the connection after that data is sent.
    public int $heard;               // When data last arrived
    public float $patience = 10;     // How many seconds without data are allowed
    public string $account = '';     // WebSocket only: the account of this computer
    public string $computer = '';    // WebSocket only: the SHA-256 of its token, after the welcome
    public ?object $status = null;   // WebSocket only: the last status it sent
    private string $in = '';         // Data that arrived and is not used yet

    public function __construct(public $socket) {
        $this->heard = time();
    }

    /** Sends as much as it can. Returns false if this connection has ended. */
    public function send(): bool {
        $sent = @fwrite($this->socket, $this->out);
        $this->out = substr($this->out, (int) $sent);
        return $sent !== false && !($this->closing && $this->out === '');
    }

    /** Reads the data that has arrived. Returns false if this connection has ended. */
    public function receive(): bool {
        $data = @fread($this->socket, 65536);
        if ($data === false || ($data === '' && feof($this->socket))) {
            return false;
        }
        $this->heard = time();
        if (!$this->fiber->isTerminated() && !$this->closing) {
            $this->in .= $data;
            $this->fiber->resume();
        }
        return true;
    }

    private function take(int $length): string {
        while (strlen($this->in) < $length) {
            Fiber::suspend();
        }
        $taken = substr($this->in, 0, $length);
        $this->in = substr($this->in, $length);
        return $taken;
    }

    /** The request: "GET /api/me", its headers and its body */
    public function request(): array {
        for ($head = ''; !str_ends_with($head, "\r\n\r\n") && strlen($head) < 16_000;) {
            $head .= $this->take(1);
        }
        preg_match_all('/^([^:\s]+):\s*(.*?)\s*$/m', $head, $found);
        $headers = array_combine(array_map(strtolower(...), $found[1]), $found[2]);
        return [preg_replace('/(\?| HTTP).*/s', '', $head), $headers, $this->take(min((int) ($headers['content-length'] ?? 0), 500_000))];
    }

    public function reply(int $status, string $type = 'text/plain', string $body = ''): void {
        $this->out = "HTTP/1.1 $status \r\nContent-Type: $type; charset=utf-8\r\nContent-Length: " . strlen($body)
            . "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n$body";
        $this->closing = true;
    }

    public function say(array $message): void {
        $this->frame(1, json($message));
    }

    private function frame(int $kind, string $data): void {
        $n = strlen($data);
        $this->out .= chr(128 | $kind) . ($n < 126 ? chr($n) : ($n < 65536 ? pack('Cn', 126, $n) : pack('CJ', 127, $n))) . $data;
    }

    /** The next message on a WebSocket (RFC 6455), or null when the connection has ended */
    public function message(): ?string {
        for ($message = ''; ;) {
            [$first, $length] = [ord($this->take(1)), ord($this->take(1)) - 128]; // 128 means that the frame is masked. All frames from AnyOwl are masked.
            if ($length > 125) {
                $length = $length === 126 ? unpack('n', $this->take(2))[1] : unpack('J', $this->take(8))[1];
            }
            if ($length < 0 || $length + strlen($message) > ($this->computer === '' ? 10_000 : 32 << 20)) {
                return null; // Unknown callers may send only short messages, and nobody more than 32 MB.
            }
            $mask = $this->take(4);
            $data = $this->take($length) ^ str_repeat($mask, intdiv($length, 4) + 1);
            $kind = $first & 15;
            if ($kind === 8) {
                $this->frame(8, substr($data, 0, 2));
                return null;
            } elseif ($kind === 9) {
                $this->frame(10, $data); // Answer a ping with a pong.
            } elseif ($kind < 2) {
                $message .= $data;
                if ($first >= 128) { // The last part
                    return $message;
                }
            }
        }
    }
}

ini_set('memory_limit', '512M'); // A message can have up to 32 MB.
$port = getenv('PORT') ?: '7791';
$server = stream_socket_server("tcp://127.0.0.1:$port", $_, $why) ?: exit("$why\n");
echo "http://127.0.0.1:$port\n";
(new Site(getenv('DOOR') ?: "http://127.0.0.1:$port/owl", time()))->run($server);
