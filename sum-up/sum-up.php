<?php
// Summarizes a text file with the AI you already have, through AnyOwl on this computer: php sum-up.php notes.txt
// For your own program, change APP, ABOUT and the question at the end.
declare(strict_types=1);

const APP = 'Sum up';
const ABOUT = 'Sums up a text file';

function fail(string $message, string $fix = ''): never
{
    fwrite(STDERR, trim("$message\n$fix") . "\n");
    exit(1);
}

/** Sends a request to AnyOwl and yields each JSON object of the response as it arrives. */
function owl(string $method, string $path, ?array $body = null, string $token = ''): Generator
{
    $folder = getenv('ANYOWL_HOME') ?: (getenv('HOME') ?: getenv('USERPROFILE')) . '/.anyowl';
    $port = json_decode((string) @file_get_contents("$folder/daemon.json"))->port ?? fail('AnyOwl is not running.', 'Start it, then try again.');
    $answer = @fopen("http://127.0.0.1:$port/v1/$path", 'r', false, stream_context_create(['http' => [
        'method' => $method,
        'header' => ['Content-Type: application/json', ...($token ? ["Authorization: Bearer $token"] : [])],
        'content' => $body ? json_encode($body, JSON_THROW_ON_ERROR) : '',
        'ignore_errors' => true, // Errors are JSON too.
        'timeout' => 4 * 3600,   // An answer can take a long time.
    ]])) ?: fail('AnyOwl is not running.', 'Start it, then try again.');
    while (($line = fgets($answer)) !== false) {
        $said = json_decode($line);
        isset($said->type) || isset($said->status) || fail("The program on port $port is not AnyOwl.", 'Start AnyOwl, then try again.');
        yield $said;
    }
}

/** Asks the person once if this program may use their AI. Returns the token, and stores it where only they can read it. */
function connect(string $file): string
{
    $link = owl('POST', 'connect', ['app' => APP, 'about' => ABOUT])->current();
    isset($link->check) || fail($link->message ?? 'AnyOwl did not answer.', $link->fix ?? 'Try again.');
    $where = $link->opened ? 'Press Allow on the page that just opened.' : "Open $link->open in your browser and press Allow.";
    fwrite(STDERR, "$where The page shows the same four characters: $link->check\n");
    do {
        $said = owl('GET', "connect/$link->id?wait=25")->current();
    } while (($said->status ?? '') === 'waiting');
    isset($said->token) || fail($said->message ?? 'You did not allow it.', $said->fix ?? 'Run this again if you change your mind.');
    umask(0077);
    is_dir(dirname($file)) || mkdir(dirname($file), recursive: true);
    file_put_contents($file, $said->token);
    return $said->token;
}

is_file($argv[1] ?? '') || fail('Please give a text file: php sum-up.php notes.txt');
$text = file_get_contents($argv[1]);
preg_match('//u', $text) || fail('This is not a text file in UTF-8.', 'Save it as UTF-8, then try again.');

$settings = PHP_OS_FAMILY === 'Windows' ? getenv('APPDATA') : (getenv('XDG_CONFIG_HOME') ?: getenv('HOME') . '/.config');
$file = "$settings/" . APP . '/anyowl.token';
$token = is_file($file) ? file_get_contents($file) : connect($file);
$question = ['system' => 'Sum up the text in a few sentences, in the language it is written in.', 'text' => $text, 'stream' => true];

for ($shown = ''; ;) {
    foreach (owl('POST', 'ask', $question, $token) as $event) {
        if ($event->type === 'text') {
            echo $event->text;
            $shown .= $event->text;
        } elseif ($event->type === 'done') {
            // Some AIs give the whole answer at once. If this text differs from the text shown so far, this one is the final answer.
            echo trim($shown) === trim($event->text) ? '' : ($shown === '' ? '' : "\n\n") . $event->text, "\n";
            exit;
        } elseif ($event->type === 'error' && $event->code === 'not_linked') {
            $token = connect($file); // The person disconnected this program. Connect and ask again.
            continue 2;
        } elseif ($event->type === 'error') {
            fail($event->message, $event->fix);
        }
    }
    fail('AnyOwl stopped before the answer was finished.', 'Try again.');
}
