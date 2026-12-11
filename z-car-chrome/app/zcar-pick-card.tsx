"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { readCopiedPlace, type PlaceDraft } from "./place-import";
import { readSettings } from "./settings-store";
import type { ZcarPick } from "./zterm-relay";

/**
 * 車載機の VOICE LOG に出す、B さんの目的地の候補(俊介さん 2026-12-11)。
 *
 * 家の PC の Z ターミナルで「ZCAR 〇〇」と打つと、B さんが候補を探し、受信機の便りに乗って車に届く。
 * 車では札に候補を出し、上の 2 つ(LIST＝リスト登録 / START＝目的地にする)で行き先を選び、
 * SEND(リスト登録)か SET(目的地)で足す。← → は候補の切りかえ、NO はやめる(この車の画面で閉じるだけ)。
 * 押したボタンから右下の LIST / START へ、太い「＞」の線と ROUTE の札を、いちばん上に描く(行き先ごとに色を変える)。
 * 足すのは車の Z CAR の目的地(合言葉でスマホと同じになる)。家の PC へは何も送らない。
 */

type Box = { x: number; y: number; w: number; h: number };
export type ZcarRouteKind = "list" | "start";

/** 行き先ごとの色(LIST＝緑・START＝オレンジ)。← NO → は銀(どちらにも寄らない色)。 */
export const ZC_COLOR: Record<ZcarRouteKind, string> = { list: "#5fe08a", start: "#ff9a52" };
/** 候補を出しておく長さ(家の PC と同じ 30 分)。 */
const PICK_TTL_MS = 30 * 60000;
/** 足したあと、札を閉じるまでの長さ。 */
const DONE_MS = 2500;

export type ZcarPickState = {
  pick: ZcarPick | null;
  idx: number;
  route: ZcarRouteKind;
  busy: boolean;
  done: ZcarRouteKind | null;
  failed: boolean;
  /** 送るボタンの位置(板の座標)。線の出どころ。 */
  src: Box | null;
  setIdx: (step: -1 | 1) => void;
  setRoute: (route: ZcarRouteKind) => void;
  dismiss: () => void;
  send: () => void;
  setSrc: (box: Box | null) => void;
};

/** 候補の札の状態(札と線で同じものを使う)。onPlace は、車の目的地に足す手(star＝★ にするか)。 */
export function useZcarPick(zc: ZcarPick | null, onPlace?: (draft: PlaceDraft, star: boolean) => void): ZcarPickState {
  const [closedAt, setClosedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState<Box | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // 札ごとの状態。at(候補ひと組の印)と hubIdx(B さんの番号)が変わったら、描く前に合わせなおす。
  const at = zc?.at ?? 0;
  const hubIdx = zc?.i ?? 0;
  type Local = { at: number; hubIdx: number; idx: number; route: ZcarRouteKind; done: ZcarRouteKind | null; failed: boolean };
  const [local, setLocal] = useState<Local>({ at: 0, hubIdx: 0, idx: 0, route: "list", done: null, failed: false });
  let cur = local;
  if (local.at !== at || local.hubIdx !== hubIdx) {
    // 新しい候補が来たら、はじめから。B さんが番号を変えた(iPhone で → を押した)ら、それに合わせる。
    cur = local.at === at ? { ...local, hubIdx, idx: hubIdx } : { at, hubIdx, idx: hubIdx, route: "list", done: null, failed: false };
    setLocal(cur);
  }
  const { idx, route, done, failed } = cur;
  const update = (change: Partial<Local>) => setLocal((before) => (before.at === at ? { ...before, ...change } : before));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const live =
    zc !== null &&
    zc.at !== closedAt &&
    zc.step !== "off" &&
    zc.step !== "go" &&
    zc.step !== "none" &&
    now - zc.at < PICK_TTL_MS &&
    (zc.step === "find" || zc.cands.length > 0);
  const pick = live ? zc : null;
  const count = pick?.cands.length ?? 0;

  const doneTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(doneTimer.current), []);

  const send = () => {
    if (!pick || busy || count === 0 || !onPlace) return;
    const cand = pick.cands[Math.min(idx, count - 1)];
    const key = readSettings().syncKey.trim();
    const kind = route;
    setBusy(true);
    update({ failed: false });
    const query = `${cand.name} ${cand.area}`.trim();
    void readCopiedPlace(key, `https://www.google.com/maps/search/${encodeURIComponent(query)}/`)
      .then((result) => {
        // 読めなかったときは、名前と地域をそのまま行き先にする(Google マップが探してくれる)。
        const draft = result.ok ? { ...result.draft, label: cand.name } : { label: cand.name, destination: query };
        onPlace(draft, kind === "start");
        update({ done: kind });
        const closing = pick.at;
        doneTimer.current = window.setTimeout(() => setClosedAt(closing), DONE_MS);
      })
      .catch(() => update({ failed: true }))
      .finally(() => setBusy(false));
  };

  return {
    pick,
    idx: Math.min(idx, Math.max(0, count - 1)),
    route,
    busy,
    done,
    failed,
    src: pick ? src : null,
    setIdx: (step) => count > 0 && update({ idx: (idx + step + count) % count }),
    setRoute: (next) => !done && update({ route: next }),
    dismiss: () => pick && setClosedAt(pick.at),
    send,
    setSrc,
  };
}

