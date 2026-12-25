// 設定の型・初期値・localStorage の読み書きをまとめた場所。
// ダッシュボード(app/page.tsx)とスマホ用設定ページ(app/settings/page.tsx)の
// 両方から使うので、片方だけ直しても食い違わないようにしている。

export type CarState = "not_departed" | "departed" | "checked_out";

/**
 * メーターの色。ターコイズは昔の名残で "green"、オレンジは "eva" という名前で保存している。
 * 中身(名前や色の作り方)は下の METER_THEMES にまとめてある。
 */
export type MeterTheme =
  | "green"
  | "blue"
  | "violet"
  | "pink"
  | "red"
  | "eva"
  | "classic"
  | "silver";

/**
 * 真ん中のメーターの形。色とは別に選べる。
 * navi は地図の入った今までの形、orbit は大きな地図のまわりに細かい目盛りの回転計。
 * 中身(名前や説明)は下の METER_DESIGNS、ORBIT の絵は app/meter-designs.tsx。
 * (前に足した ARC・SPORT などの形はやめた。保存されていたら navi に戻す)
 */
export type MeterDesign = "navi" | "orbit";

/**
 * テーマ(画面全体の雰囲気)。future は今の近未来のメーター(上の色と形を選べる)、
 * retro は80年代のデジタル、cyber は1色のサイバーパンク(80年代と同じ配置で、太い線の枠。色はメーターの色選びで変わる)。
 * 中身は下の METER_STYLES、絵は app/meter-styles.tsx。
 * (前にあった classic(本物の針のメーター)・bagua(八卦)・day(デイライト)はやめた。保存されていたら近未来に戻す)
 */
export type MeterStyle = "future" | "retro" | "cyber";

/** 満タン法の給油記録1件分。 */
export type FuelEntry = {
  id: string;
  /** 給油日 (YYYY-MM-DD)。 */
  date: string;
  liters: number;
  distanceKm: number;
  amountYen: number;
  createdAt: number;
};

/** 同期に載せる上限。古いものから落とす(通信量とサーバーの制限のため)。過去の記録をまとめて入れても数年分は残る数。 */
export const MAX_FUEL_ENTRIES = 500;

/** 給油記録の保存先(この機能より前のバージョンが使っていたキー)。 */
export const LEGACY_FUEL_LOG_KEY = "zcar-fuel-log-v1";

/** YYYY-MM-DD の日付か(給油日・車検の満了日など)。 */
export const isDateKey = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export const isValidFuelEntry = (entry: unknown): entry is FuelEntry => {
  if (!entry || typeof entry !== "object") return false;
  const { id, date, liters, distanceKm, amountYen } = entry as Partial<FuelEntry>;
  return (
    typeof id === "string" &&
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(liters) &&
    (liters as number) > 0 &&
    Number.isFinite(distanceKm) &&
    (distanceKm as number) >= 0 &&
    Number.isFinite(amountYen) &&
    (amountYen as number) >= 0
  );
};

const sanitizeFuelEntries = (value: unknown): FuelEntry[] => {
  if (!Array.isArray(value)) return [];
  return value.filter(isValidFuelEntry).map((entry) => ({
    id: entry.id,
    date: entry.date,
    liters: entry.liters,
    distanceKm: entry.distanceKm,
    amountYen: entry.amountYen,
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : Date.parse(entry.date),
  }));
};

/**
 * 給油記録は消す操作が無いので、両方を足し合わせる(idが同じものは1件)。
 * こうしておけば、車とスマホのどちらで記録しても失われない。
 */
export const mergeFuelEntries = (
  left: FuelEntry[],
  right: FuelEntry[],
): FuelEntry[] => {
  const byId = new Map<string, FuelEntry>();
  // 日付・給油量・距離・金額がすべて同じなら同じ給油とみなす
  // (車とスマホの両方で同じ給油を入れたときに二重にならないように)。
  const seen = new Set<string>();
  for (const entry of [...left, ...right]) {
    if (!isValidFuelEntry(entry)) continue;
    if (byId.has(entry.id)) {
      byId.set(entry.id, entry);
      continue;
    }
    const sameRefuel = `${entry.date}|${entry.liters}|${entry.distanceKm}|${entry.amountYen}`;
    if (seen.has(sameRefuel)) continue;
    seen.add(sameRefuel);
    byId.set(entry.id, entry);
  }
  return [...byId.values()]
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
    .slice(0, MAX_FUEL_ENTRIES);
};

/**
 * 燃費のまとめ(平均燃費・合計)に使う月(YYYY-MM)。今月の給油があれば今月、まだ無ければ
 * 記録のある最後の月にする(月の初めに燃費が「—」にならないように)。記録が無ければ今月。
 */
export const fuelSummaryMonth = (entries: FuelEntry[], today: string): string => {
  const thisMonth = today.slice(0, 7);
  let latest = "";
  for (const entry of entries) {
    const month = entry.date.slice(0, 7);
    if (month === thisMonth) return thisMonth;
    if (month < thisMonth && month > latest) latest = month;
  }
  return latest || thisMonth;
};

/** まとめの月の呼び方。今月は「今月」、ほかは「10月」(去年より前は「2025年10月」)。英語は THIS MONTH・LAST MONTH・2026.08。 */
export const fuelMonthName = (month: string, today: string) => {
  const year = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7));
  const lastMonth = thisMonth === 1 ? `${year - 1}-12` : `${year}-${String(thisMonth - 1).padStart(2, "0")}`;
  const monthYear = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  if (month === today.slice(0, 7)) return { ja: "今月", en: "THIS MONTH" };
  return {
    ja: monthYear >= year - 1 && (monthYear === year || monthNumber > thisMonth) ? `${monthNumber}月` : `${monthYear}年${monthNumber}月`,
    en: month === lastMonth ? "LAST MONTH" : month.replace("-", "."),
  };
};

/** 前のバージョンの目的地(1〜5の決まった枠)の1件分。引き継ぎにだけ使う。 */
type MapDestination = {
  /** ボタンに出す短い名前(例: ケーズ)。空なら未登録。 */
  label: string;
  /** Googleマップに渡す住所または検索語。空なら押せない。 */
  destination: string;
};

/** 前のバージョンの枠の数。 */
const MAP_DESTINATION_COUNT = 5;
/**
 * 目的地の名前の長さ(サーバー側と同じ値)。Google マップから貼った店名がそのまま入るように長めにし、
 * 画面で入りきらない所は … で省略する。
 */
export const MAX_DESTINATION_LABEL = 30;
export const MAX_DESTINATION_TEXT = 200;

