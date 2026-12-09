// サイバーと80年代のテーマの色。メーターの色選び(8色)に合わせて作り替える。
// - サイバー: 全部の色(緑一色)を、選んだ色の一色にする。地図(Google マップ)の色もここから作る。
// - 80年代: アクセントの水色の所だけを選んだ色にする(琥珀色・緑・地図はそのまま)。
// ターコイズ(はじめの色)のときは、どちらも今までの色のまま。ほかの色は、いちばん明るい色を近未来の
// 同じ色の決め色にし、暗い色・中くらいの色も同じ向きに回して作る(暗い地の色はほとんど変えない)。
// 車(#app)とスマホ(main.zr)に CSS の変数(サイバーは --cy-*、80年代は --rt-*)として渡し、
// globals.css の決まりとメーターの絵(meter-styles.tsx の CYBER・RETRO)がそれを使う。

import type { CSSProperties } from "react";
import type { MeterTheme } from "./settings-store";

/** サイバーのもとの色(ターコイズを選んでいるとき。今までの緑)。 */
export const CYBER_BASE = {
  /** 明るい線と字。 */
  on: "#19f59b",
  /** いちばん明るい字(白に近い)。 */
  hi: "#d4ffe8",
  /** スマホの字(白に近い)。 */
  pale: "#d6ffe8",
  /** 少し暗い線と字。 */
  mid: "#14c47c",
  /** 暗い線(消えている所)。 */
  dim: "#11583b",
  /** もっと暗い線。 */
  deep: "#0a3324",
  /** 控えめな字。 */
  muted: "#4fa77f",
  /** 明るい地の上に置く字。 */
  ink: "#00170c",
  /** ほとんど黒の地(半分透ける所に使う。少しずつ違う黒)。 */
  black: "#000a05",
  black2: "#000c06",
  black3: "#000804",
  shade: "#040605",
  /** 枠の中の地。 */
  panel: "#020504",
  /** 画面の地。 */
  ground: "#070908",
  /** 地図の地・家並み・細い道・太い道・川。 */
  map: "#010805",
  mapBlock: "#03140b",
  mapLocal: "#0d5234",
  mapArterial: "#13a568",
  mapWater: "#032a1b",
} as const;

export type CyberColors = Record<keyof typeof CYBER_BASE, string>;

/** 色ごとの決め色(近未来の同じ色)。ターコイズは、それぞれのテーマの今までの色のまま(null)。 */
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

/**
 * 選んだ色のサイバーの色。ターコイズ(と知らない名前)は今までの緑のまま。
 * ほかの色は、明るい線の色を決め色にそろえるのと同じだけ回す。
 */
export const cyberColors = (theme: MeterTheme): CyberColors => {
  const target = THEME_TARGETS[theme];
  return target ? tintColors(CYBER_BASE, CYBER_BASE.on, target) : { ...CYBER_BASE };
};

/** 絵の中の色(「#」は URL の中で使えないので %23 にする)。 */
type SvgColors = { on: string; panel: string };

/**
 * サイバーの枠・印の絵(CSS の border-image と background)。色だけ入れ替えて使う。
 * globals.css では var(--cy-svg-<名前>) で使う。
 */
