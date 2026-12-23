<?php
/**
 * Z CAR 設定同期エンドポイント (エックスサーバー上の PHP で動きます)
 *
 * スマホで変えた設定を車載機にも反映させるための、とても小さな置き場です。
 * 同期キー(合言葉)を知っている人だけが読み書きできます。
 *
 * 使い方 (どちらも POST・JSON):
 *   読む   : {"key":"合言葉"}
 *            -> {"ok":true,"settings":{...}|null,"updatedAt":0}
 *   書く   : {"key":"合言葉","updatedAt":1234567890000,"settings":{...}}
 *            -> {"ok":true,"updatedAt":1234567890000}
 *
 * 保存先のファイル名は合言葉のハッシュなので、合言葉を知らなければ
 * ファイルの場所も分かりません。加えて data/ 自体を .htaccess で
 * 直接アクセス禁止にしています。
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

const MAX_BODY_BYTES = 262144;
// 給油記録の上限(過去の記録をまとめて入れても数年分は残る数)。
const MAX_FUEL_ENTRIES = 500;
const MAP_DESTINATION_COUNT = 5;
/** 目的地の名前の長さと数(画面側の MAX_DESTINATION_LABEL・MAX_PLACES と同じ)。 */
const MAX_DESTINATION_LABEL = 30;
const MAX_DESTINATION_TEXT = 200;
const MAX_PLACES = 100;
/** スマホで登録したオービスの数と、名前の長さ(画面側の MAX_ORBIS_POINTS・MAX_ORBIS_LABEL と同じ)。 */
const MAX_ORBIS_POINTS = 100;
const MAX_ORBIS_LABEL = 12;
/** スマホで登録した速度取締区間の数(画面側の MAX_SPEED_ZONES と同じ)。名前の長さはオービスと同じ。 */
const MAX_SPEED_ZONES = 50;
/** 今回だけの行き先の名前の長さ(画面側の MAX_TRIP_LABEL と同じ)。 */
const MAX_TRIP_LABEL = 20;
const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 128;

/** 同期する項目。これ以外は受け取っても保存しない(APIキーや走行状態は端末ごと)。 */
const ALLOWED_FIELDS = [
    'meterTheme'  => 24,
    'meterDesign' => 24,
    'meterStyle'  => 24,
    'storeName'   => 120,
    'storeDest'   => 200,
    'start'       => 5,
    'homeDest'    => 200,
    'carId'       => 40,
    'startTarget' => 40,
    // 車検の満了日・前回オイルを替えた日(YYYY-MM-DD。空なら未登録)。
    'inspectionDue' => 10,
    'oilChangedOn'  => 10,
    // 入れたオイルの種類・最後に替えたフィルターの型番とその日。
    'oilType'       => 60,
    'oilFilter'     => 60,
    'oilFilterOn'   => 10,
    'oilMemo'       => 120,
];

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['ok' => false, 'error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'POST only');
}

$raw = file_get_contents('php://input');
if ($raw === false || strlen($raw) > MAX_BODY_BYTES) {
    fail(413, 'body too large');
}

$body = json_decode($raw, true);
if (!is_array($body)) {
    fail(400, 'invalid json');
}

$key = is_string($body['key'] ?? null) ? trim($body['key']) : '';
$keyLength = strlen($key);
if ($keyLength < MIN_KEY_LENGTH || $keyLength > MAX_KEY_LENGTH) {
    fail(400, 'invalid key');
}

$dir = __DIR__ . '/data';
if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
    fail(500, 'storage unavailable');
}