/** 文字数で切る(絵文字などが途中で割れないように)。 */
const clipText = (text: string, length: number) => Array.from(text).slice(0, length).join("");

const defaultMapDestinations: MapDestination[] = [
  { label: "ケーズ", destination: "〒546-0012 大阪府大阪市東住吉区中野1丁目15-9 ケーズデンキ東住吉中野店" },
  { label: "自宅", destination: "〒573-0065 大阪府枚方市出口3丁目1-1" },
  { label: "荻野くん家", destination: "〒545-0031 大阪府大阪市阿倍野区橋本町" },
  { label: "", destination: "" },
  { label: "鳥", destination: "〒534-0024 大阪府大阪市都島区東野田町4丁目6-6" },
];

const sanitizeMapDestinations = (value: unknown): MapDestination[] => {
  // 保存されていない(この機能より前の設定)場合は、これまでの目的地を使う。
  // 配列が入っているときだけ、空欄も「未登録」として尊重する。
  if (!Array.isArray(value)) return defaultMapDestinations;
  const source = value;
  return Array.from({ length: MAP_DESTINATION_COUNT }, (_unused, index) => {
    const entry = source[index];
    if (!entry || typeof entry !== "object") return { label: "", destination: "" };
    const { label, destination } = entry as Partial<MapDestination>;
    return {
      label: (typeof label === "string" ? label : "").slice(0, MAX_DESTINATION_LABEL),
      destination: (typeof destination === "string" ? destination : "").slice(
        0,
        MAX_DESTINATION_TEXT,
      ),
    };
  });
};

/** ナビの目的地1件分。上限(MAX_PLACES)まで登録でき、並べた順に車とスマホの一覧に出る。 */
export type NavPlace = {
  /** 車とスマホで同じ場所を指すための印。 */
  id: string;
  /** 一覧や START に出す短い名前(例: ケーズ)。 */
  label: string;
  /** Googleマップに渡す住所または検索語。 */
  destination: string;
};

/** 登録できる目的地の上限(サーバー側と同じ値)。行き先はいつも一覧に足すので多めに。 */
export const MAX_PLACES = 100;

/**
 * 前のバージョンの出発(店舗)・帰宅の決まった枠を、ふつうの目的地に移したときの id。
 * 決まった値にしておくと、車とスマホが別々に移しても同じ場所になり、二重にならない
 * (★がこの枠だったときも、そのまま移した場所を指す)。
 */
export const START_TARGET_WORK = "work";
export const START_TARGET_HOME = "home";

/** 画面で「新しい目的地を足す」ときの印。目的地の id には使えない文字(+)を含める。 */
export const NEW_PLACE_KEY = "+new";

const PLACE_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** 新しい目的地の id。時刻と乱数で、車とスマホで重ならないようにする。 */
export const createPlaceId = () =>
  `p${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, "0")}`;

/**
 * 前のバージョンの1〜5の枠を、目的地の一覧に移す。
 * id は枠の番号から決めるので、車とスマホが別々に移しても同じ一覧になる。
 */
const placesFromSlots = (slots: MapDestination[]): NavPlace[] =>
  slots.flatMap((slot, index) =>
    slot.destination.trim()
      ? [
          {
            id: `slot-${index + 1}`,
            label: slot.label.trim() || `${index + 1}番`,
            destination: slot.destination.trim(),
          },
        ]
      : [],
  );

const sanitizePlaces = (value: unknown[]): NavPlace[] => {
  const cleaned: NavPlace[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const { id, label, destination } = entry as Partial<NavPlace>;
    if (typeof id !== "string" || !PLACE_ID_PATTERN.test(id) || seen.has(id)) continue;
    const target = (typeof destination === "string" ? destination : "")
      .trim()
      .slice(0, MAX_DESTINATION_TEXT);
    if (!target) continue;
    seen.add(id);
    cleaned.push({
      id,
      label: clipText((typeof label === "string" ? label : "").trim(), MAX_DESTINATION_LABEL),
      destination: target,
    });
    if (cleaned.length >= MAX_PLACES) break;
  }
  return cleaned;
};

/**
 * 保存されている目的地を読む。places があればそれを、無ければ
 * 前のバージョンの1〜5の枠(mapDestinations)から移す。
 */
const readPlaces = (value: { places?: unknown; mapDestinations?: unknown }) =>
  Array.isArray(value.places)
    ? sanitizePlaces(value.places)
    : placesFromSlots(sanitizeMapDestinations(value.mapDestinations));

/** スマホで登録したオービス1か所(車とスマホで共有。OpenStreetMap に無い分を足す)。 */
export type OrbisPoint = {
  id: string;
  /** 名前(例: 中央環状)。 */
  label: string;
  lat: number;
  lng: number;
  /** 制限速度(km/h)。分からなければ null。 */
  limit: number | null;
  /** この向き(度。北が0、東が90)へ走るときだけ知らせる。null は両方の向き。 */
  direction: number | null;
};
/** 登録できるオービスの数と、名前の長さ(サーバー側と同じ値)。 */
export const MAX_ORBIS_POINTS = 100;
export const MAX_ORBIS_LABEL = 12;

/** 制限速度として受け付ける値(km/h)。 */
export const isOrbisLimit = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 10 && value <= 140;

/** オービスの向きとして受け付ける値(0〜359度の整数)。 */
export const isOrbisDirection = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 359;

/** 保存・同期されてきたオービスの一覧を整える(壊れた値は捨てる)。 */
export const sanitizeOrbisPoints = (value: unknown): OrbisPoint[] => {
  if (!Array.isArray(value)) return [];
  const cleaned: OrbisPoint[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const { id, label, lat, lng, limit, direction } = entry as Partial<OrbisPoint>;
    if (typeof id !== "string" || !PLACE_ID_PATTERN.test(id) || seen.has(id)) continue;
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    seen.add(id);
    cleaned.push({
      id,
      label: Array.from(typeof label === "string" ? label.trim() : "").slice(0, MAX_ORBIS_LABEL).join(""),
      lat,
      lng,
      limit: isOrbisLimit(limit) ? limit : null,
      direction: isOrbisDirection(direction) ? direction : null,
    });
    if (cleaned.length >= MAX_ORBIS_POINTS) break;
  }
  return cleaned;
};

