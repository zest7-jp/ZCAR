<?php
/**
 * Z CAR 受信機: 家の PC の Z ターミナルの「だれが話したか・言葉・声」を、車へ中つぎする
 * (エックスサーバー上の PHP で動きます)
 *
 * 車載機は VPN を保てないので、家の PC がここへ置き、車がここから取っていく。
 * 中身は家の PC と車だけが知る鍵で暗号にしてあり、このサーバーは中を読めない(読む鍵を受け取らない)。
 * 家の PC は外から入れる形にならない(家の PC から、ここへ送るだけ)。
 *
 * 1. 受け口を作る(車の Z CAR が呼ぶ。POST・JSON):
 *      {"key":"同期の合言葉","claim":"受け口の名前(64けたの16進)"}  ->  {"ok":true}
 *    合言葉でつないである車だけが作れる。作り直すと、前の受け口は消える(1つの合言葉に1つ)。
 * 2. 置く(家の PC が呼ぶ。POST・本文は暗号のかたまり):
 *      zterm.php?id=受け口の名前   ->  {"ok":true,"seq":番号}
 *    作ってある受け口にしか置けない。新しいもの MAX_KEEP 個だけを持ち、KEEP_MS を過ぎたら消す。
 * 3. 取る(車の Z CAR が呼ぶ。GET):
 *      zterm.php?id=受け口の名前&since=前に取った番号
 *      ->  200 暗号のかたまり(X-Zterm-Seq: 番号) / 204 新しいものなし
 *    どちらも X-Zterm-Now(サーバーの今の時刻)を返す。since=-1 は「今から先だけ」を取るための最初の問い合わせ。
 */

declare(strict_types=1);

const MAX_JSON_BYTES = 4096;
/** 1つの声は 0.2MB ほど。長い返事でも収まる大きさにする。 */
const MAX_BLOB_BYTES = 1572864;
const MAX_KEEP = 8;
const KEEP_MS = 600000;
const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 128;
/** 続けて置ける間隔(ミリ秒)。いたずらで埋められないように。 */
const MIN_PUT_GAP_MS = 300;

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function nowMs(): int
{
    return (int) round(microtime(true) * 1000);
}

function fail(int $status, string $message): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

function done(array $body): void
{
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => true] + $body);
    exit;
}

/** 書きかけを読まれないよう、別のファイルに書いてから置き換える。 */
function writeAtomic(string $file, string $content): bool
{
    $temporary = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($temporary, $content) === false) {
        @unlink($temporary);
        return false;
    }
    @chmod($temporary, 0600);
    if (!@rename($temporary, $file)) {
        @unlink($temporary);
        return false;
    }
    return true;
}

/** 受け口に置いてあるもの(番号 => ファイル)。古い順。 */
function blobs(string $dir, string $id): array
{
    $found = [];
    foreach (glob("$dir/zterm-$id-*.bin") ?: [] as $file) {
        if (preg_match('/-(\d{10,16})\.bin$/', $file, $match)) {
            $found[(int) $match[1]] = $file;
        }
    }
    ksort($found);
    return $found;
}

/** 受け口ごと消す。 */
function dropChannel(string $dir, string $id): void
{
    foreach (blobs($dir, $id) as $file) {
        @unlink($file);
    }
    @unlink("$dir/zterm-$id.meta");
}

