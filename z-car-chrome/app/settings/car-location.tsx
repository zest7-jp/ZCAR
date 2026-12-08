"use client";

import { useEffect, useRef, useState } from "react";
import { loadGoogleMaps } from "../google-maps";
import { SegNumber } from "../meter-styles";
import type { MeterStyle } from "../settings-store";
import { estimateFuel } from "../fuel-estimate";
import { distanceMeters, fetchParking, type ParkedCar } from "../parking";
import type { PlaceDraft } from "../place-import";
import { VehicleButton, VehicleSheet, type VehicleDates, type VehicleRecord } from "./vehicle-info";

/** 車両位置を読み直す間隔(画面に戻ってきたときは、すぐ読み直す)。 */
const PARK_POLL_MS = 30_000;
/** 走行可能距離の段の、燃料の目盛りの数(車のメーターと同じ)と、赤くする左の数(残りわずか)。 */
const FUEL_SEGMENTS = 18;
const FUEL_LOW_SEGMENTS = 3;
/** 読めなかったときは、これだけ待って1回だけ読み直す(開いた直後などは、すぐつながらないことがある)。 */
const PARK_RETRY_MS = 5_000;
/**
 * 車から最後に知らせが届いてからこの時間までは、車の電源が入っているとみなす
 * (車は止まっていても、GPS が使えなくても、1分おきに知らせてくる)。過ぎたら「駐車中」。
 */
const LIVE_MS = 3 * 60_000;
/** 地図の寄り具合(駐車場の中で車を探せるくらい)。 */
const PARK_MAP_ZOOM = 17;
/**
 * 駐車中に出すスマホ(あなた)の今いる場所: 車からこれ(m)より近ければ、車を真ん中にして
 * 寄った地図のまま。遠ければ、車とスマホの両方が入る広さにする。
 */
const YOU_NEAR_METERS = 40;
/** スマホと車の間の距離が、これ(m)と、前に合わせたときの距離のこの割合の、大きい方より変わったら合わせ直す。 */
const YOU_REFIT_METERS = 40;
const YOU_REFIT_RATIO = 0.4;
/** 「歩いて約5分」の歩く速さ(m/分。不動産の広告と同じ 80m)。これ(m)より遠ければ歩く時間は出さない。 */
const WALK_METERS_PER_MIN = 80;
const WALK_MAX_METERS = 3000;
/** 印を次の位置まで動かす時間(iPhone の GPS はおよそ1秒ごと)。 */
const MOVE_MS = 900;
/** これより遠くへ飛んだときは、動かさずにすぐ移す(m)。 */
const JUMP_METERS = 2000;
/** iPhone の GPS がこれより長く届かなければ使わない(ミリ秒)。 */
const PHONE_FIX_STALE_MS = 15_000;
/**
 * iPhone が車の中にあるとみなす距離(m)。車から届いた位置からの距離で決める。
 * 車は走っている間1分おきに送るので、届いてからの秒数ぶん(時速約140kmまで)広げる。
 */
const IN_CAR_BASE_METERS = 300;
const IN_CAR_METERS_PER_SECOND = 40;
/**
 * iPhone の GPS の速さで、走っているか止まっているかを決める境目(km/h)。
 * 走り出しはこれ以上、止まりはこれ以下。その間(のろのろ・歩き)は前のままにして、表示がちらつかないようにする。
 * 走り出しを歩きや小走りより速くしておくのは、車を降りて歩いている iPhone を「走っている車」と思わないため。
 */
const PHONE_MOVING_KMH = 12;
const PHONE_STOPPED_KMH = 3;
/**
 * 止まってから、この長さ(ミリ秒)までは走行中とみなす。信号待ちや渋滞で、止まって進んでを
 * 繰り返している間は走行中のまま。これより長く止まっていたら停車中にする。
 */
const STOP_SETTLE_MS = 60_000;
/** iPhone が車の「すぐそば」にあるとみなす距離(m)。これに誤差を足す。 */
const PHONE_NEAR_METERS = 50;
/**
 * 止まった所からこれ(m)より離れたら、歩いて離れた(車を降りた)とみなす。これに誤差を足す
 * (GPS がよく分かるときは、およそ25m。駐車場と家が近くても、車の印を停めた所に残せる)。
 */
const PHONE_WALKED_METERS = 15;
/**
 * 「現在地を登録」で住所を使うのは、住所の場所がこれ(m)より近いときだけ。
 * 遠ければ(山道・河原など)緯度・経度のまま入れて、ナビでその場所へ正確に戻れるようにする。
 */
const ADDRESS_NEAR_METERS = 100;
/** 住所を調べるのを待つ長さ。間に合わなければ緯度・経度で登録する。 */
const ADDRESS_TIMEOUT_MS = 4000;
/** 駐車メモをこの端末に置く場所と、書ける長さ。 */
const PARK_MEMO_STORAGE_KEY = "zcar-park-memo";
const PARK_MEMO_MAX = 20;
/** 駐車メモにすぐ入れられる階。 */
const PARK_MEMO_FLOORS = ["B2", "B1", "1F", "2F", "3F", "4F", "屋上"];

/**
 * 自宅は、七塚さんが「ここは自宅」と言ったとき(2026-10-22 23:40)に車が停まっていた場所。
 * 登録のボタンは置かない。その駐車が続いている間(車を動かす前)にこの画面を開いたら、
 * 車の場所を自宅として覚える(この端末だけに置く。同期しない)。
 * 覚えた場所から HOME_NEAR_METERS 以内に駐車していたら、左上を「自宅に駐車中」にする
 * (GPS のずれや、停める位置の違いの分だけ広めに)。
 */
const HOME_PARKED_BY = Date.parse("2026-10-22T23:40:00+09:00");
const HOME_SPOT_STORAGE_KEY = "zcar-home-spot";
const HOME_NEAR_METERS = 100;
type HomeSpot = { lat: number; lng: number };

const readHomeSpot = (): HomeSpot | null => {
  try {
    const value = JSON.parse(localStorage.getItem(HOME_SPOT_STORAGE_KEY) ?? "null") as Partial<HomeSpot> | null;
    return value && Number.isFinite(value.lat) && Number.isFinite(value.lng)
      ? { lat: value.lat as number, lng: value.lng as number }
      : null;
  } catch {
    return null;
  }
};

const writeHomeSpot = (spot: HomeSpot) => {
  try {
    localStorage.setItem(HOME_SPOT_STORAGE_KEY, JSON.stringify(spot));
  } catch {
    // 保存できない(プライベートブラウズなど)ときは、開いている間だけ覚える。
  }
};

/**
 * 駐車メモ(階・番号・目印など)。at は書いた時刻(サーバーの時計)。
 * 車がその場所に来たのが書いたより後なら(車を動かした)、そのメモはもう出さない。
 */
type ParkMemo = { text: string; at: number };

const readParkMemo = (): ParkMemo | null => {
  try {
    const value = JSON.parse(localStorage.getItem(PARK_MEMO_STORAGE_KEY) ?? "null") as Partial<ParkMemo> | null;
    return value && typeof value.text === "string" && typeof value.at === "number" && value.text
      ? { text: value.text.slice(0, PARK_MEMO_MAX), at: value.at }
      : null;
  } catch {
    return null;
  }
};

const writeParkMemo = (memo: ParkMemo | null) => {
  try {
    if (memo) localStorage.setItem(PARK_MEMO_STORAGE_KEY, JSON.stringify(memo));
    else localStorage.removeItem(PARK_MEMO_STORAGE_KEY);
  } catch {
    // 保存できない(プライベートブラウズなど)ときは、開いている間だけ出す。
  }
};

/**
 * 状態ごとの名前と、八卦の印。lines は上の線から順に、1 が切れ目のない線(陽)、0 が真ん中の切れた線(陰)。
 * 走行中は乾(☰ 天のように動き続ける)、停車中は艮(☶ 止まる)、駐車中は坤(☷ 地に休む)。
 * 切れ目のない線が 3本 → 1本 → 0本 と減るので、八卦を知らなくても勢いの強さで読める。
 */