/** 速度取締区間の始まり・終わりの場所。 */
export type ZoneEnd = { lat: number; lng: number };
/** スマホで登録した速度取締区間1つ(始まりと終わりの場所。車とスマホで共有。オービスとは別の一覧)。 */
export type SpeedZone = {
  id: string;
  /** 名前(始まりの町名。例: 守口市京阪本通)。 */
  label: string;
  /** 始まり(区間の入口)と終わり(出口)。 */
  start: ZoneEnd;
  end: ZoneEnd;
  /** 制限速度(km/h)。分からなければ null。 */
  limit: number | null;
  /** true は始まり→終わりの向きに走るときだけ知らせる。false は両方の向き。 */
  oneWay: boolean;
};
/** 登録できる速度取締区間の数(サーバー側と同じ値)。名前の長さはオービスと同じ。 */
export const MAX_SPEED_ZONES = 50;

/** 場所として受け付ける値(緯度・経度)。 */
const isZoneEnd = (value: unknown): value is ZoneEnd => {
  const point = value as Partial<ZoneEnd> | null;
  return (
    !!point &&
    typeof point === "object" &&
    typeof point.lat === "number" &&
    typeof point.lng === "number" &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180
  );
};

/** 保存・同期されてきた速度取締区間の一覧を整える(壊れた値は捨てる)。 */
export const sanitizeSpeedZones = (value: unknown): SpeedZone[] => {
  if (!Array.isArray(value)) return [];
  const cleaned: SpeedZone[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const { id, label, start, end, limit, oneWay } = entry as Partial<SpeedZone>;
    if (typeof id !== "string" || !PLACE_ID_PATTERN.test(id) || seen.has(id)) continue;
    if (!isZoneEnd(start) || !isZoneEnd(end)) continue;
    seen.add(id);
    cleaned.push({
      id,
      label: Array.from(typeof label === "string" ? label.trim() : "").slice(0, MAX_ORBIS_LABEL).join(""),
      start: { lat: start.lat, lng: start.lng },
      end: { lat: end.lat, lng: end.lng },
      limit: isOrbisLimit(limit) ? limit : null,
      oneWay: oneWay === true,
    });
    if (cleaned.length >= MAX_SPEED_ZONES) break;
  }
  return cleaned;
};

/** 前のバージョンの出発(店舗)・帰宅の枠の住所(いまは使わない。読んだら目的地に移す)。 */
type LegacyStops = { storeName?: unknown; storeDest?: unknown; homeDest?: unknown };
const LEGACY_STOP_FIELDS = ["storeName", "storeDest", "homeDest"] as const;
const legacyText = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** 出発(店舗)・帰宅の枠に、まだ住所が残っているか。 */
const hasLegacyStops = (value: LegacyStops | null | undefined) =>
  !!value && LEGACY_STOP_FIELDS.some((field) => legacyText(value[field]) !== "");

/**
 * 出発(店舗)・帰宅の枠の住所を、目的地の一覧の先頭に移す(一覧の一番上にあったので)。
 * 帰宅は「自宅」、出発は「店舗」という名前にする。その id の場所がもうあれば移さない
 * (もう移してある)。一覧がいっぱいなら、入る分だけ移す。
 */
const withLegacyStops = (places: NavPlace[], value: LegacyStops): NavPlace[] => {
  const moved: NavPlace[] = [];
  const work = legacyText(value.storeDest) || legacyText(value.storeName);
  if (work && !places.some((place) => place.id === START_TARGET_WORK)) {
    moved.push({ id: START_TARGET_WORK, label: "店舗", destination: work.slice(0, MAX_DESTINATION_TEXT) });
  }
  const home = legacyText(value.homeDest);
  if (home && !places.some((place) => place.id === START_TARGET_HOME)) {
    moved.push({ id: START_TARGET_HOME, label: "自宅", destination: home.slice(0, MAX_DESTINATION_TEXT) });
  }
  return [...moved.slice(0, Math.max(0, MAX_PLACES - places.length)), ...places];
};

/**
 * サーバーに出発(店舗)・帰宅の枠の住所が残っていたら、同期の「比べる元」に使う
 * サーバーの元の値(移す前の一覧と、枠の住所)を返す。これを元にすると、手元(移したあと)
 * との違いとして、移した一覧と空の枠がサーバーへ送られ、サーバーからも枠が消える。
 */
export const legacyStopsBase = (value: unknown): Record<string, string> | null => {
  if (!value || typeof value !== "object") return null;
  const raw = value as LegacyStops & { places?: unknown };
  if (!hasLegacyStops(raw) || !Array.isArray(raw.places)) return null;
  return {
    ...Object.fromEntries(
      LEGACY_STOP_FIELDS.map((field) => [field, JSON.stringify(typeof raw[field] === "string" ? raw[field] : "")]),
    ),
    places: JSON.stringify(sanitizePlaces(raw.places)),
  };
};

/** 一覧に出す名前。名前が空なら住所の頭を使う。 */
export const placeLabel = (place: NavPlace) =>
  place.label.trim() || clipText(place.destination.trim(), MAX_DESTINATION_LABEL).trim();

/**
 * 画面に出す住所。行き先が「名前 住所」(Google マップから貼った場所)なら、名前の分は外す
 * (名前を二度出さない)。
 */
export const placeAddress = (label: string, destination: string) =>
  label && destination.startsWith(`${label} `) && destination.length > label.length + 1
    ? destination.slice(label.length + 1)
    : destination;

/** START で選べる行き先1件分(登録した目的地か、今回だけの行き先)。 */
export type NavChoice = {
  /** 目的地の id。START の行き先(startTarget)にそのまま入る(今回だけの行き先は入れない)。 */
  key: string;
  label: string;
  destination: string;
  /** 今回だけの行き先(一覧に登録していない)なら true。 */
  once?: boolean;
};

/** 目的地を、車とスマホで同じ並び(登録した順・並び替えた順)にする。 */
export const listNavChoices = (settings: Pick<Settings, "places">): NavChoice[] =>
  settings.places.map((place) => ({
    key: place.id,
    label: placeLabel(place),
    destination: place.destination,
  }));

/** いま START で案内する行き先(★)。★の場所が無くなっていたら、住所のある最初のもの。 */
export const resolveStartTarget = (choices: NavChoice[], startTarget: string) => {
  const usable = choices.filter((choice) => choice.destination);
  return usable.find((choice) => choice.key === startTarget) ?? usable[0] ?? null;
};

/**
 * 目的地を1件保存する。key が目的地の id ならその場所を直し、null なら新しい目的地として足す。
 * 住所を空にすると、その目的地を消す。消した場所が★だったときは★を外す
 * (★が無いときは、一覧の一番上が START の行き先になる)。
 */
