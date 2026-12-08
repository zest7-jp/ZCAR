// サイバーと80年代のテーマの色。
// - サイバー: 水色(主な色)と橙色(差し色)の2色で決まっている(メーターの色選びでは変わらない)。
//   地図(Google マップ)の色も水色から作る。
// - 80年代: アクセントの水色の所だけを、メーターの色選び(8色)で選んだ色にする(琥珀色・緑・地図はそのまま)。
//   ターコイズ(はじめの色)のときは今までの水色のまま。ほかの色は、いちばん明るい色を近未来の
//   同じ色の決め色にし、暗い色・中くらいの色も同じ向きに回して作る(暗い地の色はほとんど変えない)。
// 車(#app)とスマホ(main.zr)に CSS の変数(サイバーは --cy-* と差し色の --cx-*、80年代は --rt-*)として渡し、
// globals.css の決まりとメーターの絵(meter-styles.tsx の CYBER・RETRO)がそれを使う。

import type { CSSProperties } from "react";
import type { MeterTheme } from "./settings-store";

/** サイバーの主な色(水色)の組。 */
export const CYBER_BASE = {
  /** 明るい線と字。 */
  on: "#36d6e7",
  /** いちばん明るい字(白に近い)。 */
  hi: "#dafcfb",
  /** スマホの字(白に近い)。 */
  pale: "#dbfcfa",
  /** 少し暗い線と字。 */
  mid: "#22b2c2",
  /** 暗い線(消えている所)。 */
  dim: "#175158",
  /** もっと暗い線。 */
  deep: "#0e2e33",
  /** 控えめな字。 */
  muted: "#5ba4a8",
  /** 明るい地の上に置く字。 */
  ink: "#021617",
  /** ほとんど黒の地(半分透ける所に使う。少しずつ違う黒)。 */
  black: "#010a0a",
  black2: "#010c0c",
  black3: "#010808",
  shade: "#040606",
  /** 枠の中の地。 */
  panel: "#020505",
  /** 画面の地。 */
  ground: "#080909",
  /** 地図の地・家並み・細い道・太い道・川。 */
  map: "#020708",
  mapBlock: "#041413",
  mapLocal: "#134d51",
  mapArterial: "#1f98a3",
  mapWater: "#062529",
} as const;

/** サイバーの差し色(橙色)の組: 文字の札・太いL字・斜線・危ない所(燃料が少ない・水温が高い・回転が高い)など。 */
export const CYBER_ACCENT_BASE = {
  on: "#ff7a45",
  /** 明るい差し色。 */
  hi: "#ffd8c8",
  /** 少し暗い差し色。 */
  mid: "#d9612f",
  /** 暗い差し色。 */
  dim: "#6d2b11",
  /** 差し色の地の上に置く字。 */
  ink: "#1c0600",
} as const;

/** 色ごとの決め色(近未来の同じ色)。ターコイズは今までの色のまま(null)。80年代のアクセントに使う。 */
const THEME_TARGETS: Record<MeterTheme, string | null> = {
  green: null,
  blue: "#3d91ff",
  violet: "#ad66ff",
  pink: "#ff52bf",
  red: "#ff3d4a",
  eva: "#ff7a1a",
  classic: "#33ff4e",
  silver: "#cdd6df",
};

type Hsl = [number, number, number];