// 保存先を直接ダウンロードされないように塞いでおく(念のための二重防御)。
$guard = $dir . '/.htaccess';
if (!file_exists($guard)) {
    @file_put_contents($guard, "Require all denied\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
}

$file = $dir . '/' . hash('sha256', $key) . '.json';

// --- 読み取り: settings が無いリクエストは読むだけ ---
if (!array_key_exists('settings', $body)) {
    if (!is_file($file)) {
        echo json_encode(['ok' => true, 'settings' => null, 'updatedAt' => 0]);
        exit;
    }
    $stored = json_decode((string) file_get_contents($file), true);
    if (!is_array($stored)) {
        echo json_encode(['ok' => true, 'settings' => null, 'updatedAt' => 0]);
        exit;
    }
    echo json_encode([
        'ok' => true,
        'settings' => $stored['settings'] ?? null,
        'updatedAt' => (int) ($stored['updatedAt'] ?? 0),
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

// --- 書き込み ---
$incoming = $body['settings'];
if (!is_array($incoming)) {
    fail(400, 'invalid settings');
}

// いま保存されている内容。送られてこなかった項目を消さないために使う。
$previous = [];
if (is_file($file)) {
    $decoded = json_decode((string) file_get_contents($file), true);
    if (is_array($decoded) && isset($decoded['settings']) && is_array($decoded['settings'])) {
        $previous = $decoded['settings'];
    }
}

$clean = [];
foreach (ALLOWED_FIELDS as $field => $maxLength) {
    if (!isset($incoming[$field]) || !is_string($incoming[$field])) {
        continue;
    }
    $value = $incoming[$field];
    if (mb_strlen($value, 'UTF-8') > $maxLength) {
        $value = mb_substr($value, 0, $maxLength, 'UTF-8');
    }
    $clean[$field] = $value;
}
// 車検・オイル交換の日は、日付の形(か空)だけ残す。
foreach (['inspectionDue', 'oilChangedOn', 'oilFilterOn'] as $field) {
    if (isset($clean[$field]) && $clean[$field] !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $clean[$field])) {
        unset($clean[$field]);
    }
}
// 前のバージョンの目的地(1〜5の決まった枠)。古い画面が送ってきたときのために残す。
if (isset($incoming['mapDestinations']) && is_array($incoming['mapDestinations'])) {
    $destinations = [];
    for ($i = 0; $i < MAP_DESTINATION_COUNT; $i++) {
        $entry = $incoming['mapDestinations'][$i] ?? null;
        $label = is_array($entry) && isset($entry['label']) && is_string($entry['label'])
            ? $entry['label']
            : '';
        $target = is_array($entry) && isset($entry['destination']) && is_string($entry['destination'])
            ? $entry['destination']
            : '';
        $destinations[] = [
            'label' => mb_substr($label, 0, MAX_DESTINATION_LABEL, 'UTF-8'),
            'destination' => mb_substr($target, 0, MAX_DESTINATION_TEXT, 'UTF-8'),
        ];
    }
    $clean['mapDestinations'] = $destinations;
}

// ナビの目的地の一覧(出発・帰宅のほか)。id が正しく、住所があるものだけ残す。
// 空の一覧も「全部消した」として受け付ける。
if (isset($incoming['places']) && is_array($incoming['places'])) {
    $places = [];
    $seen = [];
    foreach ($incoming['places'] as $entry) {
        if (!is_array($entry)) {
            continue;
        }
        $id = isset($entry['id']) && is_string($entry['id']) ? $entry['id'] : '';
        if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id) || isset($seen[$id])) {
            continue;
        }
        $label = isset($entry['label']) && is_string($entry['label']) ? trim($entry['label']) : '';
        $target = isset($entry['destination']) && is_string($entry['destination'])
            ? trim($entry['destination'])
            : '';
        if ($target === '') {
            continue;
        }
        $seen[$id] = true;
        $places[] = [
            'id' => $id,
            'label' => mb_substr($label, 0, MAX_DESTINATION_LABEL, 'UTF-8'),
            'destination' => mb_substr($target, 0, MAX_DESTINATION_TEXT, 'UTF-8'),
        ];
        if (count($places) >= MAX_PLACES) {
            break;
        }
    }
    $clean['places'] = $places;
}

// スマホで登録したオービス。id・緯度・経度が正しいものだけ残す。空の一覧も「全部消した」として受け付ける。
if (isset($incoming['orbis']) && is_array($incoming['orbis'])) {
    $points = [];
    $seen = [];
    foreach ($incoming['orbis'] as $entry) {
        if (!is_array($entry)) {
            continue;
        }
        $id = isset($entry['id']) && is_string($entry['id']) ? $entry['id'] : '';
        if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id) || isset($seen[$id])) {
            continue;
        }
        $lat = $entry['lat'] ?? null;
        $lng = $entry['lng'] ?? null;
        if (!is_int($lat) && !is_float($lat) || !is_int($lng) && !is_float($lng)) {
            continue;
        }
        if (abs((float) $lat) > 90 || abs((float) $lng) > 180) {
            continue;
        }
        $label = isset($entry['label']) && is_string($entry['label']) ? trim($entry['label']) : '';
        $limit = $entry['limit'] ?? null;
        // この向き(度。北が0)へ走るときだけ知らせる。空なら両方の向き。
        $direction = $entry['direction'] ?? null;
        $seen[$id] = true;
        $points[] = [
            'id' => $id,
            'label' => mb_substr($label, 0, MAX_ORBIS_LABEL, 'UTF-8'),
            'lat' => (float) $lat,
            'lng' => (float) $lng,
            'limit' => is_int($limit) && $limit >= 10 && $limit <= 140 ? $limit : null,
            'direction' => is_int($direction) && $direction >= 0 && $direction <= 359 ? $direction : null,
        ];
        if (count($points) >= MAX_ORBIS_POINTS) {
            break;
        }
    }
    $clean['orbis'] = $points;
}