const CYBER_SVGS = {
  /** 大きな枠(スマホのカード・車の燃費の入力と履歴)。左上と右下を切り、切り口を太く。 */
  panel: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M15 1L63 1L63 49L49 63L1 63L1 15Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 20V14L14 2H20' fill='none' stroke='${on}' stroke-width='4'/%3E%3Cpath d='M62 44V50L50 62H44' fill='none' stroke='${on}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** ▶▶▶ の印。 */
  arrows: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='10' viewBox='0 0 30 10'%3E%3Cg fill='${on}'%3E%3Cpolygon points='0,0 8,5 0,10'/%3E%3Cpolygon points='10,0 18,5 10,10'/%3E%3Cpolygon points='20,0 28,5 20,10'/%3E%3C/g%3E%3C/svg%3E")`,
  /** 押すボタン(スマホの主なボタン・車両位置のキー)。 */
  key: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${on}' fill-opacity='0.12' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 16V10L10 2H16' fill='none' stroke='${on}' stroke-width='4'/%3E%3Cpath d='M62 48V54L54 62H48' fill='none' stroke='${on}' stroke-width='4'/%3E%3C/svg%3E")`,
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
  once: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${on}' fill-opacity='0.05' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 16V10L10 2H16' fill='none' stroke='${on}' stroke-width='4'/%3E%3Cpath d='M62 48V54L54 62H48' fill='none' stroke='${on}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 斜線の飾り。 */
  hatch: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='8' viewBox='0 0 44 8'%3E%3Cg fill='${on}'%3E%3Cpolygon points='4.5,0 7.5,0 3,8 0,8'/%3E%3Cpolygon points='10.5,0 13.5,0 9,8 6,8'/%3E%3Cpolygon points='16.5,0 19.5,0 15,8 12,8'/%3E%3Cpolygon points='22.5,0 25.5,0 21,8 18,8'/%3E%3Cpolygon points='28.5,0 31.5,0 27,8 24,8'/%3E%3Cpolygon points='34.5,0 37.5,0 33,8 30,8'/%3E%3Cpolygon points='40.5,0 43.5,0 39,8 36,8'/%3E%3C/g%3E%3C/svg%3E")`,
  /** スマホの車両タブのタイル。 */
  tile: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='0.55' stroke-width='2'/%3E%3C/svg%3E")`,
  /** 直しているタイル。 */
  tileOn: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M11 1L63 1L63 53L53 63L1 63L1 11Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 16V10L10 2H16' fill='none' stroke='${on}' stroke-width='4'/%3E%3Cpath d='M62 48V54L54 62H48' fill='none' stroke='${on}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 車の燃費のまとめの欄。 */
  card: ({ on, panel }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M13 1L63 1L63 51L51 63L1 63L1 13Z' fill='${panel}' fill-opacity='1' stroke='${on}' stroke-opacity='0.7' stroke-width='2'/%3E%3C/svg%3E")`,
  /** 車の燃費のまとめの、いちばん大きい欄。 */
  cardOn: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M13 1L63 1L63 51L51 63L1 63L1 13Z' fill='${on}' fill-opacity='0.1' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 18V12L12 2H18' fill='none' stroke='${on}' stroke-width='4'/%3E%3Cpath d='M62 46V52L52 62H46' fill='none' stroke='${on}' stroke-width='4'/%3E%3C/svg%3E")`,
  /** 車の燃費の「記録する」ボタン。 */
  button: ({ on }: SvgColors) =>
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Cpath d='M10 1L63 1L63 54L54 63L1 63L1 10Z' fill='${on}' fill-opacity='0.14' stroke='${on}' stroke-opacity='1' stroke-width='2'/%3E%3Cpath d='M2 15V9L9 2H15' fill='none' stroke='${on}' stroke-width='4'/%3E%3Cpath d='M62 49V55L55 62H49' fill='none' stroke='${on}' stroke-width='4'/%3E%3C/svg%3E")`,
} satisfies Record<string, (colors: SvgColors) => string>;

/**
 * サイバーの画面に付ける CSS の変数。車の #app とスマホの main.zr に付ける。
 * 色は --cy-<名前>(#rrggbb)と --cy-<名前>-rgb(rgba() に入れる「r, g, b」)。
 * 枠・印の絵は --cy-svg-<名前>。色の変数は globals.css の :root に今までの緑も入れてある。
 */
export const cyberStyle = (theme: MeterTheme): CSSProperties => {
  const c = cyberColors(theme);
  const svg: SvgColors = { on: `%23${c.on.slice(1)}`, panel: `%23${c.panel.slice(1)}` };
  return Object.fromEntries([
    ...colorVars("cy", c),
    ...Object.entries(CYBER_SVGS).map(([name, draw]) => [`--cy-svg-${kebab(name)}`, draw(svg)]),
  ]) as CSSProperties;
};

/**
 * サイバーのフルカラー(Z ターミナルの受信機を出している車載機だけ。家の PC 版 Z ターミナルと同じ色):
 * こん色の地・水色の線・白い字。燃料は緑・水温は青・電圧は黄(--zt-<名前>)。人ごとの色は globals.css。
 */
const CYBER_FULL: CyberColors = {
  on: "#22c7e8",
  hi: "#ffffff",
  pale: "#e9f1ff",
  mid: "#1a9cc0",
  dim: "#1c4660",
  deep: "#11283a",
  muted: "#7fa3c4",
  ink: "#04121c",
  black: "#070c16",
  black2: "#080e19",
  black3: "#060a13",
  shade: "#090d14",
  panel: "#0b1220",
  ground: "#0a0f1a",
  map: "#0b1220",
  mapBlock: "#0d1626",
  mapLocal: "#1c4660",
  mapArterial: "#1a9cc0",
  mapWater: "#0b2238",
};
export const cyberFullStyle = (): CSSProperties => {
  const c = CYBER_FULL;
  const svg: SvgColors = { on: `%23${c.on.slice(1)}`, panel: `%23${c.panel.slice(1)}` };
  return Object.fromEntries([
    ...colorVars("cy", c),
    ...Object.entries(CYBER_SVGS).map(([name, draw]) => [`--cy-svg-${kebab(name)}`, draw(svg)]),
    ["--zt-num", "#ffffff"],
    ["--zt-text", "#e9f1ff"],
    ["--zt-fuel", "#5fe08a"],
    ["--zt-cool", "#4bb4ff"],
    ["--zt-bat", "#f0c24a"],
  ]) as CSSProperties;
};

/** サイバーの地図の色(Google マップの styles): 黒い下地に、明るさの違う線の道。字は町の名前だけ。 */
export const cyberMapColors = (theme: MeterTheme) => {
  const c = cyberColors(theme);
  return {
    background: c.map,
    styles: [
      { elementType: "geometry", stylers: [{ color: c.map }] },
      { elementType: "labels", stylers: [{ visibility: "off" }] },
      { featureType: "administrative.locality", elementType: "labels.text", stylers: [{ visibility: "on" }] },
      { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: c.on }] },
      { featureType: "administrative.locality", elementType: "labels.text.stroke", stylers: [{ color: c.map }, { weight: 3 }] },
      { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
      { featureType: "poi", stylers: [{ visibility: "off" }] },
      { featureType: "transit", stylers: [{ visibility: "off" }] },
      { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: c.mapBlock }] },
      { featureType: "road.local", elementType: "geometry", stylers: [{ color: c.mapLocal }] },
      { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: c.mapArterial }] },
      { featureType: "road.highway", elementType: "geometry", stylers: [{ color: c.on }] },
      { featureType: "water", elementType: "geometry", stylers: [{ color: c.mapWater }] },
    ],
  };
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
