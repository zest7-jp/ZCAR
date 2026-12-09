"use client";

import { useEffect, useRef, useState } from "react";

/**
 * テーマ「Z TERMINAL」(もとのサイバー)のまん中の列ぜんぶに、家の PC の Z ターミナルを映す。
 * 地図は、ナビのときに Google マップの小窓が右下に出るので、このテーマのまん中には出さなくてよい。
 * 速さと回転は右の列の上に集める(meter-styles.tsx)。右の列の下(小窓がかぶる所)は変えない(七塚さん 2026-12-09)。
 *
 * - 中身は、家の PC(ハブ)が出す小さい画面を、わく(iframe)で開くだけ。7人の様子・話した言葉・声・輪の切りかえは、その画面の側にある。
 * - つなぐ住所には合鍵が入っているので、この車載機の中(localStorage)にだけ置く。コード・サーバー・同期のデータには入れない。
 * - 住所は、車載機で 1 回だけ「家の PC の入口」を開くと、`#zterm=...` で渡される(# のうしろはサーバーへ送られない)。受け取ったらすぐ # を消す。
 * - 住所が無い時は何も出さない(もとの並び: 回転・速さ・地図がそのまま見える)。
 */
const STORE_KEY = "zcar-zterm-url";
/** Tailscale の https の住所だけを受けつける(ほかのサイトを、わくの中に開かせない)。 */
const URL_SHAPE = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net\/v\/[0-9a-f]{8,64}\/$/;

const readStored = (): string => {
  try {
    const value = window.localStorage.getItem(STORE_KEY) ?? "";
    return URL_SHAPE.test(value) ? value : "";
  } catch {
    return "";
  }
};

/** `#zterm=...` で渡された住所を覚えて、# を消す。 */
const takeFromHash = (): void => {
  const match = /^#zterm=(.+)$/.exec(window.location.hash);
  if (!match) return;
  let value = "";
  try {
    value = decodeURIComponent(match[1]);
  } catch {
    value = "";
  }
  if (URL_SHAPE.test(value)) {
    try {
      window.localStorage.setItem(STORE_KEY, value);
    } catch {
      /* 覚えられなくても、画面は止めない */
    }
  }
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
};

const hex6 = (value: string): string => {
  const v = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.slice(1);
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v);
  if (!rgb) return "";
  return [rgb[1], rgb[2], rgb[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("");
};

/** この車載機が覚えている、家の PC の住所(無ければ空)。 */
export function useZTerminalBase(): string {
  const [base, setBase] = useState("");
  useEffect(() => {
    takeFromHash();
    // 画面が出たあとに読む(サーバーで作った絵と、最初の絵をそろえるため)。
    const timer = window.setTimeout(() => setBase(readStored()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  return base;
}

/** view: "card" = 話している人の名札と言葉(声もここから出す)。"list" = 7 人の列だけ(声は出さない)。 */
export function ZTerminalPanel({ base, box, view }: { base: string; box: { x: number; y: number; w: number; h: number }; view: "card" | "list" }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [color, setColor] = useState("");

  // 色えらびに合わせる(テーマの色が変わったら、わくの中も同じ色にする)。
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const read = () => setColor(hex6(window.getComputedStyle(box).color));
    read();
    const timer = window.setInterval(read, 2000);
    return () => window.clearInterval(timer);
  }, [base]);

  if (!base) return null;
  const src = `${base}zp/?only=${view}${color ? `&c=${color}` : ""}`;
  return (
    <div
      ref={boxRef}
      className="ms-zterm"
      style={{
        position: "absolute",
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        background: "var(--cy-ground, #020a06)",
        color: "var(--cy-on)",
        display: "flex",
        zIndex: 5,
      }}
    >
      <iframe
        key={src}
        src={src}
        title="Z TERMINAL"
        allow="autoplay"
        sandbox="allow-scripts allow-same-origin"
        style={{ flex: 1, minHeight: 0, width: "100%", border: 0, background: "transparent" }}
      />
    </div>
  );
}