export const saveNavChoice = (
  settings: Settings,
  key: string | null,
  draft: { label: string; destination: string },
): Settings => {
  const destination = draft.destination.trim().slice(0, MAX_DESTINATION_TEXT);
  const label = clipText(draft.label.trim(), MAX_DESTINATION_LABEL);
  if (key === null) {
    if (!destination || settings.places.length >= MAX_PLACES) return settings;
    return {
      ...settings,
      places: [...settings.places, { id: createPlaceId(), label, destination }],
    };
  }
  if (!destination) {
    return {
      ...settings,
      places: settings.places.filter((place) => place.id !== key),
      startTarget: settings.startTarget === key ? "" : settings.startTarget,
    };
  }
  return {
    ...settings,
    places: settings.places.map((place) =>
      place.id === key ? { ...place, label, destination } : place,
    ),
  };
};

/**
 * 行き先を目的地の一覧に足して、★(START の行き先)にする(Google マップから貼ったとき・車の「最近」から
 * 選んだとき)。同じ行き先がもうあれば足さずに、そこへ★を移す。★が移るので、今回だけの行き先は消す。
 * 一覧がいっぱいで足せないときと、行き先が空のときは、そのまま返す。
 */
export const addStarredPlace = (
  settings: Settings,
  draft: { label: string; destination: string },
  id: string = createPlaceId(),
): Settings => {
  const destination = draft.destination.trim().slice(0, MAX_DESTINATION_TEXT);
  if (!destination) return settings;
  const same = settings.places.find((place) => place.destination === destination);
  if (same) return { ...settings, startTarget: same.id, trip: null };
  if (settings.places.length >= MAX_PLACES) return settings;
  return {
    ...settings,
    places: [...settings.places, { id, label: clipText(draft.label.trim(), MAX_DESTINATION_LABEL), destination }],
    startTarget: id,
    trip: null,
  };
};

/**
 * 車載機の VOICE LOG で、B さんの候補を足す(俊介さん 2026-12-11)。
 * star が true(SET)なら ★ にして START の行き先に、false(SEND)なら一覧に足すだけ。
 * id は B さんの受け口(bdest.php)と同じく「b」で始める(一覧に B の札が出る)。同じ行き先が既にあれば足さない。
 */
export const addPlaceFromB = (settings: Settings, draft: { label: string; destination: string }, star: boolean): Settings => {
  const destination = draft.destination.trim().slice(0, MAX_DESTINATION_TEXT);
  if (!destination) return settings;
  const same = settings.places.find((place) => place.destination === destination);
  if (same) return star ? { ...settings, startTarget: same.id, trip: null } : settings;
  if (settings.places.length >= MAX_PLACES) return settings;
  const id = `b${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, "0")}`;
  const places = [...settings.places, { id, label: clipText(draft.label.trim(), MAX_DESTINATION_LABEL), destination }];
  return star ? { ...settings, places, startTarget: id, trip: null } : { ...settings, places };
};

/**
 * 目的地を1つ上(-1)か下(+1)へ動かす。一番上・一番下からは、それ以上動かさない。
 * ★を付けていない(一番上が START になっている)ときも、★はいまの場所に付けたままにする
 * (並び替えで START の行き先が変わらないように)。
 */
export const moveNavChoice = (settings: Settings, key: string, step: -1 | 1): Settings => {
  const from = settings.places.findIndex((place) => place.id === key);
  const to = from + step;
  if (from < 0 || to < 0 || to >= settings.places.length) return settings;
  const places = [...settings.places];
  [places[from], places[to]] = [places[to], places[from]];
  const starred = resolveStartTarget(listNavChoices(settings), settings.startTarget);
  return { ...settings, places, startTarget: starred ? starred.key : settings.startTarget };
};

/**
 * 今回だけの行き先(一度きり。食事のお店など)。目的地の一覧には足さず、あるあいだは
 * START がここへ案内する。着いたら(車が近くで遅くなったら)消え、START は★の場所に戻る。
 * 行かなくても TRIP_TTL_MS たつと消える。
 */
export type NavTrip = {
  id: string;
  /** 名前(お店の名前など)。 */
  label: string;
  /** Googleマップに渡す住所または検索語。 */
  destination: string;
  /** その場所(着いたかを見るのに使う)。分からなければ null。 */
  lat: number | null;
  lng: number | null;
  /** 送った時刻(ミリ秒)。 */
  sentAt: number;
};

/** 今回だけの行き先の名前の長さ(サーバー側の MAX_TRIP_LABEL と同じ値)。 */
export const MAX_TRIP_LABEL = 20;

/** 今回だけの行き先は、行かなくてもこの時間で消える(ミリ秒)。 */
export const TRIP_TTL_MS = 12 * 60 * 60 * 1000;

/** 新しい今回だけの行き先の id。 */
export const createTripId = () =>
  `t${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, "0")}`;

/** 保存・同期されてきた今回だけの行き先を整える(壊れていれば null)。 */
export const sanitizeTrip = (value: unknown): NavTrip | null => {
  if (!value || typeof value !== "object") return null;
  const { id, label, destination, lat, lng, sentAt } = value as Partial<NavTrip>;
  if (typeof id !== "string" || !PLACE_ID_PATTERN.test(id)) return null;
  if (typeof destination !== "string" || !destination.trim()) return null;
  if (typeof sentAt !== "number" || !Number.isFinite(sentAt) || sentAt <= 0) return null;
  const point =
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180;
  return {
    id,
    label: clipText(typeof label === "string" ? label.trim() : "", MAX_TRIP_LABEL),
    destination: clipText(destination.trim(), MAX_DESTINATION_TEXT),
    lat: point ? lat : null,
    lng: point ? lng : null,
    sentAt,
  };
};

/** 今回だけの行き先を作る。行き先が空なら null。 */
export const createTrip = (draft: {
  label: string;
  destination: string;
  lat?: number | null;
  lng?: number | null;
}): NavTrip | null =>
  sanitizeTrip({ id: createTripId(), ...draft, sentAt: Date.now() });

/** 今回だけの行き先を、START で選べる1件の形にする。 */
export const tripChoice = (trip: NavTrip): NavChoice => ({
  key: trip.id,
  label: trip.label || clipText(trip.destination, MAX_DESTINATION_LABEL),
  destination: trip.destination,
  once: true,
});

/**
 * 今回だけの行き先の住所(画面に出す分)。行き先は「名前 住所」(ナビが店を見つけやすい)なので、
 * 名前と同じ頭は外して、名前を二度出さない。
 */