// スマホで登録した速度取締区間。id と、始まり・終わりの緯度・経度が正しいものだけ残す。
// 空の一覧も「全部消した」として受け付ける。
if (isset($incoming['speedZones']) && is_array($incoming['speedZones'])) {
    $zones = [];
    $seen = [];
    $readEnd = static function ($point): ?array {
        if (!is_array($point)) {
            return null;
        }
        $lat = $point['lat'] ?? null;
        $lng = $point['lng'] ?? null;
        if (!is_int($lat) && !is_float($lat) || !is_int($lng) && !is_float($lng)) {
            return null;
        }
        if (abs((float) $lat) > 90 || abs((float) $lng) > 180) {
            return null;
        }
        return ['lat' => (float) $lat, 'lng' => (float) $lng];
    };
    foreach ($incoming['speedZones'] as $entry) {
        if (!is_array($entry)) {
            continue;
        }
        $id = isset($entry['id']) && is_string($entry['id']) ? $entry['id'] : '';
        if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id) || isset($seen[$id])) {
            continue;
        }
        $start = $readEnd($entry['start'] ?? null);
        $end = $readEnd($entry['end'] ?? null);
        if ($start === null || $end === null) {
            continue;
        }
        $label = isset($entry['label']) && is_string($entry['label']) ? trim($entry['label']) : '';
        $limit = $entry['limit'] ?? null;
        $seen[$id] = true;
        $zones[] = [
            'id' => $id,
            'label' => mb_substr($label, 0, MAX_ORBIS_LABEL, 'UTF-8'),
            'start' => $start,
            'end' => $end,
            'limit' => is_int($limit) && $limit >= 10 && $limit <= 140 ? $limit : null,
            // 始まり→終わりの向きだけ知らせるか(false は両方の向き)。
            'oneWay' => ($entry['oneWay'] ?? false) === true,
        ];
        if (count($zones) >= MAX_SPEED_ZONES) {
            break;
        }
    }
    $clean['speedZones'] = $zones;
}

// 今回だけの行き先(一度きり。目的地の一覧には足さない)。null は「消した」(着いた・取り消した)。
if (array_key_exists('trip', $incoming)) {
    $trip = $incoming['trip'];
    if ($trip === null) {
        $clean['trip'] = null;
    } elseif (is_array($trip)) {
        $id = isset($trip['id']) && is_string($trip['id']) ? $trip['id'] : '';
        $label = isset($trip['label']) && is_string($trip['label']) ? trim($trip['label']) : '';
        $target = isset($trip['destination']) && is_string($trip['destination']) ? trim($trip['destination']) : '';
        $sentAt = $trip['sentAt'] ?? null;
        $lat = $trip['lat'] ?? null;
        $lng = $trip['lng'] ?? null;
        $hasPoint = (is_int($lat) || is_float($lat)) && (is_int($lng) || is_float($lng))
            && abs((float) $lat) <= 90 && abs((float) $lng) <= 180;
        if (preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id) && $target !== ''
            && (is_int($sentAt) || is_float($sentAt)) && $sentAt > 0) {
            $clean['trip'] = [
                'id' => $id,
                'label' => mb_substr($label, 0, MAX_TRIP_LABEL, 'UTF-8'),
                'destination' => mb_substr($target, 0, MAX_DESTINATION_TEXT, 'UTF-8'),
                'lat' => $hasPoint ? (float) $lat : null,
                'lng' => $hasPoint ? (float) $lng : null,
                'sentAt' => (int) $sentAt,
            ];
        }
    }
}

