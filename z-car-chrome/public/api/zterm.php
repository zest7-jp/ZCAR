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
 * 1'. 鍵をわたす(スマホ → 車載機。車で長い鍵を打たなくてよいように。どちらも POST・JSON):
 *      預ける   : {"key":"同期の合言葉","wrap":"合言葉で暗号にした鍵(16進)"}  ->  {"ok":true}
 *      受け取る : {"key":"同期の合言葉","take":true}  ->  {"ok":true,"wrap":"..."|null}  (受け取ると消える。30分で消える)
 * 1''. 短い番号でわたす(家の PC → 車載機。番号は車で打つ。番号そのものは送られて来ない):
 *      預ける   : {"codePut":"番号から作った名前(64けたの16進)","wrap":"番号で暗号にした鍵(16進)"}  ->  {"ok":true}
 *      受け取る : {"key":"同期の合言葉","codeTake":"番号から作った名前"}  ->  {"ok":true,"wrap":"..."|null}  (受け取ると消える。30分で消える)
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
/** スマホが預けた鍵を持っておく長さ(ミリ秒)。 */
const WRAP_KEEP_MS = 1800000;
/** 預けておける短い番号の数。 */
const MAX_CODES = 10;
/** B さんへの頼み(スマホから): 置ける数・1 つの長さ・続けて置ける間隔・持っておく長さ。 */
const ASK_MAX = 3;
const ASK_TEXT = 200;
const ASK_GAP_MS = 5000;
const ASK_KEEP_MS = 600000;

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
    // --- 1''. 短い番号でわたす: 預ける(家の PC から。合言葉は要らないが、数と長さと期限を絞る) ---
    $codePut = is_array($body) && is_string($body['codePut'] ?? null) ? $body['codePut'] : null;
    if ($codePut !== null) {
        $held = 0;
        foreach (glob("$dir/zrc-*.zrc") ?: [] as $old) {
            if ($now - (int) (filemtime($old) * 1000) >= WRAP_KEEP_MS) {
                @unlink($old);
            } else {
                $held++;
            }
        }
        $codeWrap = is_string($body['wrap'] ?? null) ? $body['wrap'] : '';
        if ($held >= MAX_CODES) {
            fail(429, 'too many');
        }
        if (!preg_match('/^[0-9a-f]{64}$/', $codePut) || !preg_match('/^[0-9a-f]{56,400}$/', $codeWrap) || !writeAtomic("$dir/zrc-$codePut.zrc", $codeWrap)) {
            fail(400, 'invalid request');
        }
        done([]);
    }
    $key = is_array($body) && is_string($body['key'] ?? null) ? trim($body['key']) : '';
    $claim = is_array($body) && is_string($body['claim'] ?? null) ? $body['claim'] : '';
    $wrap = is_array($body) && is_string($body['wrap'] ?? null) ? $body['wrap'] : null;
    $take = is_array($body) && ($body['take'] ?? null) === true;
    $keyLength = strlen($key);
    if ($keyLength < MIN_KEY_LENGTH || $keyLength > MAX_KEY_LENGTH) {
        fail(400, 'invalid request');
    }
    $settingsHash = hash('sha256', $key);
    if (!is_file("$dir/$settingsHash.json")) {
        fail(403, 'not paired');
    }
    // --- 1'''. B さんに行き先を頼む(スマホから。合言葉でつないであるスマホだけ・俊介さん 2026-12-16「A」) ---
    //      {"key":"同期の合言葉","ask":"行き先の言葉"}  ->  {"ok":true} / 409 受信機がまだ無い / 429 続けすぎ
    //   この合言葉の受信機(車の受け口)に、言葉を 1 つ置く。家の PC の zcar-ask.js が取りに来て、ナビ係(B)に渡す。
    //   置けるのは ASK_MAX 個・ASK_TEXT 字まで・ASK_KEEP_MS で消える。中身は家の PC が取ると消える。
    $ask = is_array($body) && is_string($body['ask'] ?? null) ? trim($body['ask']) : null;
    if ($ask !== null) {
        $askText = mb_substr(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $ask) ?? '', 0, ASK_TEXT);
        if ($askText === '') {
            fail(400, 'empty');
        }
        $receiver = is_file("$dir/$settingsHash.zterm") ? trim((string) file_get_contents("$dir/$settingsHash.zterm")) : '';
        if (!preg_match('/^[0-9a-f]{64}$/', $receiver) || !is_file("$dir/zterm-$receiver.meta")) {
            fail(409, 'no receiver');
        }
        $askFile = "$dir/zterm-$receiver.ask";
        $list = is_file($askFile) ? json_decode((string) file_get_contents($askFile), true) : [];
        $list = array_values(array_filter(is_array($list) ? $list : [], fn($a) => is_array($a) && $now - (int) ($a['t'] ?? 0) < ASK_KEEP_MS));
        $lastAsk = $list === [] ? 0 : (int) end($list)['t'];
        if (count($list) >= ASK_MAX || $now - $lastAsk < ASK_GAP_MS) {
            fail(429, 'too many');
        }
        $list[] = ['t' => $now, 'text' => $askText];
        $encodedAsks = json_encode($list, JSON_UNESCAPED_UNICODE);
        if ($encodedAsks === false || !writeAtomic($askFile, $encodedAsks)) {
            fail(500, 'could not save');
        }
        done([]);
    }
    // --- 1'. 鍵をわたす(スマホが預け、車載機が受け取る。中身は合言葉で暗号にしてある) ---
    $wrapFile = "$dir/$settingsHash.zrw";
    if ($wrap !== null) {
        if (!preg_match('/^[0-9a-f]{56,400}$/', $wrap) || !writeAtomic($wrapFile, $wrap)) {
            fail(400, 'invalid wrap');
        }
        done([]);
    }
    if ($take) {
        $held = null;
        if (is_file($wrapFile)) {
            if ($now - (int) (filemtime($wrapFile) * 1000) < WRAP_KEEP_MS) {
                $read = trim((string) file_get_contents($wrapFile));
                $held = preg_match('/^[0-9a-f]{56,400}$/', $read) ? $read : null;
            }
            @unlink($wrapFile);
        }
        done(['wrap' => $held]);
    }
    // --- 1''. 短い番号でわたす: 受け取る(合言葉でつないである車だけ) ---
    $codeTake = is_array($body) && is_string($body['codeTake'] ?? null) ? $body['codeTake'] : null;
    if ($codeTake !== null) {
        if (!preg_match('/^[0-9a-f]{64}$/', $codeTake)) {
            fail(400, 'invalid request');
        }
        $codeFile = "$dir/zrc-$codeTake.zrc";
        $held = null;
        if (is_file($codeFile)) {
            if ($now - (int) (filemtime($codeFile) * 1000) < WRAP_KEEP_MS) {
                $read = trim((string) file_get_contents($codeFile));
                $held = preg_match('/^[0-9a-f]{56,400}$/', $read) ? $read : null;
            }
            @unlink($codeFile);
        }
        done(['wrap' => $held]);
    }
    if (!preg_match('/^[0-9a-f]{64}$/', $claim)) {
        fail(400, 'invalid request');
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
// --- 3'. B さんへの頼みを取る(家の PC の zcar-ask.js から): zterm.php?id=受け口の名前&asks=1 -> {"ok":true,"asks":[{"t":…,"text":"…"}]} 取ると消える ---
if (isset($_GET['asks'])) {
    $askFile = "$dir/zterm-$id.ask";
    $list = is_file($askFile) ? json_decode((string) file_get_contents($askFile), true) : [];
    @unlink($askFile);
    $list = array_values(array_filter(is_array($list) ? $list : [], fn($a) => is_array($a) && $now - (int) ($a['t'] ?? 0) < ASK_KEEP_MS));
    done(['asks' => $list]);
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