$dir = __DIR__ . '/data';
if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
    fail(500, 'storage unavailable');
}
$guard = $dir . '/.htaccess';
if (!file_exists($guard)) {
    @file_put_contents($guard, "Require all denied\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
}

$method = $_SERVER['REQUEST_METHOD'] ?? '';
$id = is_string($_GET['id'] ?? null) ? $_GET['id'] : '';
$now = nowMs();
header('X-Zterm-Now: ' . $now);

// --- 1. 受け口を作る(車から。合言葉でつないである車だけ) ---
if ($method === 'POST' && $id === '') {
    $raw = file_get_contents('php://input');
    if ($raw === false || strlen($raw) > MAX_JSON_BYTES) {
        fail(413, 'body too large');
    }
    $body = json_decode((string) $raw, true);
    $key = is_array($body) && is_string($body['key'] ?? null) ? trim($body['key']) : '';
    $claim = is_array($body) && is_string($body['claim'] ?? null) ? $body['claim'] : '';
    $keyLength = strlen($key);
    if ($keyLength < MIN_KEY_LENGTH || $keyLength > MAX_KEY_LENGTH || !preg_match('/^[0-9a-f]{64}$/', $claim)) {
        fail(400, 'invalid request');
    }
    $settingsHash = hash('sha256', $key);
    if (!is_file("$dir/$settingsHash.json")) {
        fail(403, 'not paired');
    }
    $pointer = "$dir/$settingsHash.zterm";
    $previous = is_file($pointer) ? trim((string) file_get_contents($pointer)) : '';
    if ($previous !== $claim && preg_match('/^[0-9a-f]{64}$/', $previous)) {
        dropChannel($dir, $previous);
    }
    if (!is_file("$dir/zterm-$claim.meta")) {
        $meta = json_encode(['owner' => $settingsHash, 'claimedAt' => $now, 'lastPut' => 0]);
        if ($meta === false || !writeAtomic("$dir/zterm-$claim.meta", $meta) || !writeAtomic($pointer, $claim)) {
            fail(500, 'could not save');
        }
    }
    done([]);
}

if (!preg_match('/^[0-9a-f]{64}$/', $id)) {
    fail(400, 'invalid id');
}
$metaFile = "$dir/zterm-$id.meta";
if (!is_file($metaFile)) {
    fail(404, 'no channel');
}

// --- 2. 置く(家の PC から) ---
if ($method === 'POST') {
    $length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($length > MAX_BLOB_BYTES) {
        fail(413, 'body too large');
    }
    $raw = file_get_contents('php://input', false, null, 0, MAX_BLOB_BYTES + 1);
    if ($raw === false || $raw === '' || strlen($raw) > MAX_BLOB_BYTES || substr($raw, 0, 3) !== 'ZT1') {
        fail(400, 'invalid body');
    }
    $meta = json_decode((string) file_get_contents($metaFile), true);
    $meta = is_array($meta) ? $meta : [];
    $lastPut = (int) ($meta['lastPut'] ?? 0);
    if ($now - $lastPut < MIN_PUT_GAP_MS) {
        fail(429, 'too fast');
    }
    $existing = blobs($dir, $id);
    $lastSeq = $existing === [] ? 0 : (int) array_key_last($existing);
    $seq = max($now, $lastSeq + 1);
    if (!writeAtomic("$dir/zterm-$id-$seq.bin", $raw)) {
        fail(500, 'could not save');
    }
    $meta['lastPut'] = $now;
    $encoded = json_encode($meta);
    if ($encoded !== false) {
        writeAtomic($metaFile, $encoded);
    }
    // 古いものを消す(新しいもの MAX_KEEP 個だけ・KEEP_MS まで)。
    $all = blobs($dir, $id);
    $extra = count($all) - MAX_KEEP;
    foreach ($all as $number => $file) {
        if ($extra > 0 || $now - $number > KEEP_MS) {
            @unlink($file);
            $extra--;
        }
    }
    done(['seq' => $seq]);
}

// --- 3. 取る(車から) ---
if ($method !== 'GET') {
    fail(405, 'GET or POST only');
}
$since = isset($_GET['since']) && preg_match('/^-?\d{1,16}$/', (string) $_GET['since']) ? (int) $_GET['since'] : -1;
if ($since < 0) {
    // 最初の問い合わせ: 今より前のものは取らない。
    http_response_code(204);
    exit;
}
foreach (blobs($dir, $id) as $number => $file) {
    if ($now - $number > KEEP_MS) {
        @unlink($file);
        continue;
    }
    if ($number <= $since) {
        continue;
    }
    $data = @file_get_contents($file);
    if ($data === false) {
        continue;
    }
    header('Content-Type: application/octet-stream');
    header('X-Zterm-Seq: ' . $number);
    header('Content-Length: ' . strlen($data));
    echo $data;
    exit;
}
http_response_code(204);