// 給油記録。消す操作が無いので、送られてきた分を検査してから
// 下で「いま保存してある分」と足し合わせる。
if (isset($incoming['fuelEntries']) && is_array($incoming['fuelEntries'])) {
    $entries = [];
    foreach ($incoming['fuelEntries'] as $entry) {
        if (!is_array($entry)) {
            continue;
        }
        $id = isset($entry['id']) && is_string($entry['id']) ? $entry['id'] : '';
        $date = isset($entry['date']) && is_string($entry['date']) ? $entry['date'] : '';
        if ($id === '' || strlen($id) > 64 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            continue;
        }
        $liters = isset($entry['liters']) ? (float) $entry['liters'] : 0.0;
        $distance = isset($entry['distanceKm']) ? (float) $entry['distanceKm'] : -1.0;
        $amount = isset($entry['amountYen']) ? (float) $entry['amountYen'] : -1.0;
        if ($liters <= 0 || $distance < 0 || $amount < 0) {
            continue;
        }
        $entries[] = [
            'id' => $id,
            'date' => $date,
            'liters' => $liters,
            'distanceKm' => $distance,
            'amountYen' => $amount,
            'createdAt' => isset($entry['createdAt']) ? (int) $entry['createdAt'] : 0,
        ];
        if (count($entries) >= MAX_FUEL_ENTRIES) {
            break;
        }
    }
    $clean['fuelEntries'] = $entries;
}

/*
 * 給油記録は、いま保存してある分と送られてきた分を足し合わせる(idが同じものは1件)。
 * 端末のどれか1台が「記録なし」の状態で送ってきても、サーバーの記録は消えない。
 */
$storedFuel = isset($previous['fuelEntries']) && is_array($previous['fuelEntries'])
    ? $previous['fuelEntries']
    : [];
$mergedFuel = [];
foreach ([$storedFuel, $clean['fuelEntries'] ?? []] as $list) {
    foreach ($list as $entry) {
        if (!is_array($entry) || !isset($entry['id']) || !is_string($entry['id'])) {
            continue;
        }
        $mergedFuel[$entry['id']] = $entry;
    }
}
if ($mergedFuel !== []) {
    $mergedFuel = array_values($mergedFuel);
    usort($mergedFuel, static function (array $a, array $b): int {
        $byDate = strcmp((string) ($b['date'] ?? ''), (string) ($a['date'] ?? ''));
        if ($byDate !== 0) {
            return $byDate;
        }
        return ((int) ($b['createdAt'] ?? 0)) <=> ((int) ($a['createdAt'] ?? 0));
    });
    $clean['fuelEntries'] = array_slice($mergedFuel, 0, MAX_FUEL_ENTRIES);
} else {
    unset($clean['fuelEntries']);
}

if ($clean === []) {
    fail(400, 'nothing to save');
}

// 送られてこなかった項目は、いま保存してある内容をそのまま残す。
// ただし、やめた機能(YouTube・音楽の再生指示)の値は持ち越さない。
$final = $previous;
unset($final['playlists'], $final['nowPlaying']);
foreach ($clean as $field => $value) {
    $final[$field] = $value;
}

$updatedAt = (int) ($body['updatedAt'] ?? 0);
if ($updatedAt <= 0) {
    $updatedAt = (int) round(microtime(true) * 1000);
}

$payload = json_encode(
    ['updatedAt' => $updatedAt, 'settings' => $final],
    JSON_UNESCAPED_UNICODE,
);
if ($payload === false) {
    fail(500, 'could not save');
}

// 上書きする前の内容を1世代だけ控えておく(取り違えたときの戻し先)。
if ($previous !== [] && is_file($file)) {
    if (@copy($file, $file . '.bak')) {
        @chmod($file . '.bak', 0600);
    }
}

if (@file_put_contents($file, $payload, LOCK_EX) === false) {
    fail(500, 'could not save');
}
@chmod($file, 0600);

echo json_encode(['ok' => true, 'updatedAt' => $updatedAt]);