export const tripAddress = (trip: NavTrip) =>
  trip.label && trip.destination.startsWith(`${trip.label} `)
    ? trip.destination.slice(trip.label.length + 1)
    : trip.destination;

/** START で案内する行き先。今回だけの行き先があればそこ、無ければ★の場所。 */
export const resolveNavTarget = (
  settings: Pick<Settings, "places" | "startTarget" | "trip">,
): NavChoice | null =>
  settings.trip
    ? tripChoice(settings.trip)
    : resolveStartTarget(listNavChoices(settings), settings.startTarget);

/** 今回だけの行き先が、もう目的地の一覧にあるか(同じ行き先)。 */
export const tripRegistered = (settings: Pick<Settings, "places" | "trip">) =>
  settings.trip !== null &&
  settings.places.some((place) => place.destination === settings.trip?.destination);

/**
 * 今回だけの行き先を、目的地の一覧にも登録する(次からも選べるように)。
 * 今回の行き先(START)はそのまま。着いたら今回だけの分は消え、★は元の場所のまま。
 * もう一覧にあるか、一覧がいっぱいなら、そのまま返す。
 */
export const registerTrip = (settings: Settings): Settings => {
  const trip = settings.trip;
  if (!trip || tripRegistered(settings) || settings.places.length >= MAX_PLACES) return settings;
  const label = clipText(trip.label, MAX_DESTINATION_LABEL);
  return {
    ...settings,
    places: [...settings.places, { id: createPlaceId(), label, destination: trip.destination }],
  };
};

/**
 * 送る前に、今回だけの行き先を最新に重ねる。自分で消した(着いた・× を押した)ときは、
 * サーバーにあるのが前と同じ行き先のときだけ消す。そのあいだにもう片方(ショートカットなど)から
 * 新しい行き先が届いていたら、そちらを残す。before は「前回サーバーと一致していた行き先」。
 */
export const mergeChangedTrip = (
  mine: NavTrip | null,
  before: NavTrip | null,
  latest: NavTrip | null | undefined,
): NavTrip | null => {
  if (mine !== null || !latest) return mine;
  return latest.id === before?.id ? null : latest;
};

export type Settings = {
  /** 前のバージョンの出発(店舗)・帰宅の枠。読んだら目的地に移すので、いつも空。 */
  storeName: string;
  storeDest: string;
  start: string;
  homeDest: string;
  googleRoutesApiKey: string;
  carId: string;
  state: CarState;
  departedAt: string;
  checkedOutAt: string;
  meterTheme: MeterTheme;
  /** 真ん中のメーターの形。 */
  meterDesign: MeterDesign;
  /** テーマ(画面全体の雰囲気)。色と形は、近未来のテーマのときに使う。 */
  meterStyle: MeterStyle;
  /** 設定同期の合言葉。空なら同期しない。端末内だけに保存し、送信内容には含めない。 */
  syncKey: string;
  /** 車とつないだ時刻(0なら未接続)。端末ごとの値なので同期しない。 */
  pairedAt: number;
  /**
   * iPhone の「ショートカット」から目的地を送るための鍵(目的地を足すことしかできない)。
   * この端末だけに保存し、同期しない。車とつなぎ直したら作り直す。
   */
  shareToken: string;
  /** CarPlay 用の、停めた場所の送り先の鍵(この端末だけ。同期しない)。空ならまだ作っていない。 */
  parkToken: string;
  /** 最後に同期できた内容の時刻(ミリ秒)。これより新しいものが来たら取り込む。 */
  syncedAt: number;
  /** ナビの目的地(並べた順)。車とスマホのどちらからでも足せる。 */
  places: NavPlace[];
  /** 車の START で案内する目的地の id(★)。空なら一覧の一番上。 */
  startTarget: string;
  /** 今回だけの行き先(一覧に登録しない)。あるあいだは START がここへ案内する。 */
  trip: NavTrip | null;
  /** スマホで登録したオービス(車の地図で知らせる。OpenStreetMap の分とは別)。 */
  orbis: OrbisPoint[];
  /** スマホで登録した速度取締区間(車の地図で知らせる)。 */
  speedZones: SpeedZone[];
  /** 満タン法の給油記録。車とスマホのどちらで記録しても共有する。 */
  fuelEntries: FuelEntry[];
  /** 車検の満了日(YYYY-MM-DD)。空なら未登録。車とスマホで共有する。 */
  inspectionDue: string;
  /** 前回オイルを替えた日(YYYY-MM-DD)。空なら未登録。車とスマホで共有する。 */
  oilChangedOn: string;
  /** 入れたオイルの種類・最後に替えたフィルターの型番とその日。空なら未登録。車とスマホで共有する。 */
  oilType: string;
  oilFilter: string;
  oilFilterOn: string;
  /** オイル交換のメモ。 */
  oilMemo: string;
};

export const defaults: Settings = {
  storeName: "",
  storeDest: "",
  start: "10:00",
  homeDest: "",
  googleRoutesApiKey: "",
  carId: "Tanto",
  state: "not_departed",
  departedAt: "",
  checkedOutAt: "",
  meterTheme: "green",
  meterDesign: "navi",
  meterStyle: "future",
  syncKey: "",
  pairedAt: 0,
  shareToken: "",
  parkToken: "",
  syncedAt: 0,
  places: placesFromSlots(defaultMapDestinations),
  startTarget: "",
  trip: null,
  orbis: [],
  speedZones: [],
  fuelEntries: [],
  inspectionDue: "",
  oilChangedOn: "",
  oilType: "",
  oilFilter: "",
  oilFilterOn: "",
  oilMemo: "",
};

/** サーバーと共有する項目。走行状態やAPIキーは端末ごとなので送らない。 */
export const SYNCED_FIELDS = [
  "meterTheme",
  "meterDesign",
  "meterStyle",
  "storeName",
  "storeDest",
  "start",
  "homeDest",
  "carId",
  "places",
  "startTarget",
  "trip",
  "orbis",
  "speedZones",
  "fuelEntries",
  "inspectionDue",
  "oilChangedOn",
  "oilType",
  "oilFilter",
  "oilFilterOn",
  "oilMemo",
] as const;

export type SyncedSettings = Pick<Settings, (typeof SYNCED_FIELDS)[number]>;