const STATUS = {
  parked: { ja: "駐車中", en: "PARKED", lines: [0, 0, 0] },
  stopped: { ja: "停車中", en: "STOPPED", lines: [1, 0, 0] },
  driving: { ja: "走行中", en: "DRIVING", lines: [1, 1, 1] },
  // 途切れ: 走っている途中で、車から場所が届かなくなった(CarPlay の画面にした・電波が届かないなど)。
  // 八卦の代わりに、電波が切れた印を出す。
  lost: { ja: "途切れています", en: "SIGNAL LOST", lines: [0, 0, 0] },
} as const;

type ParkStatus = keyof typeof STATUS;

/** 八卦の線(上から順に)。切れた線は、真ん中にすき間をあけた2本で描く。 */
const trigramRects = (lines: readonly number[]) =>
  lines.flatMap((solid, index) => {
    const y = Math.round((0.5 + index * 4.7) * 10) / 10;
    return solid
      ? [{ x: 0.5, y, width: 17 }]
      : [
          { x: 0.5, y, width: 7.2 },
          { x: 10.3, y, width: 7.2 },
        ];
  });

/** 八卦の印(線3本)。文字(☰☶☷)は iPhone では細くかすれるので、図形で描く。 */
/** 電波が切れた印(途切れたとき。札の左に出す)。 */
const LOST_ICON_PATHS = '<path d="M4.5 9.5a11 11 0 0 1 15 0"/><path d="M7.5 12.8a6.6 6.6 0 0 1 9 0"/><path d="M10.4 16a2.4 2.4 0 0 1 3.2 0"/><path d="M4 4l16 16"/>';
const LostMark = () => (
  <svg className="zr-park-lost" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: LOST_ICON_PATHS }} />
);

const TrigramMark = ({ lines }: { lines: readonly number[] }) => (
  <svg className="zr-park-trigram" viewBox="0 0 18 13" aria-hidden="true">
    {trigramRects(lines).map((bar, index) => (
      <rect key={index} x={bar.x} y={bar.y} width={bar.width} height="2.6" rx="0.7" />
    ))}
  </svg>
);

/** 地図の上の車の印に入れる、同じ八卦の印(地図の部品は HTML の文字で作るため)。 */
const trigramSvg = (lines: readonly number[]) =>
  '<svg class="zr-park-trigram" viewBox="0 0 18 13" aria-hidden="true">' +
  trigramRects(lines)
    .map((bar) => `<rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="2.6" rx="0.7"/>`)
    .join("") +
  "</svg>";

type Rgb = [number, number, number];