const toHsl = (hex: string): Hsl => {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

const toHex = ([h, s, l]: Hsl) => {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = clamp01(s);
  const light = clamp01(l);
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const channel = (t: number) => {
    const k = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    const v = k < 1 / 6 ? p + (q - p) * 6 * k : k < 1 / 2 ? q : k < 2 / 3 ? p + (q - p) * (2 / 3 - k) * 6 : p;
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(hue + 1 / 3)}${channel(hue)}${channel(hue - 1 / 3)}`;
};

/** 「#rrggbb」を、rgba() に入れる「r, g, b」にする。 */
export const rgbList = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
};

/**
 * 色の組(base)を、その中の基準の色(from)が決め色(to)になるように作り替える。
 * 色相・鮮やかさ・明るさを同じだけ回す。明るさは、基準の色に近いものほど大きく動かし、
 * 真っ黒・真っ白に近いものはほとんど動かさない。
 */
const tintColors = <T extends Record<string, string>>(base: T, from: string, to: string): Record<keyof T, string> => {
  const [baseHue, baseSat, baseLight] = toHsl(from);
  const [hue, sat, light] = toHsl(to);
  const shift = hue - baseHue;
  const satRatio = sat / baseSat;
  const lift = light - baseLight;
  const weight = (l: number) => (l <= baseLight ? l / baseLight : (1 - l) / (1 - baseLight));
  const tint = (hex: string) => {
    const [h, s, l] = toHsl(hex);
    return toHex([h + shift, s * satRatio, l + lift * weight(l)]);
  };
  return Object.fromEntries(Object.entries(base).map(([name, hex]) => [name, tint(hex)])) as Record<keyof T, string>;
};

/** 名前を CSS の変数名の形にする(mapBlock → map-block)。 */
const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** 色の組を CSS の変数にする(--<頭>-<名前> と、rgba() に入れる --<頭>-<名前>-rgb)。 */
const colorVars = (prefix: string, colors: Record<string, string>) =>
  Object.entries(colors).flatMap(([name, hex]) => [
    [`--${prefix}-${kebab(name)}`, hex],
    [`--${prefix}-${kebab(name)}-rgb`, rgbList(hex)],
  ]);

/** 絵の中の色(「#」は URL の中で使えないので %23 にする)。x は差し色(太い角と斜線)。 */
type SvgColors = { on: string; panel: string; x: string };

/**
 * サイバーの枠・印の絵(CSS の border-image と background)。細い線は水色、切った角の太い線と斜線は橙色。
 * globals.css では var(--cy-svg-<名前>) で使う。
 */
const CYBER_SVGS = {
  /**
   * 大きな枠(スマホのカード・車の燃費の入力と履歴)。Zターミナルのカードの形: 細い水色の線で、右上と左下の角を切る
   * (左上と右下の太い橙色のL字は globals.css の ::before・::after)。
   */
  panel: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M1 1L49 1L63 15L63 63L15 63L1 49Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='0.75' stroke-width='1.5'/%3E%3C/svg%3E")`,
  /** ▶▶▶ の印。 */
  arrows: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='10' viewBox='0 0 30 10'%3E%3Cg fill='${on}'%3E%3Cpolygon points='0,0 8,5 0,10'/%3E%3Cpolygon points='10,0 18,5 10,10'/%3E%3Cpolygon points='20,0 28,5 20,10'/%3E%3C/g%3E%3C/svg%3E")`,
  /** 押すボタン(スマホの主なボタン・車両位置のキー)。 */
  key: ({ on, x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${on}' fill-opacity='0.12' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 16V10L10 2H16' fill='none' stroke='${x}' stroke-width='4'/%3E%3Cpath d='M62 48V54L54 62H48' fill='none' stroke='${x}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 押せないときのボタン。 */
  keyOff: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${on}' fill-opacity='0.03' stroke='${on}' stroke-opacity='0.3' stroke-width='2'/%3E%3C/svg%3E")`,
  /** 控えめなボタン(やめる・道具・閉じる)。 */
  ghost: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3C/svg%3E")`,
  /** 点線の「足す」ボタン。 */
  add: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M8.8 0.8L63.2 0.8L63.2 55.2L55.2 63.2L0.8 63.2L0.8 8.8Z' fill='%23000' fill-opacity='0' stroke='${on}' stroke-opacity='1' stroke-width='1.6' stroke-dasharray='5 3'/%3E%3C/svg%3E")`,
  /** 今回だけの枠(スマホ)と、車の燃費の今回の結果。 */
  once: ({ on, x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${on}' fill-opacity='0.05' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 16V10L10 2H16' fill='none' stroke='${x}' stroke-width='4'/%3E%3Cpath d='M62 48V54L54 62H48' fill='none' stroke='${x}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 斜線の飾り。 */
  hatch: ({ x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='8' viewBox='0 0 44 8'%3E%3Cg fill='${x}'%3E%3Cpolygon points='4.5,0 7.5,0 3,8 0,8'/%3E%3Cpolygon points='10.5,0 13.5,0 9,8 6,8'/%3E%3Cpolygon points='16.5,0 19.5,0 15,8 12,8'/%3E%3Cpolygon points='22.5,0 25.5,0 21,8 18,8'/%3E%3Cpolygon points='28.5,0 31.5,0 27,8 24,8'/%3E%3Cpolygon points='34.5,0 37.5,0 33,8 30,8'/%3E%3Cpolygon points='40.5,0 43.5,0 39,8 36,8'/%3E%3C/g%3E%3C/svg%3E")`,
  /** 暗い斜線の飾り(カードの下の辺)。 */
  hatchDim: ({ x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='8' viewBox='0 0 44 8'%3E%3Cg fill='${x}' fill-opacity='0.45'%3E%3Cpolygon points='4.5,0 7.5,0 3,8 0,8'/%3E%3Cpolygon points='10.5,0 13.5,0 9,8 6,8'/%3E%3Cpolygon points='16.5,0 19.5,0 15,8 12,8'/%3E%3Cpolygon points='22.5,0 25.5,0 21,8 18,8'/%3E%3Cpolygon points='28.5,0 31.5,0 27,8 24,8'/%3E%3Cpolygon points='34.5,0 37.5,0 33,8 30,8'/%3E%3Cpolygon points='40.5,0 43.5,0 39,8 36,8'/%3E%3C/g%3E%3C/svg%3E")`,
  /** スマホの車両タブのタイル(カードと同じく右上と左下の角を切る)。 */
  tile: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M1 1L53 1L63 11L63 63L11 63L1 53Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='0.55' stroke-width='2'/%3E%3C/svg%3E")`,
  /** 直しているタイル(左上と右下に太い橙色のL字)。 */
  tileOn: ({ on, panel, x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M1 1L53 1L63 11L63 63L11 63L1 53Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 16V2H16' fill='none' stroke='${x}' stroke-width='4'/%3E%3Cpath d='M62 48V62H48' fill='none' stroke='${x}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 車の燃費のまとめの欄(右上と左下の角を切る)。 */
  card: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M1 1L51 1L63 13L63 63L13 63L1 51Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='0.7' stroke-width='2'/%3E%3C/svg%3E")`,
  /** 車の燃費のまとめの、いちばん大きい欄(左上と右下に太い橙色のL字)。 */
  cardOn: ({ on, x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M1 1L51 1L63 13L63 63L13 63L1 51Z' fill='${on}' fill-opacity='0.1' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 18V2H18' fill='none' stroke='${x}' stroke-width='4'/%3E%3Cpath d='M62 46V62H46' fill='none' stroke='${x}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 車の燃費の「記録する」ボタン。 */
  button: ({ on, x }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M10 1L63 1L63 54L54 63L1 63L1 10Z' fill='${on}' fill-opacity='0.14' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 15V9L9 2H15' fill='none' stroke='${x}' stroke-width='4'/%3E%3Cpath d='M62 49V55L55 62H49' fill='none' stroke='${x}' stroke-width='4'/%3E%3C/svg%3E")`,
} satisfies Record<string, (colors: SvgColors) => string>;

/** 色を絵の中の形(%23rrggbb)にする。 */
const svgColor = (hex: string) => `%23${hex.slice(1)}`;

/**
 * サイバーの画面に付ける CSS の変数。車の #app とスマホの main.zr に付ける。
 * 色は --cy-<名前>(#rrggbb)と --cy-<名前>-rgb(rgba() に入れる「r, g, b」)、差し色は --cx-<名前>。
 * 枠・印の絵は --cy-svg-<名前>。色の変数は globals.css の :root にも同じ値を入れてある。
 */
export const CYBER_STYLE: CSSProperties = Object.fromEntries([
  ...colorVars("cy", CYBER_BASE),
  ...colorVars("cx", CYBER_ACCENT_BASE),
  ...Object.entries(CYBER_SVGS).map(([name, draw]) => [
    `--cy-svg-${kebab(name)}`,
    draw({ on: svgColor(CYBER_BASE.on), panel: svgColor(CYBER_BASE.panel), x: svgColor(CYBER_ACCENT_BASE.on) }),
  ]),
]);

/** サイバーの地図の色(Google マップの styles): 黒い下地に、明るさの違う水色の線の道。字は町の名前だけ。 */
export const CYBER_MAP_COLORS = {
  background: CYBER_BASE.map,
  styles: [
    { elementType: "geometry", stylers: [{ color: CYBER_BASE.map }] },
    { elementType: "labels", stylers: [{ visibility: "off" }] },
    { featureType: "administrative.locality", elementType: "labels.text", stylers: [{ visibility: "on" }] },
    { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: CYBER_BASE.on }] },
    { featureType: "administrative.locality", elementType: "labels.text.stroke", stylers: [{ color: CYBER_BASE.map }, { weight: 3 }] },
    { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
    { featureType: "poi", stylers: [{ visibility: "off" }] },
    { featureType: "transit", stylers: [{ visibility: "off" }] },
    { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: CYBER_BASE.mapBlock }] },
    { featureType: "road.local", elementType: "geometry", stylers: [{ color: CYBER_BASE.mapLocal }] },
    { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: CYBER_BASE.mapArterial }] },
    { featureType: "road.highway", elementType: "geometry", stylers: [{ color: CYBER_BASE.on }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: CYBER_BASE.mapWater }] },
  ],
};

/** 80年代のアクセント(水色)のもとの色(ターコイズを選んでいるとき。今までの水色)。 */
export const RETRO_ACCENT_BASE = {
  /** 水色(速さ・START・世界時計・＋−など)。 */
  accent: "#52ffd6",
  /** 明るい水色(押したとき・光の芯)。 */
  hi: "#b9fff0",
  /** 白に近い水色。 */
  pale: "#e6fff8",
  /** 少し暗い水色。 */
  mid: "#3fbf9f",
  /** 暗い水色(地)。 */
  deep: "#16302a",
} as const;

export type RetroAccent = Record<keyof typeof RETRO_ACCENT_BASE, string>;

/** 選んだ色の、80年代のアクセントの色。ターコイズ(と知らない名前)は今までの水色のまま。 */
export const retroAccent = (theme: MeterTheme): RetroAccent => {
  const target = THEME_TARGETS[theme];
  return target ? tintColors(RETRO_ACCENT_BASE, RETRO_ACCENT_BASE.accent, target) : { ...RETRO_ACCENT_BASE };
};

/**
 * 80年代の画面に付ける CSS の変数(--rt-<名前> と --rt-<名前>-rgb)。車の #app とスマホの main.zr に付ける。
 * globals.css の :root に今までの水色も入れてある。
 */
export const retroStyle = (theme: MeterTheme): CSSProperties =>
  Object.fromEntries(colorVars("rt", retroAccent(theme))) as CSSProperties;