export const SYNC_ENDPOINT = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/settings.php`;

/** 合言葉は短すぎると総当たりされるので下限を設ける(PHP側と同じ値)。 */
export const MIN_SYNC_KEY_LENGTH = 8;

/**
 * 合言葉を自動生成する。人が読む必要はないので、紛らわしい文字を除いた
 * 32文字のランダム文字列にする(推測されないだけの長さを確保)。
 */
export const generateSyncKey = () => {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint32Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
};

/**
 * 合言葉を他の端末へ渡すためのURL。合言葉は「#」より後ろ(フラグメント)に
 * 置く。フラグメントはサーバーへ送信されないので、アクセスログに残らない。
 */
export const buildSyncHandoffUrl = (key: string) =>
  `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/settings/#k=${encodeURIComponent(key)}`;

/** 受け取ったURLのフラグメントから合言葉を取り出す。無ければ null。 */
export const readSyncKeyFromHash = (hash: string) => {
  const match = /(?:^#|&)k=([^&]+)/.exec(hash);
  if (!match) return null;
  try {
    const key = decodeURIComponent(match[1]).trim();
    return key.length >= MIN_SYNC_KEY_LENGTH ? key : null;
  } catch {
    return null;
  }
};

const postSync = async (payload: Record<string, unknown>) => {
  const response = await fetch(SYNC_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`sync failed: ${response.status}`);
  return (await response.json()) as {
    ok: boolean;
    settings?: SyncedSettings | null;
    updatedAt?: number;
  };
};

/**
 * サーバーから戻ってきた内容を、そのまま信用せず整えてから取り込む。
 * (壊れた値が1件でも入ると画面が崩れるため)
 */
export const sanitizeSyncedSettings = (
  value: Partial<SyncedSettings> | null | undefined,
): Partial<SyncedSettings> => {
  if (!value || typeof value !== "object") return {};
  const cleaned: Partial<SyncedSettings> = {};
  for (const field of SYNCED_FIELDS) {
    if (field === "places" || field === "fuelEntries" || field === "orbis" || field === "speedZones") continue;
    const entry = value[field];
    if (typeof entry === "string") cleaned[field] = entry as never;
  }
  if (isMeterTheme(cleaned.meterTheme)) {
    cleaned.meterTheme = cleaned.meterTheme;
  } else {
    delete cleaned.meterTheme;
  }
  if (!isMeterDesign(cleaned.meterDesign)) delete cleaned.meterDesign;
  if (!isMeterStyle(cleaned.meterStyle)) delete cleaned.meterStyle;
  // 車検・オイル交換の日は、日付の形だけ受け取る(空は「未登録に戻した」)。
  for (const field of ["inspectionDue", "oilChangedOn", "oilFilterOn"] as const) {
    const day = cleaned[field];
    if (day !== undefined && day !== "" && !isDateKey(day)) delete cleaned[field];
  }
  // サーバーにまだ一覧が無ければ、前のバージョンの1〜5の枠から移す。
  // 出発(店舗)・帰宅の枠に住所が残っていれば、目的地に移して枠は空にする。
  const legacy = value as { places?: unknown; mapDestinations?: unknown };
  if (Array.isArray(legacy.places) || Array.isArray(legacy.mapDestinations)) {
    cleaned.places = withLegacyStops(readPlaces(legacy), value);
    for (const field of LEGACY_STOP_FIELDS) {
      if (field in cleaned) cleaned[field] = "";
    }
  }
  if (Array.isArray(value.fuelEntries)) {
    cleaned.fuelEntries = sanitizeFuelEntries(value.fuelEntries);
  }
  if (Array.isArray(value.orbis)) {
    cleaned.orbis = sanitizeOrbisPoints(value.orbis);
  }
  if (Array.isArray(value.speedZones)) {
    cleaned.speedZones = sanitizeSpeedZones(value.speedZones);
  }
  // 今回だけの行き先(null は「消した」)。
  if ("trip" in value) {
    cleaned.trip = sanitizeTrip(value.trip);
  }
  return cleaned;
};

/** サーバーに置いてある設定を読む。まだ何も無ければ settings は null。 */
export const fetchSharedSettings = async (key: string) =>
  postSync({ key });

/**
 * 車とスマホのどちらからでも変えられる項目(給油記録は別に足し合わせる)。
 * 片方で変えた項目だけを送るので、もう片方の変更を古い値で上書きしない。
 */
export const SHARED_EDIT_FIELDS = [
  "meterTheme",
  "meterDesign",
  "meterStyle",
  "storeName",
  "storeDest",
  "homeDest",
  "places",
  "startTarget",
  "trip",
  "orbis",
  "speedZones",
  "inspectionDue",
  "oilChangedOn",
  "oilType",
  "oilFilter",
  "oilFilterOn",
  "oilMemo",
] as const;
export type SharedEditField = (typeof SHARED_EDIT_FIELDS)[number];

/**
 * 目的地の一覧は1項目なので、送る前に最新の一覧を取り直し、自分で変えた分
 * (足した・直した・消した場所)だけをその上に重ねる。もう片方で足した場所を
 * 消さないため。before は「前回サーバーと一致していた一覧」。
 */
const mergeChangedList = <T extends { id: string }>(
  mine: T[],
  before: T[] | null,
  latest: T[] | undefined,
  same: (left: T, right: T) => boolean,
  max: number,
): T[] => {
  if (!before || !latest) return mine;
  const beforeById = new Map(before.map((item) => [item.id, item]));
  const mineById = new Map(mine.map((item) => [item.id, item]));
  const added = mine.filter((item) => !beforeById.has(item.id));
  const merged: T[] = [];
  const known = new Set<string>();
  const keep = (item: T) => {
    if (known.has(item.id)) return;
    known.add(item.id);
    merged.push(item);
  };
  for (const item of latest) {
    const was = beforeById.get(item.id);
    const now = mineById.get(item.id);
    // 自分で消したものは外し、自分で直したものは自分の内容にする。
    // 中身はそのままで id だけ新しくしたもの(前のバージョンで、出発・帰宅を消して
    // 1〜5の枠とのつながりを切ったとき)は、元の位置に置く。
    if (was && !now) {
      const renamed = added.find((other) => !known.has(other.id) && same(other, was));
      if (renamed) keep(renamed);
      continue;
    }
    keep(was && now && !same(was, now) ? now : item);
  }
  // 自分で足したものを後ろに足す。
  for (const item of added) keep(item);
  // 自分で並び替えた(前回そろっていた一覧と、共通のものの順番が違う)ときは、自分の並びにする。
  // もう片方で足したもの(自分の一覧に無い)は、後ろにそのまま残す。
  const sharedOrder = before.filter((item) => mineById.has(item.id)).map((item) => item.id);
  const mineOrder = mine.filter((item) => beforeById.has(item.id)).map((item) => item.id);
  if (sharedOrder.join("\n") !== mineOrder.join("\n")) {
    const rank = new Map(mine.map((item, index) => [item.id, index]));
    merged.sort(
      (left, right) =>
        (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER),
    );
  }
  return merged.slice(0, max);
};

export const mergeChangedPlaces = (
  mine: NavPlace[],
  before: NavPlace[] | null,
  latest: NavPlace[] | undefined,
): NavPlace[] =>
  mergeChangedList(
    mine,
    before,
    latest,
    (left, right) => left.label === right.label && left.destination === right.destination,
    MAX_PLACES,
  );

/** オービスの一覧も、目的地と同じように、自分で変えた分だけを最新に重ねる。 */
export const mergeChangedOrbis = (
  mine: OrbisPoint[],
  before: OrbisPoint[] | null,
  latest: OrbisPoint[] | undefined,
): OrbisPoint[] =>
  mergeChangedList(
    mine,
    before,
    latest,
    (left, right) =>
      left.label === right.label &&
      left.lat === right.lat &&
      left.lng === right.lng &&
      left.limit === right.limit &&
      left.direction === right.direction,
    MAX_ORBIS_POINTS,
  );

/** 速度取締区間の一覧も、目的地と同じように、自分で変えた分だけを最新に重ねる。 */
const sameZoneEnd = (left: ZoneEnd, right: ZoneEnd) => left.lat === right.lat && left.lng === right.lng;
export const mergeChangedSpeedZones = (
  mine: SpeedZone[],
  before: SpeedZone[] | null,
  latest: SpeedZone[] | undefined,
): SpeedZone[] =>
  mergeChangedList(
    mine,
    before,
    latest,
    (left, right) =>
      left.label === right.label &&
      sameZoneEnd(left.start, right.start) &&
      sameZoneEnd(left.end, right.end) &&
      left.limit === right.limit &&
      left.oneWay === right.oneWay,
    MAX_SPEED_ZONES,
  );

/** 指定した項目だけをサーバーへ送る(送らなかった項目はサーバー側でそのまま残る)。 */
export const pushSyncedFields = async (
  key: string,
  fields: Partial<SyncedSettings>,
) =>
  postSync({
    key,
    updatedAt: Date.now(),
    settings: fields,
  });

/**
 * 給油記録だけをサーバーへ送る。
 * サーバーは届いた記録をいまの記録に足し合わせ、ほかの項目はそのまま残す。
 */
export const pushFuelEntries = async (key: string, fuelEntries: FuelEntry[]) =>
  postSync({
    key,
    updatedAt: Date.now(),
    settings: { fuelEntries },
  });

export const SETTINGS_STORAGE_KEY = "zcar";

export type MeterThemeInfo = {
  id: MeterTheme;
  name: string;
  /** スマホの色選びに出す説明。 */
  caption: string;
  /** 車の色選びに出す説明(英語)。 */
  captionEn: string;
  /** 上のバーに出す短い名前。 */
  shortJa: string;
  shortEn: string;
  /**
   * true は、ターコイズと同じ盤面に色をかけて作る色。色の値は globals.css の
   * .zt-<id> にまとめてあり、画面には meter-tinted と zt-<id> のクラスを付ける。
   * ターコイズとオレンジは、それぞれ専用の書き方で作ってある。
   */
  tinted: boolean;
};

/** 色選びに並べる順(色相の順に一周し、最後に色の無いシルバー)。 */
export const METER_THEMES: MeterThemeInfo[] = [
  {
    id: "green",
    name: "TURQUOISE BLUE",
    caption: "ターコイズ・コックピット",
    captionEn: "TURQUOISE COCKPIT THEME",
    shortJa: "ターコイズ",
    shortEn: "TURQUOISE",
    tinted: false,
  },
  {
    id: "blue",
    name: "COBALT BLUE",
    caption: "ミッドナイト・コックピット",
    captionEn: "MIDNIGHT COCKPIT",
    shortJa: "ブルー",
    shortEn: "BLUE",
    tinted: true,
  },
  {
    id: "violet",
    name: "ULTRA VIOLET",
    caption: "ネオン・コックピット",
    captionEn: "NEON COCKPIT",
    shortJa: "バイオレット",
    shortEn: "VIOLET",
    tinted: true,
  },
  {
    id: "pink",
    name: "NEON PINK",
    caption: "ナイトクルーズ・コックピット",
    captionEn: "NIGHT CRUISE COCKPIT",
    shortJa: "ピンク",
    shortEn: "PINK",
    tinted: true,
  },
  {
    id: "red",
    name: "CRIMSON RED",
    caption: "スポーツ・コックピット",
    captionEn: "SPORTS COCKPIT",
    shortJa: "レッド",
    shortEn: "RED",
    tinted: true,
  },
  {
    id: "eva",
    name: "PATTERN ORANGE",
    caption: "コマンドルーム・コックピット",
    captionEn: "COMMAND ROOM COCKPIT",
    shortJa: "オレンジ",
    shortEn: "ORANGE",
    tinted: false,
  },
  {
    id: "classic",
    name: "CLASSIC GREEN",
    caption: "オリジナル・コックピット",
    captionEn: "ORIGINAL COCKPIT",
    shortJa: "グリーン",
    shortEn: "GREEN",
    tinted: true,
  },
  {
    id: "silver",
    name: "ICE SILVER",
    caption: "ステルス・コックピット",
    captionEn: "STEALTH COCKPIT",
    shortJa: "シルバー",
    shortEn: "SILVER",
    tinted: true,
  },
];

/** 色の説明を引く。知らない名前ならターコイズ。 */
export const meterThemeInfo = (id: string): MeterThemeInfo =>
  METER_THEMES.find((theme) => theme.id === id) ?? METER_THEMES[0];

const isMeterTheme = (value: unknown): value is MeterTheme =>
  METER_THEMES.some((theme) => theme.id === value);

export type MeterDesignInfo = {
  id: MeterDesign;
  name: string;
  /** スマホの形選びに出す説明。 */
  caption: string;
  /** 車の形選びに出す説明(英語)。 */
  captionEn: string;
};

/** 形選びに並べる順。最初は地図の入った今の形。 */
export const METER_DESIGNS: MeterDesignInfo[] = [
  { id: "navi", name: "NAVI GAUGE", caption: "地図つき(今までの形)", captionEn: "MAP + TACHOMETER" },
  { id: "orbit", name: "ORBIT NAVI", caption: "大きな地図と回転計", captionEn: "MAP + DENSE TACHO" },
];

/** 形の説明を引く。知らない名前なら今の形(NAVI)。 */
export const meterDesignInfo = (id: string): MeterDesignInfo =>
  METER_DESIGNS.find((design) => design.id === id) ?? METER_DESIGNS[0];

const isMeterDesign = (value: unknown): value is MeterDesign =>
  METER_DESIGNS.some((design) => design.id === value);

export type MeterStyleInfo = {
  id: MeterStyle;
  name: string;
  /** スマホのテーマ選びに出す説明。 */
  caption: string;
  /** 車のテーマ選びに出す説明(英語)。 */
  captionEn: string;
  /** 上のバーに出す短い名前。 */
  shortJa: string;
  shortEn: string;
};

/** テーマ選びに並べる順。最初は今の近未来のメーター。 */
export const METER_STYLES: MeterStyleInfo[] = [
  { id: "future", name: "FUTURE", caption: "近未来(色と形を選べる)", captionEn: "NEON COCKPIT", shortJa: "近未来", shortEn: "FUTURE" },
  { id: "retro", name: "DIGITAL 80s", caption: "80年代のデジタル", captionEn: "RETRO DIGITAL DASH", shortJa: "80年代", shortEn: "80s" },
  { id: "cyber", name: "CYBER", caption: "1色のサイバーパンク", captionEn: "NEON CYBER HUD", shortJa: "サイバー", shortEn: "CYBER" },
];

/** テーマの説明を引く。知らない名前なら近未来。 */
export const meterStyleInfo = (id: string): MeterStyleInfo =>
  METER_STYLES.find((style) => style.id === id) ?? METER_STYLES[0];

const isMeterStyle = (value: unknown): value is MeterStyle =>
  METER_STYLES.some((style) => style.id === value);

/** 前のバージョンが保存していた、もう使わない項目(目的地の枠は places に移してから消す)。 */
const OBSOLETE_SETTINGS_FIELDS = ["playlists", "nowPlaying", "mapDestinations"];

/** 保存済みの設定を読む。壊れていたり廃止した値だった場合は初期値に寄せる。 */
export const readSettings = (): Settings => {
  if (typeof window === "undefined") return defaults;
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(SETTINGS_STORAGE_KEY) || "{}",
    ) as Partial<Settings> & Record<string, unknown>;
    // 目的地は、前のバージョンの1〜5の枠(mapDestinations)と、出発(店舗)・帰宅の枠からも移す。
    const places = withLegacyStops(readPlaces(stored), stored);
    // やめた機能(YouTube・音楽の再生指示)と、移し終えた古い目的地は持ち越さない。
    for (const field of OBSOLETE_SETTINGS_FIELDS) delete stored[field];
    return {
      ...defaults,
      ...stored,
      carId:
        !stored.carId || stored.carId === "CAR-01" ? defaults.carId : stored.carId,
      // 知らない色(前に廃止した AURORA VIOLET など)が保存されていたら初期値に戻す。
      meterTheme: isMeterTheme(stored.meterTheme)
        ? stored.meterTheme
        : defaults.meterTheme,
      meterDesign: isMeterDesign(stored.meterDesign)
        ? stored.meterDesign
        : defaults.meterDesign,
      meterStyle: isMeterStyle(stored.meterStyle) ? stored.meterStyle : defaults.meterStyle,
      syncKey: typeof stored.syncKey === "string" ? stored.syncKey : "",
      pairedAt: typeof stored.pairedAt === "number" ? stored.pairedAt : 0,
      shareToken: typeof stored.shareToken === "string" ? stored.shareToken : "",
      parkToken: typeof stored.parkToken === "string" ? stored.parkToken : "",
      syncedAt: Number.isFinite(stored.syncedAt) ? Number(stored.syncedAt) : 0,
      places,
      storeName: "",
      storeDest: "",
      homeDest: "",
      startTarget: typeof stored.startTarget === "string" ? stored.startTarget : "",
      trip: sanitizeTrip(stored.trip),
      orbis: sanitizeOrbisPoints(stored.orbis),
      speedZones: sanitizeSpeedZones(stored.speedZones),
      inspectionDue: isDateKey(stored.inspectionDue) ? stored.inspectionDue : "",
      oilChangedOn: isDateKey(stored.oilChangedOn) ? stored.oilChangedOn : "",
      oilType: typeof stored.oilType === "string" ? stored.oilType.slice(0, 60) : "",
      oilFilter: typeof stored.oilFilter === "string" ? stored.oilFilter.slice(0, 60) : "",
      oilFilterOn: isDateKey(stored.oilFilterOn) ? stored.oilFilterOn : "",
      oilMemo: typeof stored.oilMemo === "string" ? stored.oilMemo.slice(0, 120) : "",
      // 古いバージョンは給油記録を別のキーに置いていたので、そこからも拾う。
      fuelEntries: mergeFuelEntries(
        sanitizeFuelEntries(stored.fuelEntries),
        sanitizeFuelEntries(readLegacyFuelEntries()),
      ),
    };
  } catch {
    return defaults;
  }
};