/** VOICE LOG の中に出す札。panelBox は VOICE LOG の枠(板の座標。送るボタンの位置を板の座標に直すのに使う)。 */
export function ZcarPickCard({ state, panelBox }: { state: ZcarPickState; panelBox: Box }) {
  const { pick, idx, route, busy, done, failed } = state;
  const sendRef = useRef<HTMLButtonElement>(null);
  const searching = pick?.step === "find" && pick.cands.length === 0;
  const setSrc = state.setSrc;

  useLayoutEffect(() => {
    const key = sendRef.current;
    const panel = key?.closest(".ms-zterm-panel");
    if (!key || !panel) {
      setSrc(null);
      return;
    }
    const measure = () => {
      const p = panel.getBoundingClientRect();
      const k = key.getBoundingClientRect();
      const scale = p.width / panelBox.w;
      if (!(scale > 0)) return;
      setSrc({
        x: panelBox.x + (k.left - p.left) / scale,
        y: panelBox.y + (k.top - p.top) / scale,
        w: k.width / scale,
        h: k.height / scale,
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [pick?.at, searching, panelBox.x, panelBox.y, panelBox.w, setSrc]);

  if (!pick) return null;
  const cand = pick.cands[idx];
  const word = route === "start" ? "SET" : "SEND";
  return (
    <section className="ms-zc" data-route={route} aria-label="B さんの目的地の候補">
      <div className="ms-zc-tag">
        <b>B</b>
        <span>ZCAR</span>
        <span>{searching ? "SEARCHING" : `${idx + 1} / ${pick.cands.length}`}</span>
      </div>
      <div className="ms-zc-name ms-ja">{searching ? pick.q : cand?.name}</div>
      <div className="ms-zc-area ms-ja">{searching ? "さがしています" : cand?.area}</div>
      {searching ? null : (
        <>
          <div className="ms-zc-seg">
            <button type="button" className="ms-zc-k" data-kind="list" data-on={route === "list" ? "1" : undefined} onClick={() => state.setRoute("list")}>
              <b>≡ LIST</b>
              <small className="ms-ja">リスト登録</small>
            </button>
            <button type="button" className="ms-zc-k" data-kind="start" data-on={route === "start" ? "1" : undefined} onClick={() => state.setRoute("start")}>
              <b>»» START</b>
              <small className="ms-ja">目的地にする</small>
            </button>
          </div>
          <div className="ms-zc-keys">
            <button type="button" className="ms-zc-k" data-kind="nav" onClick={() => state.setIdx(-1)} disabled={pick.cands.length < 2}>
              <b>←</b>
              <small className="ms-ja">まえ</small>
            </button>
            <button ref={sendRef} type="button" className="ms-zc-k" data-kind={route} data-on="1" onClick={state.send} disabled={busy || done !== null}>
              <b>{done ? "DONE" : busy ? "…" : word}</b>
              <small className="ms-ja">{done ? (done === "start" ? "目的地にしました" : "一覧に入れました") : failed ? "もう一度" : route === "start" ? "セット" : "送る"}</small>
            </button>
            <button type="button" className="ms-zc-k" data-kind="nav" onClick={state.dismiss}>
              <b>NO</b>
              <small className="ms-ja">やめる</small>
            </button>
            <button type="button" className="ms-zc-k" data-kind="nav" onClick={() => state.setIdx(1)} disabled={pick.cands.length < 2}>
              <b>→</b>
              <small className="ms-ja">つぎ</small>
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** 右下の LIST / START のキーの字(板に描いてあるものの上に、塗りつぶして描きなおす)。 */
const TARGET_WORD: Record<ZcarRouteKind, [string, string]> = { list: ["≡ LIST", "目的地を選ぶ"], start: ["»» START", "ナビ開始"] };

/** 送るボタンから右下のキーへの線(板の座標・いちばん上に描く)。 */
export function ZcarRoute({ state, list, start }: { state: ZcarPickState; list: Box; start: Box }) {
  const { src, route, pick } = state;
  if (!pick || !src) return null;
  const color = ZC_COLOR[route];
  const dark = "#020a06";
  const target = route === "start" ? start : list;
  const x0 = src.x + src.w / 2;
  const y0 = src.y + src.h + 4;
  const ty = target.y + target.h / 2;
  const x1 = target.x - 6;
  const down = Math.max(0, ty - y0);
  const across = Math.max(0, x1 - x0);
  // 「＞」を 26 ずつ並べる(縦は下向き、横は右向き)。
  const marks: { x: number; y: number; r: number }[] = [];
  for (let l = 14; l < down + across - 18; l += 26) {
    marks.push(l < down ? { x: x0, y: y0 + l, r: 90 } : { x: x0 + (l - down), y: ty, r: 0 });
  }
  const bw = 230;
  const bx = Math.min(x0 + 16, x1 - bw - 24);
  const by = Math.max(ty - 70, y0 + 24);
  const cut = (x: number, y: number, w: number, h: number, c: number) =>
    `${x + c},${y} ${x + w},${y} ${x + w},${y + h - c} ${x + w - c},${y + h} ${x},${y + h} ${x},${y + c}`;
  const [word, note] = TARGET_WORD[route];
  return (
    <svg className="ms-zc-route" viewBox="0 0 1024 566" aria-hidden="true">
      <polygon points={cut(target.x, target.y, target.w, target.h, 12)} fill={color} stroke={color} strokeWidth="2" />
      <text x={target.x + target.w / 2} y={target.y + 42} textAnchor="middle" fill={dark} fontSize="24" fontWeight="700" letterSpacing="1" className="ms-zc-svgword">
        {word}
      </text>
      <text x={target.x + target.w / 2} y={target.y + 66} textAnchor="middle" fill={dark} fontSize="11.5" fontWeight="700" letterSpacing="1" className="ms-ja">
        {note}
      </text>
      {marks.map((m, i) => (
        <polygon
          key={i}
          points="-9,-11 0,-11 11,0 0,11 -9,11 2,0"
          fill={color}
          stroke={dark}
          strokeWidth="2"
          transform={`translate(${m.x} ${m.y}) rotate(${m.r})`}
        />
      ))}
      <polygon points={`${x1 + 6},${ty} ${x1 - 14},${ty - 15} ${x1 - 14},${ty + 15}`} fill={color} stroke={dark} strokeWidth="2" />
      <polygon points={cut(bx, by, bw, 44, 10)} fill={color} stroke={dark} strokeWidth="2" />
      <text x={bx + bw / 2} y={by + 30} textAnchor="middle" fill={dark} fontSize="22" fontWeight="700" letterSpacing="4" className="ms-zc-svgword">
        {`ROUTE ▶ ${route === "start" ? "START" : "LIST"}`}
      </text>
    </svg>
  );
}
