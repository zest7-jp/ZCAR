// 最近の行き先(車の目的地の「最近」タブ)。START でナビを始めた場所を、新しい順に10件まで車載機に残す
// (同じ行き先は1件にまとめ、いちばん新しい時刻にする)。押すと、その場所を START の行き先にする。

/** 最近の行き先の1件。 */
export type RecentTrip = {
  /** 名前(登録した場所の名前・お店の名前など)。 */
  label: string;
  /** Google マップに渡す住所または検索語(同じ行き先かは、これで見る)。 */
  destination: string;
  /** その場所(今回だけの行き先で分かっていたとき。着いたかを見るのに使う)。分からなければ null。 */
  lat: number | null;
  lng: number | null;
  /** ナビを始めた時刻(ミリ秒)。 */
  at: number;
};

/** 車載機に覚えておく場所(この車載機だけ。同期はしない)。 */
export const RECENT_TRIPS_KEY = "zcar-recent-trips";
/** 残す数。 */
export const MAX_RECENT_TRIPS = 10;
const MAX_LABEL = 40;
const MAX_DESTINATION = 200;

/** 文字数で切る(絵文字などが途中で割れないように)。 */
const clip = (text: string, length: number) => Array.from(text).slice(0, length).join("");

/** 覚えておいた最近の行き先を読む。壊れたものは捨て、新しい順に、同じ行き先は1件にして10件まで。 */
export const sanitizeRecentTrips = (value: unknown): RecentTrip[] => {
  if (!Array.isArray(value)) return [];
  const valid: RecentTrip[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { label, destination, lat, lng, at } = item as Record<string, unknown>;
    if (typeof destination !== "string" || !destination.trim()) continue;
    if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) continue;
    const point =
      typeof lat === "number" &&
      typeof lng === "number" &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180;
    const place = clip(destination.trim(), MAX_DESTINATION);
    valid.push({
      label: clip(typeof label === "string" && label.trim() ? label.trim() : place, MAX_LABEL),
      destination: place,
      lat: point ? lat : null,
      lng: point ? lng : null,
      at,
    });
  }
  const seen = new Set<string>();
  return valid
    .sort((left, right) => right.at - left.at)
    .filter((trip) => (seen.has(trip.destination) ? false : (seen.add(trip.destination), true)))
    .slice(0, MAX_RECENT_TRIPS);
};

/** ナビを始めた行き先を、いちばん上に足す(同じ行き先の前のものは消える)。at はナビを始めた時刻(既定は今)。 */
export const addRecentTrip = (
  list: RecentTrip[],
  trip: Omit<RecentTrip, "at">,
  at: number = Date.now(),
): RecentTrip[] =>
  sanitizeRecentTrips([{ ...trip, at }, ...list.filter((item) => item.destination !== trip.destination.trim())]);

/** 日本時間の日付(YYYY-MM-DD)。 */
const japanDay = (at: number) => new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** いつ行ったか(日本時間で「今日」「昨日」、それより前は「月/日」)。today は日本時間の「YYYY-MM-DD」。 */
export const recentWhen = (at: number, today: string) => {
  const day = japanDay(at);
  if (day === today) return "今日";
  const [year, month, date] = today.split("-").map(Number);
  if (day === new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10)) return "昨日";
  const [, tripMonth, tripDate] = day.split("-").map(Number);
  return `${tripMonth}/${tripDate}`;
};

/**
 * 画面に出す住所(行き先が「名前 住所」なら、名前と同じ頭は外して、名前を二度出さない)。
 * settings-store の placeAddress と同じ(この部品は単体で読めるよう、ほかを読み込まない)。
 */
export const recentAddress = ({ label, destination }: RecentTrip) =>
  label && destination.startsWith(`${label} `) && destination.length > label.length + 1
    ? destination.slice(label.length + 1)
    : destination;