const readLegacyFuelEntries = (): unknown => {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(window.localStorage.getItem(LEGACY_FUEL_LOG_KEY) || "[]");
  } catch {
    return [];
  }
};

export const writeSettings = (settings: Settings) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // プライベートブラウズなどで保存できない場合は黙って諦める。
  }
};

/**
 * スマホ判定のしきい値(px)。画面の「長い方」の辺がこれ未満ならスマホとみなす。
 *
 * 短い方の辺で判定していたが、車載機のブラウザは上のアドレスバーの分だけ
 * 縦が削られるため、600pxの画面でも短辺が500pxを下回ってスマホと誤判定
 * されることがあった。長辺なら削られないので、車載機(1024px)とスマホを分けられる。
 * ただし iPhone 17 Pro Max は長辺が956pxあるので、iPhone は大きさに関係なく
 * スマホとして扱う(判定する所ではどこも iPhone かどうかも見る)。
 * この値は layout.tsx の先読みスクリプトでも使う。
 */
export const PHONE_LONG_EDGE_MAX = 940;

/** スマホでダッシュボードを開いたままにする印(そのタブの間だけ)。 */
export const PHONE_SETUP_SKIP_KEY = "zcar-skip-setup";

/**
 * 「この端末は車載機」という印。一度付けば設定ページへ送られなくなる。
 * 画面の大きさに関係なく効くので、車載機の誤判定はこれで止められる。
 * ?app=1 で付き、?app=0 で外れる。
 */
export const CAR_DEVICE_KEY = "zcar-device";