/** 2つの色を混ぜた #rrggbb(amount は to の割合)。 */
const mixHex = (from: Rgb, to: Rgb, amount: number) =>
  `#${from
    .map((value, index) =>
      Math.round(value + (to[index] - value) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** いまの配色の色(CSS の --zr-accent-rgb)。読めなければターコイズ。 */
const readAccent = (element: HTMLElement): Rgb => {
  const parts = getComputedStyle(element)
    .getPropertyValue("--zr-accent-rgb")
    .split(",")
    .map((part) => Number.parseFloat(part));
  return parts.length === 3 && parts.every((part) => Number.isFinite(part))
    ? [parts[0], parts[1], parts[2]]
    : [92, 230, 198];
};

/**
 * 車両位置の地図の色。暗い下地に、道を配色の色でうっすら光らせる。
 * お店や駅のアイコン・お店の名前は消して、車の印を目立たせる(駅の名前だけ残す)。
 */
const parkMapLook = (accent: Rgb) => {
  const tint = (base: Rgb, amount: number) => mixHex(base, accent, amount);
  const ground = tint([8, 12, 11], 0.05);
  return {
    ground,
    styles: [
      { elementType: "geometry", stylers: [{ color: ground }] },
      { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
      { elementType: "labels.text.fill", stylers: [{ color: tint([120, 136, 132], 0.25) }] },
      { elementType: "labels.text.stroke", stylers: [{ color: ground }, { weight: 3 }] },
      { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
      { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: tint([16, 22, 21], 0.07) }] },
      { featureType: "poi", stylers: [{ visibility: "off" }] },
      { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: tint([10, 18, 15], 0.12) }] },
      { featureType: "road", elementType: "geometry.fill", stylers: [{ color: tint([26, 33, 31], 0.12) }] },
      { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: ground }] },
      { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: tint([30, 40, 37], 0.24) }] },
      { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: tint([34, 46, 42], 0.36) }] },
      { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: tint([150, 162, 158], 0.3) }] },
      { featureType: "transit", stylers: [{ visibility: "off" }] },
      { featureType: "transit.station.rail", elementType: "labels.text", stylers: [{ visibility: "on" }] },
      { featureType: "water", elementType: "geometry", stylers: [{ color: tint([4, 14, 22], 0.1) }] },
      { featureType: "water", elementType: "labels", stylers: [{ visibility: "off" }] },
    ],
  };
};

/** 航空写真のときは写真のままにして、アイコンとお店だけ消す。 */
const SATELLITE_STYLES = [
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];

type LatLng = { lat: number; lng: number };
type GMap = {
  panTo: (point: LatLng) => void;
  setCenter: (point: LatLng) => void;
  setZoom: (zoom: number) => void;
  getZoom: () => number | undefined;
  fitBounds: (bounds: unknown, padding?: number | Record<string, number>) => void;
  setMapTypeId: (id: string) => void;
  setOptions: (options: Record<string, unknown>) => void;
  addListener: (eventName: string, handler: () => void) => unknown;
};
type GCircle = {
  setCenter: (point: LatLng) => void;
  setRadius: (meters: number) => void;
};
type GOverlay = {
  setMap: (map: GMap | null) => void;
  getPanes: () => { overlayMouseTarget: HTMLElement } | null;
  getProjection: () => {
    fromLatLngToDivPixel: (point: unknown) => { x: number; y: number } | null;
    fromLatLngToContainerPixel?: (point: unknown) => { x: number; y: number } | null;
  } | null;
};
type GeocodeResult = {
  formatted_address?: string;
  types?: string[];
  geometry?: { location?: { lat: () => number; lng: () => number } };
};
type MapsApi = {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GMap;
  LatLng: new (lat: number, lng: number) => unknown;
  OverlayView: new () => GOverlay;
  LatLngBounds: new () => { extend: (point: LatLng) => void };
  Circle: new (options: Record<string, unknown>) => GCircle;
  /** 住所を調べる部品(Google の Geocoding API が使えるときだけ答えが返る)。 */
  Geocoder?: new () => {
    geocode: (request: Record<string, unknown>) => Promise<{ results?: GeocodeResult[] }>;
  };
  event: {
    addListenerOnce: (instance: unknown, eventName: string, handler: () => void) => void;
  };
};
type CarPin = GOverlay & {
  moveTo: (point: LatLng) => void;
  /** 進む向き(北が0、時計回りの度)。null なら向きの印を隠す。 */
  setHeading: (degrees: number | null) => void;
  /** 真ん中の八卦と色を、いまの状態(走行中・停車中・駐車中)にする。 */
  setStatus: (status: ParkStatus) => void;
};

/**
 * 地図の上の車の印(HTML)。地図を動かしても、車両位置に付いて動く。
 * 真ん中には、いまの状態の八卦(走行中 ☰・停車中 ☶・駐車中 ☷)を出す。
 */
const createCarPin = (maps: MapsApi, position: LatLng): CarPin => {
  const element = document.createElement("div");
  element.className = "zr-park-pin";
  // 光る輪と影は span に付ける(iPhone では svg に付けると四角く出るため)。
  element.innerHTML =
    '<i class="zr-park-pin-ring"></i>' +
    '<i class="zr-park-pin-dir"></i>' +
    '<span class="zr-park-pin-core"></span>' +
    // 途切れたときだけ出す(印の上に「最後に分かった場所」)。
    '<b class="zr-park-pin-label">最後に分かった場所</b>';
  const core = element.querySelector(".zr-park-pin-core") as HTMLElement;
  const Base = maps.OverlayView as unknown as new () => GOverlay;
  class Pin extends Base {
    private point = position;
    onAdd() {
      this.getPanes()?.overlayMouseTarget.appendChild(element);
    }
    draw() {
      const pixel = this.getProjection()?.fromLatLngToDivPixel(
        new maps.LatLng(this.point.lat, this.point.lng),
      );
      if (!pixel) return;
      element.style.left = `${pixel.x}px`;
      element.style.top = `${pixel.y}px`;
    }
    onRemove() {
      element.remove();
    }
    moveTo(point: LatLng) {
      this.point = point;
      this.draw();
    }
    setHeading(degrees: number | null) {
      element.classList.toggle("has-heading", degrees !== null);
      if (degrees !== null) element.style.setProperty("--zr-heading", `${Math.round(degrees)}deg`);
    }
    setStatus(status: ParkStatus) {
      for (const name of Object.keys(STATUS)) element.classList.toggle(`is-${name}`, name === status);
      // 途切れたときは、どこにいるか分からないので「?」。
      if (status === "lost") core.textContent = "?";
      else core.innerHTML = trigramSvg(STATUS[status].lines);
    }
  }
  return new Pin() as CarPin;
};

type YouPin = GOverlay & {
  moveTo: (point: LatLng) => void;
  /** 車の場所(スマホの点から、ここへ光る点線を引く)。null なら線を引かない。 */
  setCar: (point: LatLng | null) => void;
  /** 歩いている向き(北が0、時計回りの度)。止まっていて分からなければ null(扇を隠す)。 */
  setHeading: (degrees: number | null) => void;
  /** いま地図に出しているか。 */
  shown: boolean;
};

/**
 * スマホの点と車の印が画面の上でこれより近いと、点線は引かず、「車まで」の札は地図の左下に出す(px)。
 * 引いている線はこれより近くなったら消し、消えている線はこれより離れたら引く(境目で出たり消えたりしない)。
 */
const YOU_LINE_HIDE_PX = 80;
const YOU_LINE_SHOW_PX = 100;
/** 点線の両端の空き(照準の角と車の印にかからないように)。 */
const YOU_LINE_GAP_FROM = 22;
const YOU_LINE_GAP_TO = 26;
const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * 駐車中に出す、スマホ(あなた)の今いる場所。目立たない薄いグレーの点を照準の角(上に「現在地」)で囲み、
 * 歩いている向きの扇を出す。点から車の印へ、流れる光る点線(薄いグレーから琥珀色)と矢印を引き、
 * 線の真ん中に「車まで」の札を置く
 * (札は画面の部品。ここでは置き場所を、地図の枠の --zr-you-mid-x・--zr-you-mid-y に入れる)。
 * 地図(80年代は緑っぽく色づけしてある)の外の layer に置くので、どのテーマでも色が変わらない。
 * 地図を動かすたびに draw が呼ばれるので、そのつど地図の上の位置に置き直す。
 */
const createYouPin = (maps: MapsApi, position: LatLng, layer: HTMLElement): YouPin => {
  const element = document.createElement("div");
  element.className = "zr-park-you";
  element.innerHTML =
    '<i class="zr-park-you-cone"></i>' +
    '<i class="zr-park-you-frame"></i>' +
    '<b class="zr-park-you-tag">現在地</b>' +
    '<span class="zr-park-you-dot"></span>';
  const line = document.createElementNS(SVG_NS, "svg");
  line.setAttribute("class", "zr-park-you-line");
  line.setAttribute("aria-hidden", "true");
  line.innerHTML =
    '<defs><linearGradient id="zr-you-line-grad" gradientUnits="userSpaceOnUse">' +
    '<stop offset="0" class="zr-park-you-line-from"></stop><stop offset="1" class="zr-park-you-line-to"></stop>' +
    "</linearGradient></defs>" +
    '<line class="zr-park-you-line-path" stroke="url(#zr-you-line-grad)"></line>' +
    '<polyline class="zr-park-you-line-head" points="-9,-7 0,0 -9,7"></polyline>';
  const gradient = line.querySelector("linearGradient") as SVGElement;
  const path = line.querySelector("line") as SVGElement;
  const head = line.querySelector("polyline") as SVGElement;
  const hideLine = () => {
    line.classList.remove("is-on");
    delete layer.dataset.youLine;
  };
  const Base = maps.OverlayView as unknown as new () => GOverlay;
  class Pin extends Base {
    private point = position;
    private car: LatLng | null = null;
    shown = false;
    onAdd() {
      layer.appendChild(line);
      layer.appendChild(element);
    }
    draw() {
      const projection = this.getProjection();
      const pixel = (point: LatLng) =>
        projection?.fromLatLngToContainerPixel?.(new maps.LatLng(point.lat, point.lng)) ?? null;
      const you = pixel(this.point);
      if (!you) return;
      element.style.left = `${you.x}px`;
      element.style.top = `${you.y}px`;
      const car = this.car ? pixel(this.car) : null;
      const length = car ? Math.hypot(car.x - you.x, car.y - you.y) : 0;
      const min = line.classList.contains("is-on") ? YOU_LINE_HIDE_PX : YOU_LINE_SHOW_PX;
      if (!car || length < min) {
        hideLine();
        return;
      }
      const ux = (car.x - you.x) / length;
      const uy = (car.y - you.y) / length;
      const ends = {
        x1: you.x + ux * YOU_LINE_GAP_FROM,
        y1: you.y + uy * YOU_LINE_GAP_FROM,
        x2: car.x - ux * YOU_LINE_GAP_TO,
        y2: car.y - uy * YOU_LINE_GAP_TO,
      };
      for (const node of [path, gradient]) {
        for (const [name, value] of Object.entries(ends)) node.setAttribute(name, value.toFixed(1));
      }
      const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
      head.setAttribute("transform", `translate(${ends.x2.toFixed(1)} ${ends.y2.toFixed(1)}) rotate(${angle.toFixed(1)})`);
      line.classList.add("is-on");
      // 「車まで」の札は線の真ん中。地図の枠からはみ出さないように寄せる。
      const chip = layer.querySelector<HTMLElement>(".zr-park-you-gap");
      const half = (chip?.offsetWidth ?? 140) / 2;
      const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
      const midX = clamp((you.x + car.x) / 2, half + 8, layer.clientWidth - half - 8);
      const midY = clamp((you.y + car.y) / 2, 26, layer.clientHeight - 44);
      layer.style.setProperty("--zr-you-mid-x", `${midX.toFixed(1)}px`);
      layer.style.setProperty("--zr-you-mid-y", `${midY.toFixed(1)}px`);
      layer.dataset.youLine = "on";
    }
    onRemove() {
      element.remove();
      line.remove();
      hideLine();
    }
    moveTo(point: LatLng) {
      this.point = point;
      this.draw();
    }
    setCar(point: LatLng | null) {
      this.car = point;
      this.draw();
    }
    setHeading(degrees: number | null) {
      element.classList.toggle("has-heading", degrees !== null);
      if (degrees !== null) element.style.setProperty("--zr-you-heading", `${Math.round(degrees)}deg`);
    }
  }
  return new Pin() as YouPin;
};

/**
 * 「車まで 350m 4分」の距離と、歩いてかかる分。すぐ近くなら null(「車のすぐ近くです」)。
 * 遠い(3km より先)ときは、歩く時間は出さない(minutes が null)。
 */
const walkText = (meters: number) => {
  if (meters < 15) return null;
  const distance =
    meters >= 1000 ? `${(meters / 1000).toFixed(1)}km` : `${Math.round(meters / 10) * 10}m`;
  const minutes = Math.max(1, Math.round(meters / WALK_METERS_PER_MIN));
  return { distance, minutes: meters <= WALK_MAX_METERS ? minutes : null };
};

// 時刻・日付を文字にする道具(作るのに時間がかかるので、1つずつ作って使い回す)。
const CLOCK_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const DATE_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  month: "numeric",
  day: "numeric",
  weekday: "short",
});

/** 日本時間の「18:32」。 */
const clockText = (ms: number) => CLOCK_FORMAT.format(new Date(ms));

/** 日本時間の「10/14(火)」。 */
const dateText = (ms: number) => DATE_FORMAT.format(new Date(ms));

/** たった時間を「2時間15分」のように、数字と単位に分けて返す。 */
const elapsedParts = (ms: number): [string, string][] => {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return [["1", "分未満"]];
  if (minutes < 60) return [[`${minutes}`, "分"]];
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return minutes % 60 ? [[`${hours}`, "時間"], [`${minutes % 60}`, "分"]] : [[`${hours}`, "時間"]];
  }
  const days = Math.floor(hours / 24);
  return hours % 24 ? [[`${days}`, "日"], [`${hours % 24}`, "時間"]] : [[`${days}`, "日"]];
};

/**
 * Google の住所(日本、〒573-0065 大阪府枚方市出口３丁目１−１)を、目的地の欄の形
 * (〒573-0065 大阪府枚方市出口3丁目1-1)にする。
 */
const tidyAddress = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/^日本[、,]\s*/, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/(\d)ー(?=\d)/g, "$1-")
    .trim();

/**
 * その場所の住所。調べられない(Geocoding API が使えない・電波が悪い)ときや、
 * 近くに住所が無いときは null。
 */
const addressAt = async (maps: MapsApi, point: LatLng): Promise<string | null> => {
  if (!maps.Geocoder) return null;
  const lookup = new maps.Geocoder()
    .geocode({ location: point, language: "ja", region: "jp" })
    .catch(() => null);
  const timeout = new Promise<null>((resolve) => {
    window.setTimeout(() => resolve(null), ADDRESS_TIMEOUT_MS);
  });
  const response = await Promise.race([lookup, timeout]);
  // 「MH4C+QX」のような Plus Code は住所ではないので使わない。
  const result = response?.results?.find(
    (entry) => entry.formatted_address && !entry.types?.includes("plus_code"),
  );
  const location = result?.geometry?.location;
  if (!result?.formatted_address || !location) return null;
  if (distanceMeters({ lat: location.lat(), lng: location.lng() }, point) > ADDRESS_NEAR_METERS) {
    return null;
  }
  return tidyAddress(result.formatted_address) || null;
};

/** 案内の文。英語を大きく、日本語は小さく添える。 */
type Note = { en: string; ja: string };

/**
 * iPhone の速さで決めた、走っているか止まっているかと、そうなった時刻(スマホの時計)と場所。
 * carried は、切り替わる直前に車の中にいたか(信号で止まる・走り出すを繰り返しても、車の中のままにする)。
 */
type PhoneMotion = {
  moving: boolean;
  since: number;
  at: LatLng;
  /** at の誤差(m)。 */
  accuracy: number;
  carried: boolean;
};

/** iPhone の GPS の1回分。 */
type PhoneFix = LatLng & {
  accuracy: number;
  heading: number | null;
  kmh: number | null;
  /** 速さが分からなければ null(そのときは車から届いた状態を使う)。 */
  motion: PhoneMotion | null;
};

/**
 * iPhone が車の中にあるか。車から届いた位置と、iPhone の速さ・止まった所・走り出した所で決める。
 * 走っている iPhone:
 * ・車が走っていると送ってきていれば、届いてからの時間で走れる距離(3分ぶんまで)の中にあるとき。
 * ・車が止まっていると送ってきていれば、車の中から(またはそのすぐそばから)走り出したとき
 *   (停めた車の近くを通るバスや電車を、車と思わない)。
 * 止まっている・歩いている iPhone:
 * ・止まった所から歩いて離れたら(誤差を見込んでおよそ25m)、車を降りた(車の印は停めた所に残す)。
 * ・そうでなく車のすぐそばなら、車の中(停めた直後・信号待ちなど)。
 * ・車で走ってきて止まったなら、車の新しい知らせがまだ届いていなくても車の中。
 * ・車の画面が消えた(エンジンを切った)と知らせてきたら、そばにいても車を降りたとみなす。
 */
const isPhoneInCar = (phone: PhoneFix, park: ParkedCar, clock: number) => {
  const distance = distanceMeters(phone, park);
  const near = PHONE_NEAR_METERS + Math.min(100, phone.accuracy + park.accuracy);
  const reach =
    IN_CAR_BASE_METERS +
    (IN_CAR_METERS_PER_SECOND * Math.min(LIVE_MS, Math.max(0, clock - park.at))) / 1000;
  const motion = phone.motion;
  if (motion?.moving) {
    return (
      distance <= reach &&
      (park.moving || motion.carried || distanceMeters(motion.at, park) <= near)
    );
  }
  if (motion) {
    const walked = PHONE_WALKED_METERS + Math.min(150, phone.accuracy + motion.accuracy);
    if (distanceMeters(phone, motion.at) > walked) return false;
  }
  // 車の画面が消えた(エンジンを切ったなど)なら、そばで止まっている iPhone は車を降りた人。
  // 車で走ってきて遠くで止まった iPhone(ナビを前に出して走っている途中など)だけが車の中。
  if (park.hidden) return motion?.carried === true && distance > near && distance <= reach;
  if (distance <= near) return true;
  return (park.moving || motion?.carried === true) && distance <= reach;
};

/**
 * スマホの「車両位置」。車載機が最後に送ってきた場所(停めた場所)を地図に出す。
 * 車の電源が入っている間(走行中・停車中)に iPhone が車の近くにあれば、iPhone の GPS で
 * 車の印を毎秒動かす(そのとき iPhone は車の中にあるため。車からの通信は増やさない)。
 * 車の電源が入っている間は、いまの場所を目的地の一覧(地点リスト)に登録できる。
 * 合言葉が変わったら作り直すので、呼ぶ側で key={合言葉} を付ける。
 */
export function CarLocationPanel({
  syncKey,
  mapsKey,
  look,
  vehicle,
  onRegister,
  onOpenCarPlay,
  onOpenList,
  onOpenFuel,
  onVehicleChange,
}: {
  syncKey: string;
  mapsKey: string;
  /** 車のテーマ。80年代のときは、数字を車と同じ7セグメントで出す。 */
  look: MeterStyle;
  /** 自宅に駐車中に出す車両情報(車検・オイル交換・給油の記録)。 */
  vehicle: VehicleRecord;
  /** 「現在地を登録」で作った場所を、目的地の一覧に足す。 */
  onRegister: (place: PlaceDraft) => void;
  /** 「CarPlay のとき」(停めた場所を iPhone のショートカットで送る作り方)を開く。 */
  onOpenCarPlay: () => void;
  /** 「地点リスト」: 目的地の一覧を開く。 */
  onOpenList: () => void;
  /** 車両情報の「最終給油」: 給油の記録を開く。 */
  onOpenFuel: () => void;
  /** 車両情報で、車検・オイル交換の日を入れた(消した)。 */
  onVehicleChange: (dates: VehicleDates) => void;
}) {
  // まだ読んでいなければ null。offset は「サーバーの時計 - スマホの時計」。
  const [loaded, setLoaded] = useState<{ park: ParkedCar | null; offset: number } | null>(null);
  const [failed, setFailed] = useState(false);
  // サーバーの時計での「いま」。何分前かを出すのに使う。
  const [clock, setClock] = useState(0);
  const [mapState, setMapState] = useState<"loading" | "ready" | "error">("loading");
  const [satellite, setSatellite] = useState(false);
  const mapElementRef = useRef<HTMLDivElement>(null);
  // styles は配色に合わせた地図の色(航空写真から戻すときに使う)。
  const mapRef = useRef<{
    map: GMap;
    pin: CarPin;
    circle: GCircle;
    styles: unknown[];
    api: MapsApi;
    you: YouPin | null;
  } | null>(null);
  // 車とスマホの両方が入る広さに合わせたときの、車とスマホの間の距離(大きく変わったら合わせ直す)。
  const fitRef = useRef<number | null>(null);
  const [mapCreated, setMapCreated] = useState(false);
  const satelliteRef = useRef(satellite);
  // iPhone の GPS(車の電源が入っている間と駐車中に追う。この画面に出すだけで、どこにも送らない)。
  const [phoneFix, setPhoneFix] = useState<PhoneFix | null>(null);
  // 最後に届いた iPhone の GPS が新しいか(PHONE_FIX_STALE_MS 以内)。車の位置として使うのは新しい間だけ。
  // 駐車中のスマホの点は、止まっていて GPS がしばらく届かなくても、最後の場所に出し続ける
  // (届かないたびに消すと、点と地図が一瞬消えたり切り替わったりして、ちらつく)。
  const [phoneFresh, setPhoneFresh] = useState(false);
  // 地図が車を追いかけているか(指で地図を動かしたら止め、照準のボタンで戻す)。
  const [following, setFollowing] = useState(true);
  const followRef = useRef(true);
  // いま地図に描いている印の位置(なめらかに動かすときの出発点)。
  const shownRef = useRef<LatLng | null>(null);
  // iPhone の GPS の処理で、そのときの車の知らせとサーバーの時計の差を読むため。
  const parkRef = useRef<ParkedCar | null>(null);
  const offsetRef = useRef(0);
  // 「現在地を登録」で住所を調べているところ。
  const [registering, setRegistering] = useState(false);
  // 駐車メモ(この端末に置く)と、書いているところ。
  // この画面は車とつないでから(端末の保存内容を読んだあと)しか出ないので、最初に読んでよい。
  const [memo, setMemo] = useState<ParkMemo | null>(() =>
    typeof window === "undefined" ? null : readParkMemo(),
  );
  const [memoDraft, setMemoDraft] = useState<string | null>(null);
  // 車両情報(自宅に駐車中の「車両情報」から開く)。
  const [vehicleOpen, setVehicleOpen] = useState(false);
  // 自宅として覚えた場所(駐車メモと同じく、この端末に置く)。
  const [homeSpot, setHomeSpot] = useState<HomeSpot | null>(() =>
    typeof window === "undefined" ? null : readHomeSpot(),
  );
  // 住所を調べ終わったときに、そのときの一覧へ足すため(調べている間に一覧が変わることがある)。
  const registerRef = useRef(onRegister);
  useEffect(() => {
    registerRef.current = onRegister;
  });

  // 開いたとき・30秒おき・画面に戻ってきたときに読む。
  useEffect(() => {
    let active = true;
    let failures = 0;
    let retry = 0;
    const load = async () => {
      try {
        const result = await fetchParking(syncKey);
        if (!active) return;
        // 「ここは自宅」と言ったときの駐車がまだ続いていれば、その場所を自宅として覚える(1回だけ)。
        const parked = result.park;
        if (parked && parked.since <= HOME_PARKED_BY && !readHomeSpot()) {
          const spot = { lat: parked.lat, lng: parked.lng };
          writeHomeSpot(spot);
          setHomeSpot(spot);
        }
        setLoaded({ park: result.park, offset: result.now - Date.now() });
        setClock(result.now);
        failures = 0;
        setFailed(false);
      } catch {
        // 圏外などは次の周期に任せる(前に読めた場所はそのまま出しておく)。
        // 1回目の失敗は少しして読み直し、続けて読めなかったときだけ NO SIGNAL を出す。
        if (!active) return;
        failures += 1;
        if (failures === 1) retry = window.setTimeout(() => void load(), PARK_RETRY_MS);
        else setFailed(true);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), PARK_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncKey]);

  // 「何分前」を進める。
  const offset = loaded?.offset ?? 0;
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setInterval(() => setClock(Date.now() + offset), 15_000);
    return () => window.clearInterval(timer);
  }, [loaded, offset]);

  const park = loaded?.park ?? null;
  useEffect(() => {
    parkRef.current = park;
    offsetRef.current = offset;
  });
  // 走行可能距離: 車から届いた「給油から走った距離」と給油の記録(同期している)から、車と同じ計算で出す。
  // 車から最後に届いたあとにスマホで給油を記録していれば(満タンにした)、まだ走っていないので 0km から。
  // 車からまだ届いていない(古い車の版)・燃費が分からない(給油の記録が無い)ときは出さない。
  const fuelView = (() => {
    const fuel = park?.fuel ?? null;
    if (!fuel) return null;
    const refueledAfter = vehicle.fuelEntries.some((entry) => entry.createdAt > fuel.since);
    const estimate = estimateFuel(vehicle.fuelEntries, refueledAfter ? 0 : fuel.tripKm);
    if (estimate.economy === null) return null;
    return {
      rangeKm: Math.round(estimate.rangeKm),
      percent: Math.round(estimate.percent),
      lit: Math.round((estimate.percent / 100) * FUEL_SEGMENTS),
    };
  })();
  const live = park !== null && clock > 0 && clock - park.heard <= LIVE_MS;

  // 車の電源が入っている間は、iPhone の GPS で車の位置を毎秒追う。
  // しばらく届かなければ(電波・許可が無いなど)使わず、車から届いた位置に戻す。
  // 駐車中も追って、地図にスマホ(あなた)の今いる場所を出す。
  const hasPark = park !== null;
  useEffect(() => {
    if (!hasPark || !navigator.geolocation) return;
    let stale = 0;
    let motion: PhoneMotion | null = null;
    let last: PhoneFix | null = null;
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy, heading, speed } = position.coords;
        const kmh = speed !== null && Number.isFinite(speed) ? Math.max(0, speed * 3.6) : null;
        if (kmh !== null) {
          const moving = motion?.moving ? kmh > PHONE_STOPPED_KMH : kmh >= PHONE_MOVING_KMH;
          if (!motion || motion.moving !== moving) {
            const car = parkRef.current;
            const carried =
              last !== null && car !== null && isPhoneInCar(last, car, Date.now() + offsetRef.current);
            motion = {
              moving,
              since: Date.now(),
              at: { lat: latitude, lng: longitude },
              accuracy,
              carried,
            };
          }
        }
        // 止まった所の位置が大まか(誤差が大きい)だったときは、ずっと正しい位置が届いたら置き直す
        // (はじめの大まかな位置から「歩いて離れた」と思わないように)。
        const here = { lat: latitude, lng: longitude };
        if (
          motion &&
          !motion.moving &&
          accuracy < motion.accuracy / 2 &&
          distanceMeters(motion.at, here) <= motion.accuracy + accuracy
        ) {
          motion = { ...motion, at: here, accuracy };
        }
        const headingKnown = kmh !== null && kmh > 1.8 && heading !== null && Number.isFinite(heading);
        last = {
          lat: latitude,
          lng: longitude,
          accuracy,
          heading: headingKnown ? heading : null,
          kmh,
          motion,
        };
        setPhoneFix(last);
        setPhoneFresh(true);
        // 「車の中か」は時間で走れる距離を見るので、GPS が届くたびに時計も進める(15秒おきでは遅れる)。
        setClock(Date.now() + offsetRef.current);
        window.clearTimeout(stale);
        stale = window.setTimeout(() => setPhoneFresh(false), PHONE_FIX_STALE_MS);
      },
      (error) => {
        // 届かない(時間切れ・電波)ときは古いことにするだけ。場所を使うのを断られたときだけ消す。
        setPhoneFresh(false);
        if (error.code === error.PERMISSION_DENIED) setPhoneFix(null);
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20_000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watch);
      window.clearTimeout(stale);
    };
  }, [hasPark]);

  // iPhone が車の中にあれば、iPhone の GPS を車の位置にする。
  const phoneInCar =
    live && phoneFresh && phoneFix !== null && park !== null && isPhoneInCar(phoneFix, park, clock);
  // 走っているか止まっているかも、iPhone が車の中にあれば iPhone の GPS の速さで決める
  // (車からは走っている間1分おきにしか届かないので、信号で止まった・走り出したがすぐには分からない)。
  const phoneMotion = phoneInCar ? phoneFix.motion : null;
  const moving = phoneMotion ? phoneMotion.moving : park?.moving === true;
  // 止まった時刻(サーバーの時計)。iPhone が車の中なら iPhone が止まりを見た時刻、
  // そうでなければ車がいまの場所に来た時刻。
  const stillSince = moving || !park ? null : phoneMotion ? phoneMotion.since + offset : park.since;
  // 止まって1分たつまでは、走行中のまま(信号待ちなど)。
  const settled = stillSince !== null && clock - stillSince >= STOP_SETTLE_MS;
  // 走っている途中で、車から場所が届かなくなった(途切れ)。車の画面が消えた(CarPlay の画面にしたなど)と
  // 走りながら知らせてきたか、走っていると送ってきたまま3分届かない。エンジンを切るのは止まってからなので、
  // 停めた場所とは思わない(CarPlay が切れて iPhone から停めた場所が届くか、車の画面に戻るまで)。
  const lost = park !== null && park.moving && !phoneInCar && (park.hidden || !live);
  // 車の画面が消えた(エンジンを切ったなど)と知らせてきて、iPhone も車の中にいなければ、すぐ駐車中。
  // (知らせが届かなかったときは、3分たって駐車中になる)
  const closed = park?.hidden === true && !phoneInCar;
  const status = !park
    ? null
    : lost
      ? "lost"
      : live && !closed
        ? settled
          ? "stopped"
          : "driving"
        : "parked";
  // 車の電源が入っている(走行中・停車中)。
  const carOn = status === "driving" || status === "stopped";
  // 自宅として覚えた場所の近くに駐車している。
  const atHome =
    status === "parked" && park !== null && homeSpot !== null && distanceMeters(park, homeSpot) <= HOME_NEAR_METERS;
  /** 数字: 80年代のテーマでは車と同じ7セグメント(読み上げ用の字も残す)、近未来とサイバーではそのままの字。 */
  const segNumber = (text: string, height: number) =>
    look === "retro" ? (
      <>
        <SegNumber text={text} h={height} className="zr-seg" />
        <span className="zr-sr">{text}</span>
      </>
    ) : (
      text
    );
  const shown = phoneInCar ? phoneFix : park;
  const shownLat = shown?.lat;
  const shownLng = shown?.lng;
  const shownAccuracy = shown?.accuracy ?? 0;
  const shownHeading = phoneInCar ? phoneFix.heading : null;
  const startRef = useRef<LatLng | null>(null);
  useEffect(() => {
    startRef.current = shownLat === undefined || shownLng === undefined ? null : { lat: shownLat, lng: shownLng };
  });

  // 地図は場所が届いてから作る(作るのは1回だけ。印を動かすのは下)。
  const hasPlace = park !== null;
  useEffect(() => {
    if (!hasPlace || !mapElementRef.current || mapRef.current) return;
    let cancelled = false;
    void loadGoogleMaps(mapsKey)
      .then((maps) => {
        const start = startRef.current;
        if (cancelled || !mapElementRef.current || mapRef.current || !start) return;
        const api = maps as MapsApi;
        const accent = readAccent(mapElementRef.current);
        const look = parkMapLook(accent);
        const map = new api.Map(mapElementRef.current, {
          center: start,
          zoom: PARK_MAP_ZOOM,
          mapTypeId: satelliteRef.current ? "hybrid" : "roadmap",
          styles: satelliteRef.current ? SATELLITE_STYLES : look.styles,
          backgroundColor: look.ground,
          disableDefaultUI: true,
          clickableIcons: false,
          gestureHandling: "greedy",
          keyboardShortcuts: false,
        });
        // 誤差の範囲(この円の中に車がある)。
        const circle = new api.Circle({
          map,
          center: start,
          radius: 0,
          clickable: false,
          strokeColor: mixHex(accent, [255, 255, 255], 0.3),
          strokeOpacity: 0.55,
          strokeWeight: 1,
          fillColor: mixHex(accent, [0, 0, 0], 0.2),
          fillOpacity: 0.12,
        });
        const pin = createCarPin(api, start);
        pin.setMap(map);
        // 指で地図を動かしたら、車を追いかけるのをやめる(照準のボタンで戻す)。
        map.addListener("dragstart", () => {
          followRef.current = false;
          setFollowing(false);
        });
        mapRef.current = { map, pin, circle, styles: look.styles, api, you: null };
        setMapCreated(true);
        api.event.addListenerOnce(map, "tilesloaded", () => setMapState("ready"));
      })
      .catch(() => {
        if (!cancelled) setMapState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [hasPlace, mapsKey]);

  // 印を新しい位置までなめらかに動かす。車を追いかけている間は、地図も一緒に動かす。
  useEffect(() => {
    const current = mapRef.current;
    if (!mapCreated || !current || shownLat === undefined || shownLng === undefined) return;
    const to = { lat: shownLat, lng: shownLng };
    const from = shownRef.current ?? to;
    const duration = distanceMeters(from, to) > JUMP_METERS ? 0 : MOVE_MS;
    current.circle.setRadius(shownAccuracy);
    current.pin.setHeading(shownHeading);
    let frame = 0;
    const begin = performance.now();
    const step = (time: number) => {
      const t = duration === 0 ? 1 : Math.min(1, (time - begin) / duration);
      const point = { lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t };
      shownRef.current = point;
      current.pin.moveTo(point);
      current.circle.setCenter(point);
      if (current.you?.shown) current.you.setCar(point);
      if (followRef.current && !current.you?.shown) current.map.setCenter(point);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [mapCreated, shownLat, shownLng, shownAccuracy, shownHeading]);

  // 印の真ん中に、いまの状態(走行中・停車中・駐車中)の八卦を出す。
  useEffect(() => {
    if (mapCreated && status) mapRef.current?.pin.setStatus(status);
  }, [mapCreated, status]);

  // 止まって1分たったら、すぐ停車中に切り替える(時計はふだん15秒おきにしか進めないため)。
  const settleAt = status === "driving" && stillSince !== null && !settled ? stillSince + STOP_SETTLE_MS : null;
  useEffect(() => {
    if (settleAt === null) return;
    const wait = settleAt - (Date.now() + offsetRef.current);
    const timer = window.setTimeout(() => setClock(Date.now() + offsetRef.current), Math.max(0, wait) + 50);
    return () => window.clearTimeout(timer);
  }, [settleAt]);

  // 航空写真と地図を切り替える。
  useEffect(() => {
    satelliteRef.current = satellite;
    const current = mapRef.current;
    if (!current) return;
    current.map.setOptions({ styles: satellite ? SATELLITE_STYLES : current.styles });
    current.map.setMapTypeId(satellite ? "hybrid" : "roadmap");
  }, [satellite]);

  /**
   * 車とスマホ(あなた)の両方が入る広さにする。すぐ近くなら車を真ん中にして寄せたまま。
   * 間の距離があまり変わっていなければ(歩いている途中など)、合わせ直さない。
   */
  const fitBoth = (car: LatLng, you: LatLng, force = false) => {
    const current = mapRef.current;
    if (!current) return;
    const gap = distanceMeters(car, you);
    const last = fitRef.current;
    // GPS の誤差で距離が少し変わっただけでは合わせ直さない(地図が動いて、切り替わったように見える)。
    if (!force && last !== null && Math.abs(gap - last) < Math.max(YOU_REFIT_METERS, last * YOU_REFIT_RATIO)) return;
    fitRef.current = gap;
    if (gap < YOU_NEAR_METERS) {
      current.map.setCenter(car);
      current.map.setZoom(PARK_MAP_ZOOM);
      return;
    }
    const bounds = new current.api.LatLngBounds();
    bounds.extend(car);
    bounds.extend(you);
    // 近いときに寄りすぎないように、ふだんの縮尺より大きくはしない。合わせている間だけ上限を付けて、
    // 寄ってから戻す(2回動いて、ちらついて見える)ことをしない。合わせ終わったら上限は外す(指で寄れる)。
    current.map.setOptions({ maxZoom: PARK_MAP_ZOOM });
    current.map.fitBounds(bounds, { top: 90, bottom: 80, left: 50, right: 50 });
    current.api.event.addListenerOnce(current.map, "idle", () => current.map.setOptions({ maxZoom: null }));
  };

  // 駐車中は、スマホ(あなた)の今いる場所を薄いグレーの点で出す(GPS は画面に出すだけで、送らない)。
  const you = status === "parked" && phoneFix ? phoneFix : null;
  const youLat = you?.lat;
  const youLng = you?.lng;
  const youHeading = you?.heading ?? null;
  useEffect(() => {
    const current = mapRef.current;
    if (!mapCreated || !current) return;
    if (youLat === undefined || youLng === undefined) {
      if (current.you?.shown) {
        current.you.setMap(null);
        current.you.shown = false;
        fitRef.current = null;
        // スマホの点を消したら、また車を真ん中にする(追いかけている間)。
        if (followRef.current && shownRef.current) current.map.setCenter(shownRef.current);
      }
      return;
    }
    const point = { lat: youLat, lng: youLng };
    const layer = mapElementRef.current?.parentElement;
    if (!layer) return;
    current.you ??= createYouPin(current.api, point, layer);
    current.you.setCar(shownRef.current);
    current.you.moveTo(point);
    current.you.setHeading(youHeading);
    if (!current.you.shown) {
      current.you.setMap(current.map);
      current.you.shown = true;
    }
    if (followRef.current && shownRef.current) fitBoth(shownRef.current, point);
  }, [mapCreated, youLat, youLng, youHeading]);

  /** 照準のボタン: 車の位置に戻して(駐車中でスマホの場所が分かれば両方が入る広さにして)、また追いかける。 */
  const recenter = () => {
    const current = mapRef.current;
    const point = shownRef.current;
    if (!current || !point) return;
    followRef.current = true;
    setFollowing(true);
    if (current.you?.shown && youLat !== undefined && youLng !== undefined) {
      fitBoth(point, { lat: youLat, lng: youLng }, true);
      return;
    }
    current.map.panTo(point);
    current.map.setZoom(PARK_MAP_ZOOM);
  };
  // 「車まで 350m・歩いて約5分」(駐車中でスマホの場所が分かるとき)。
  const youGap = you && park ? distanceMeters(you, park) : null;
  const youWalk = youGap === null ? null : walkText(youGap);

  /**
   * 「現在地を登録」: いまの車の位置を、目的地の一覧(地点リスト)に足す。車の LIST(目的地を選ぶ)にも届く。
   * 名前は登録した時刻(地点19:46)。行き先は近くの住所、無ければ緯度・経度。
   */
  const registerHere = async () => {
    if (registering || !shown) return;
    const point = { lat: shown.lat, lng: shown.lng };
    const label = `地点${clockText(Date.now() + offset)}`;
    setRegistering(true);
    let address: string | null = null;
    try {
      address = await addressAt((await loadGoogleMaps(mapsKey)) as MapsApi, point);
    } catch {
      // 地図を読み込めないときも、緯度・経度で登録する。
    }
    setRegistering(false);
    registerRef.current({
      label,
      destination: address ?? `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`,
    });
  };

  // 駐車メモは、その駐車の間だけ出す(車がいまの場所に来たのが書いたより後なら、もう出さない)。
  const memoText = memo && park && park.since <= memo.at ? memo.text : "";
  /** 駐車メモを保存する。空なら消す。 */
  const saveMemo = (text: string) => {
    const value = text.trim().slice(0, PARK_MEMO_MAX);
    const next = value ? { text: value, at: Date.now() + offset } : null;
    writeParkMemo(next);
    setMemo(next);
    setMemoDraft(null);
  };
  // 走っている間は走り出した時刻からの走行時間、止まっていれば停めた時刻から数える。
  // 走り出した時刻は車から届いたもの。まだ届いていなければ(走り出してすぐ)、iPhone が走り出しを見た時刻。
  // 車がまだ走っていると思っている間に止まったときも、iPhone が止まりを見た時刻から数える。
  // (走り出した時刻を送らない前の車の版では、最後に届いた時刻から数える)
  const phoneSince = phoneMotion ? phoneMotion.since + offset : null;
  const tripSince =
    status === "driving" ? (park?.tripSince ?? (phoneMotion?.moving ? phoneSince : null)) : null;
  const stoppedSince =
    status === "stopped" && phoneMotion && !phoneMotion.moving && park?.moving ? phoneSince : null;
  // 途切れたときは、最後に車から届いた時刻から数える。
  const shownAt = park
    ? status === "driving"
      ? (tripSince ?? park.at)
      : status === "lost"
        ? park.heard
        : (stoppedSince ?? park.since)
    : 0;
  const shownLabel =
    status === "driving"
      ? tripSince !== null
        ? "出発時刻"
        : "届いた時刻"
      : status === "lost"
        ? "最後に届いた時刻"
        : "停めた時刻";
  const elapsedLabel =
    status === "driving"
      ? tripSince !== null
        ? "走行時間"
        : "何分前"
      : status === "lost"
        ? "途切れてから"
        : "停めてから";
  const sameDay = park !== null && clock > 0 && dateText(shownAt) === dateText(clock);
  const destination = park ? `${park.lat.toFixed(6)},${park.lng.toFixed(6)}` : "";
  // 速さ(iPhone の GPS で追っている間だけ)。
  const kmh = phoneInCar ? phoneFix.kmh : null;

  // 地図の代わりに出す案内。
  const standby: Note | null = !loaded
    ? failed
      ? { en: "NO SIGNAL", ja: "読み込めませんでした。電波のよい所で開き直してください。" }
      : { en: "READING", ja: "車両位置を読み込んでいます" }
    : !park
      ? {
          en: "NO DATA YET",
          ja: "まだ車両位置が届いていません。車で Z CAR を開いて走ると、止まった場所がここに出ます。",
        }
      : mapState === "error"
        ? { en: "MAP UNAVAILABLE", ja: "地図を読み込めませんでした。下のボタンで地図アプリを開けます。" }
        : mapState === "loading"
          ? { en: "LOADING MAP", ja: "地図を読み込んでいます" }
          : null;

  return (
    <div className="zr-park">
      {/* 枠はこのカードの1本だけ。地図をカードいっぱいに広げ、状態と地図のボタンは地図の上に重ねる。 */}
      <section className="zr-park-card" aria-label="車両位置">
        <div className="zr-park-map">
          <div ref={mapElementRef} className="zr-park-canvas" />
          {status ? (
            <em className={`zr-park-state is-${status}${atHome ? " is-home" : ""}`}>
              {status === "lost" ? <LostMark /> : <TrigramMark lines={STATUS[status].lines} />}
              {atHome ? "AT HOME" : STATUS[status].en}
              <small>{atHome ? "自宅に駐車中" : STATUS[status].ja}</small>
            </em>
          ) : null}
          {standby ? (
            <p className="zr-park-standby" role="status">
              <b>{standby.en}</b>
              <small>{standby.ja}</small>
            </p>
          ) : (
            <div className="zr-park-tools">
              <button
                type="button"
                aria-pressed={satellite}
                onClick={() => setSatellite((value) => !value)}
              >
                {satellite ? "地図" : "航空写真"}
              </button>
              <button
                type="button"
                className={following ? undefined : "is-off"}
                aria-label="車両位置を真ん中にして追いかける"
                onClick={recenter}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="6.5" />
                  <circle cx="12" cy="12" r="2" className="is-fill" />
                  <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
                </svg>
              </button>
            </div>
          )}
          {failed && loaded ? <i className="zr-park-offline">NO SIGNAL</i> : null}
          {youGap !== null ? (
            <p
              className="zr-park-you-gap"
              role="status"
              aria-label={
                youWalk
                  ? `車まで ${youWalk.distance}${youWalk.minutes === null ? "" : `、歩いて約${youWalk.minutes}分`}`
                  : "車のすぐ近くです"
              }
            >
              {youWalk ? (
                <>
                  <small>車まで</small>
                  <b>{youWalk.distance}</b>
                  {youWalk.minutes === null ? null : <small>{youWalk.minutes}分</small>}
                </>
              ) : (
                <small>車のすぐ近くです</small>
              )}
            </p>
          ) : null}
        </div>
        {park ? (
          <div className="zr-park-facts">
            {/* 停めてからの時間は、給油の燃費と同じ大きな数字で出す。 */}
            <p className="zr-park-elapsed">
              <small>{elapsedLabel}</small>
              <strong>
                {clock > 0
                  ? elapsedParts(clock - shownAt).map(([value, unit]) => (
                      <span key={unit}>
                        {segNumber(String(value), 30)}
                        <em>{unit}</em>
                      </span>
                    ))
                  : "—"}
              </strong>
            </p>
            <dl>
              <div>
                <dt>{shownLabel}</dt>
                {/* 日付は時刻の下に置く(横に並べると、iPhone では右の端で切れるため)。 */}
                <dd className="is-when">
                  {segNumber(clockText(shownAt), 16)}
                  <small>{sameDay ? "今日" : dateText(shownAt)}</small>
                </dd>
              </div>
              {kmh !== null ? (
                <div>
                  <dt>速度</dt>
                  <dd>
                    {segNumber(String(Math.round(kmh)), 16)}
                    <em>km/h</em>
                  </dd>
                </div>
              ) : (
                <div>
                  <dt>誤差</dt>
                  <dd>
                    ±{segNumber(String(Math.round(shownAccuracy)), 16)}
                    <em>m</em>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        ) : null}
        {/* 走行可能距離の段: 左に FUEL・走行可能、真ん中に燃料の目盛り(E〜F)、右に距離(車のメーターと同じ値)。 */}
        {park && fuelView ? (
          <div
            className="zr-park-fuel"
            role="group"
            aria-label={`燃料 走行可能距離 ${fuelView.rangeKm} km、残り約${fuelView.percent}%`}
          >
            <p className="zr-park-fuel-label" aria-hidden="true">
              <small>FUEL</small>
              <b>走行可能</b>
            </p>
            <span className="zr-park-fuel-gauge" aria-hidden="true">
              <b>E</b>
              <span>
                {Array.from({ length: FUEL_SEGMENTS }, (_, index) => (
                  <i
                    key={index}
                    className={index < fuelView.lit ? (index < FUEL_LOW_SEGMENTS ? "is-low" : "is-on") : undefined}
                  />
                ))}
              </span>
              <b>F</b>
            </span>
            <strong className="zr-park-fuel-range" aria-hidden="true">
              {segNumber(String(fuelView.rangeKm), 26)}
              <em>km</em>
            </strong>
          </div>
        ) : null}
      </section>
      {carOn ? (
        // 車の電源が入っている間は、いまの場所を地点リスト(目的地の一覧)に登録できる。
        // 英語を大きく(SET・LIST)、下に小さく日本語。車の GOOGLE MAPS の箱の LIST・START と同じ形。
        <div className="zr-park-go is-keys">
          <button
            type="button"
            className="zr-primary zr-park-key"
            aria-busy={registering}
            disabled={registering}
            onClick={() => void registerHere()}
          >
            <svg viewBox="0 0 24 24" className="is-line" aria-hidden="true">
              <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
              <path d="M12 7v6M9 10h6" />
            </svg>
            <span>
              <b>SET</b>
              <small>{registering ? "登録中…" : "現在地を登録"}</small>
            </span>
          </button>
          <button type="button" className="zr-ghost zr-park-key" onClick={onOpenList}>
            <svg viewBox="0 0 24 24" className="is-line" aria-hidden="true">
              <path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10" />
              <path className="is-dot" d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />
            </svg>
            <span>
              <b>LIST</b>
              <small>地点リスト</small>
            </span>
          </button>
        </div>
      ) : park && atHome ? (
        // 自宅に駐車中は、車まで歩く・駐車メモの代わりに、車両情報(車検・オイル交換・給油)だけ。
        <div className="zr-park-go is-single">
          <VehicleButton record={vehicle} onOpen={() => setVehicleOpen(true)} />
        </div>
      ) : park && status === "parked" ? (
        // 駐車中は、車まで歩く道案内(Google マップ)と、駐車メモ(途切れているときは、車がどこか分からないので出さない)。
        <div className="zr-park-go">
          <a
            className="zr-primary"
            href={`https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=walking`}
            target="_blank"
            rel="noopener noreferrer"
          >
            車まで歩く
          </a>
          <button
            type="button"
            className={`zr-ghost zr-park-memo${memoText ? " has-memo" : ""}`}
            aria-label={memoText ? `駐車メモ: ${memoText}(押すと書き直せます)` : "駐車メモを書く"}
            onClick={() => setMemoDraft(memoText)}
          >
            {memoText ? (
              <>
                <small>MEMO</small>
                <b>{memoText}</b>
              </>
            ) : (
              "駐車メモ"
            )}
          </button>
        </div>
      ) : null}
      {park ? (
        <p className="zr-note">
          {phoneInCar ? "この iPhone の GPS で車の位置を動かしています。" : null}
          {carOn ? `登録した場所は、目的地として車の ${look === "future" ? "DEST" : "LIST"} から選べます。` : null}
          {status === "lost"
            ? "車から場所が届いていません(CarPlay の画面にした・電波が届かないなど)。車の Z CAR の画面に戻るか、CarPlay が切れて iPhone から停めた場所が届くと、元の表示に戻ります。"
            : null}
          {/* 車載機を CarPlay にしている間は場所が届かないので、iPhone から停めた場所を送る作り方。 */}
          <button type="button" className="zr-inline-link" onClick={onOpenCarPlay}>
            CarPlay のとき ›
          </button>
        </p>
      ) : null}
      {vehicleOpen ? (
        <VehicleSheet
          record={vehicle}
          look={look}
          onSave={onVehicleChange}
          onOpenFuel={onOpenFuel}
          onClose={() => setVehicleOpen(false)}
        />
      ) : null}
      {memoDraft !== null ? (
        // 駐車メモを書くシート(下から出る)。
        <div className="zr-sheet" role="presentation" onClick={() => setMemoDraft(null)}>
          <section
            className="zr-sheet-card"
            role="dialog"
            aria-modal="true"
            aria-label="駐車メモ"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="zr-sheet-head">
              <span>
                <small>PARKING MEMO</small>
                <b>駐車メモ</b>
              </span>
              <button type="button" onClick={() => setMemoDraft(null)}>
                CLOSE
              </button>
            </header>
            <form
              className="zr-sheet-body zr-park-memo-form"
              onSubmit={(event) => {
                event.preventDefault();
                saveMemo(memoDraft);
              }}
            >
              <label className="zr-field zr-field-wide">
                <span>階・番号・目印など({PARK_MEMO_MAX}文字まで)</span>
                <div>
                  <input
                    type="text"
                    value={memoDraft}
                    maxLength={PARK_MEMO_MAX}
                    placeholder="例: B2・15番"
                    enterKeyHint="done"
                    onChange={(event) => setMemoDraft(event.target.value)}
                  />
                </div>
              </label>
              <div className="zr-park-memo-floors" role="group" aria-label="階を入れる">
                {PARK_MEMO_FLOORS.map((floor) => (
                  <button
                    key={floor}
                    type="button"
                    onClick={() =>
                      setMemoDraft((current) =>
                        (current ? `${current}・${floor}` : floor).slice(0, PARK_MEMO_MAX),
                      )
                    }
                  >
                    {floor}
                  </button>
                ))}
              </div>
              <div className="zr-editor-actions">
                <button type="button" className="zr-ghost" onClick={() => saveMemo("")}>
                  消す
                </button>
                <button type="submit" className="zr-primary">
                  保存する
                </button>
              </div>
              <p className="zr-note">この iPhone に残します。次に車を動かすと、自動で消えます。</p>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
