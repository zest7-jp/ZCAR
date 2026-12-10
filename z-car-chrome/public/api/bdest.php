<?php
/**
 * Z CAR  B さん(ナビ係)専用の受け口 (エックスサーバー上の PHP で動きます)
 *
 * 家の PC の B さんから、目的地を 1 つ受け取り、目的地の一覧に足して ★(車の START の行き先)にします。
 * B さんが足した目的地は id が「b」で始まり、スマホと車の一覧に「B」の札が出ます。
 * (俊介さん 2026-12-10「B から送れる受け口を ZCAR に 1 つつくり、そこには B さんのみ目的地を追加できる」)
 *
 * 1. 鍵を作る(スマホの Z CAR が呼ぶ。POST・JSON):
 *      {"key":"同期の合言葉","issue":true}  ->  {"ok":true,"token":"…"}
 *    作り直すと、前の鍵は使えなくなります。ショートカット用の鍵(share.php)とは別の鍵です。
 * 2. 足す(B さんが呼ぶ。POST・JSON):
 *      bdest.php?k=鍵   本文 {"text":"Google マップのリンク"}  ("star":false を付けると一覧に足すだけ)
 *      ->  {"ok":true,"label":"…"} か {"ok":false,"error":"…"}
 *
 * この鍵でできるのは、目的地を 1 つ足して ★ にすることだけです
 * (読む・消す・並べかえる・ほかの設定を変えることはできません)。
 * サーバーには鍵そのものは置かず、ハッシュだけを置きます。
 */

declare(strict_types=1);

require __DIR__ . '/place-lib.php';

const MAX_BODY_BYTES = 8192;
const MAX_TEXT_LENGTH = 2000;
const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 128;
/** 目的地の名前の長さと数(settings.php・スマホと同じ)。 */
const MAX_DESTINATION_LABEL = 30;
const MAX_PLACES = 100;

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Content-Type: application/json; charset=utf-8');

function answer(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
    exit;
}

function fail(int $status, string $message): void
{
    answer($status, ['ok' => false, 'error' => $message]);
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

$dir = __DIR__ . '/data';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'POST only');
}
$raw = file_get_contents('php://input');
if ($raw === false || strlen($raw) > MAX_BODY_BYTES) {
    fail(413, 'body too large');
}
$body = json_decode((string) $raw, true);
if (!is_array($body)) {
    fail(400, 'invalid request');
}

// --- 1. 鍵を作る(スマホの Z CAR から) ---
if (!isset($_GET['k'])) {
    if (($body['issue'] ?? false) !== true) {
        fail(400, 'invalid request');
    }
    $key = is_string($body['key'] ?? null) ? trim($body['key']) : '';
    $keyLength = strlen($key);
    if ($keyLength < MIN_KEY_LENGTH || $keyLength > MAX_KEY_LENGTH) {
        fail(400, 'invalid key');
    }
    $settingsHash = hash('sha256', $key);
    if (!is_file("$dir/$settingsHash.json")) {
        fail(403, 'not paired');
    }
    // 前に作った鍵は使えなくする(1つの合言葉に B さんの鍵は1つ)。
    $pointer = "$dir/$settingsHash.bdest";
    $previous = is_file($pointer) ? trim((string) file_get_contents($pointer)) : '';
    if (preg_match('/^[0-9a-f]{64}$/', $previous)) {
        @unlink("$dir/bdest-$previous.json");
    }
    $token = bin2hex(random_bytes(16));
    $tokenHash = hash('sha256', $token);
    $link = json_encode(['settings' => $settingsHash, 'createdAt' => (int) round(microtime(true) * 1000)]);
    if ($link === false || !writeAtomic("$dir/bdest-$tokenHash.json", $link) || !writeAtomic($pointer, $tokenHash)) {
        fail(500, 'could not save');
    }
    answer(200, ['ok' => true, 'token' => $token]);
}

// --- 2. B さんから足す ---
$token = is_string($_GET['k']) ? $_GET['k'] : '';
if (!preg_match('/^[0-9a-f]{32}$/', $token)) {
    fail(403, 'bad key');
}
$linkFile = "$dir/bdest-" . hash('sha256', $token) . '.json';
$link = is_file($linkFile) ? json_decode((string) file_get_contents($linkFile), true) : null;
$settingsHash = is_array($link) && is_string($link['settings'] ?? null) ? $link['settings'] : '';
$settingsFile = "$dir/$settingsHash.json";
if (!preg_match('/^[0-9a-f]{64}$/', $settingsHash) || !is_file($settingsFile)) {
    fail(403, 'key no longer valid');
}

$text = is_string($body['text'] ?? null) ? mb_substr(trim($body['text']), 0, MAX_TEXT_LENGTH, 'UTF-8') : '';
if ($text === '') {
    fail(400, 'no text');
}
$place = resolvePlace($text);
if (!is_array($place)) {
    fail(422, (string) $place);
}
$entry = placeEntry($place, MAX_DESTINATION_LABEL);
if ($entry === null) {
    fail(422, 'unreadable');
}

$stored = json_decode((string) file_get_contents($settingsFile), true);
if (!is_array($stored) || !is_array($stored['settings'] ?? null)) {
    fail(500, 'settings unreadable');
}
$settings = $stored['settings'];
$places = is_array($settings['places'] ?? null) ? array_values($settings['places']) : [];

// 同じ行き先がもうあれば足さずに、そこへ ★ を移す。
$id = '';
foreach ($places as $existing) {
    if (is_array($existing) && ($existing['destination'] ?? null) === $entry['destination'] && is_string($existing['id'] ?? null)) {
        $id = $existing['id'];
        break;
    }
}
if ($id === '') {
    if (count($places) >= MAX_PLACES) {
        fail(409, 'list full');
    }
    // id の頭の「b」が、B さんが足した印(スマホと車で「B」の札を出す)。
    $id = 'b' . base_convert((string) time(), 10, 36) . bin2hex(random_bytes(3));
    $places[] = ['id' => $id, 'label' => $entry['label'], 'destination' => $entry['destination']];
}
$settings['places'] = $places;
// 「star」が false の時は一覧に足すだけ(Z ターミナルの YES)。そのほかは ★ にする(GO・前からの使い方)。
if (($body['star'] ?? true) !== false) {
    $settings['startTarget'] = $id;
    // 今回だけの行き先があると START がそちらへ行くので、B さんの行き先を先にする。
    $settings['trip'] = null;
}

$now = (int) round(microtime(true) * 1000);
$payload = json_encode(['updatedAt' => $now, 'settings' => $settings], JSON_UNESCAPED_UNICODE);
// 上書きする前の内容を1世代だけ控えておく(settings.php と同じ)。
if (@copy($settingsFile, $settingsFile . '.bak')) {
    @chmod($settingsFile . '.bak', 0600);
}
if ($payload === false || !writeAtomic($settingsFile, $payload)) {
    fail(500, 'could not save');
}

answer(200, ['ok' => true, 'label' => $entry['label'], 'destination' => $entry['destination']]);
