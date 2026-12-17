"use client";

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { CAR_DEVICE_KEY, MIN_SYNC_KEY_LENGTH, readSettings } from "./settings-store";

/**
 * 受信機: 家の PC の Z ターミナルの「だれが話したか・言葉・声」と「みんなの状態」を、車で受け取る。
 *
 * 車載機は VPN(Tailscale)をうらで保てないので、家の PC が zest7.jp の受け口(api/zterm.php)へ置き、
 * 車がそこから取ってくる。中身は、家の PC と車だけが知る鍵で暗号にしてある(サーバーは読めない)。
 *
 * - 鍵は、家の PC が作る。車載機で 1 回だけ `#zr=...` つきの住所を開くと受け取り、この車載機の中にだけ置く
 *   (# のうしろはサーバーへ送られない。受け取ったらすぐ # を消す)。コード・サーバー・同期のデータには入れない。
 * - 受け口を作れるのは、合言葉でつないである車だけ。
 * - 鍵が無い時は、何もしない(通信もしない)。
 * - 車載機で長い鍵を打たなくてよいように、スマホからわたせる: スマホの設定ページで `#zr=...` つきの住所を開くと、
 *   鍵を合言葉で暗号にして受け口へ預け(スマホには残さない)、同じ合言葉の車載機が次に開いた時に受け取る(受け取ったら消える)。
 */
/** 鍵が入った時に出す合図(画面が、地図から Z ターミナルへ切りかわる)。 */
export const ZTERM_LINKED_EVENT = "zcar-zterm-linked";
const STORE_KEY = "zcar-zterm-relay";
const SECRET_SHAPE = /^[0-9a-f]{64}$/;
const ENDPOINT = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/zterm.php`;
/** 新しいものが無いかを見に行く間隔(ミリ秒)。 */
const POLL_MS = 2000;
/** 開いた時に、さかのぼって読む長さ(みんなの状態だけ使う。声は読まない)。状態は 60 秒ごとに届くので、それより少し長く。 */
const CATCH_UP_MS = 70000;
/** つながらない時に待つ長さ(ミリ秒)。 */
const RETRY_MS = 20000;
/** 声が終わったあと、「話している」の印を出しておく長さ(ミリ秒)。 */
const LINGER_MS = 6000;
/** 声が無い(出せない)時に、「話している」の印を出しておく長さ(ミリ秒)。 */
const TEXT_ONLY_MS = 12000;
/** 言葉の長さの上限(長い返事は頭だけ)。 */
const MAX_TEXT = 160;
/** 画面に残しておく数(新しいものが上)。 */
const MAX_LOG = 8;
/** みんなの並び(役わり表の順。いつも同じ場所に出す)。 */
export const ZTERM_MEMBERS = ["B", "Y", "隼", "D", "W", "Z", "X"];
/** 棒の数と、1 本ぶんの時間(動いてから 1 分ごとに 1 本ずつ消える)。 */
const BAR_COUNT = 10;
const BAR_STEP_MS = 60000;

export type ZtermSay = { who: string; text: string; muted: boolean };
export type ZtermLog = { key: number; who: string; text: string };
/** 1 人の状態: work(作業中)・think(考え中)・idle(休み)と、最後に動いた時刻。 */
export type ZtermMember = { state: "work" | "think" | "idle"; at: number };
export type ZtermMembers = Record<string, ZtermMember>;
/**
 * B さんの目的地の候補(家の PC の Z ターミナルで「ZCAR 〇〇」と打ったとき)。俊介さん 2026-12-11。
 * at: 候補を作った時刻(同じ候補かどうかの印)。cands: 候補(名前と地域)。i: いま B さんが出している番号。
 */
export type ZcarPick = { at: number; q: string; cands: { name: string; area: string }[]; i: number; step: string };
export type ZtermFeed = {
  say: ZtermSay | null;
  /** B さんの目的地の候補(無ければ null)。 */
  zc: ZcarPick | null;
  log: ZtermLog[];
  members: ZtermMembers;
  /** いまの声を止めて、次へ。 */
  skip: () => void;
  /** いちばん新しい声を、もう一度はじめから。 */
  repeat: () => void;
};

const readSecret = (): string => {
  try {
    const value = window.localStorage.getItem(STORE_KEY) ?? "";
    return SECRET_SHAPE.test(value) ? value : "";
  } catch {
    return "";
  }
};

/** この車載機が、受信機の鍵を持っているか(持っていれば、サイバーの真ん中は地図ではなく Z ターミナル)。 */
export const ztermLinked = (): boolean => typeof window !== "undefined" && readSecret() !== "";

/** `#zr=...` で渡された鍵を覚えて、# を消す。画面を開いたらすぐ呼ぶ(テーマに関係なく)。 */
export const takeZtermSecretFromHash = (): void => {
  const match = /(?:^#|&)zr=([0-9a-f]{64})(?:&|$)/.exec(window.location.hash);
  if (!match) return;
  try {
    window.localStorage.setItem(STORE_KEY, match[1]);
  } catch {
    /* 覚えられなくても、画面は止めない */
  }
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
};

const isCarDevice = (): boolean => {
  try {
    return window.localStorage.getItem(CAR_DEVICE_KEY) === "car" && !/iPhone|iPad|iPod/.test(navigator.userAgent);
  } catch {
    return false;
  }
};

/** 鍵をわたす時の暗号の鍵(合言葉から作る)。 */
const wrapKey = async (syncKey: string, usage: "encrypt" | "decrypt") =>
  crypto.subtle.importKey("raw", await sha256(`zcar-zterm-wrap-v1:${syncKey}`), "AES-GCM", false, [usage]);

const postJson = (body: Record<string, unknown>) =>
  fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });

/**
 * スマホの設定ページで呼ぶ: `#zr=...` があれば、合言葉で暗号にして受け口へ預ける(この端末には残さない)。
 * none(鍵つきの住所ではない)・sent(預けた)・unpaired(合言葉でつないでいない)・failed(送れなかった)。
 */
export const handOffZtermSecretFromHash = async (): Promise<"none" | "sent" | "unpaired" | "failed"> => {
  const match = /(?:^#|&)zr=([0-9a-f]{64})(?:&|$)/.exec(window.location.hash);
  if (!match) return "none";
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  const syncKey = readSettings().syncKey.trim();
  if (syncKey.length < MIN_SYNC_KEY_LENGTH) return "unpaired";
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrapKey(syncKey, "encrypt"), new TextEncoder().encode(match[1])),
    );
    const response = await postJson({ key: syncKey, wrap: hex(iv.buffer) + hex(sealed.buffer) });
    return response.ok ? "sent" : response.status === 403 ? "unpaired" : "failed";
  } catch {
    return "failed";
  }
};

/** 車載機で呼ぶ: 鍵をまだ持っていなければ、スマホが預けた鍵を受け取る(受け取ると、受け口からは消える)。 */
export const pickUpZtermSecret = async (): Promise<void> => {
  if (!isCarDevice() || readSecret() !== "" || !crypto?.subtle) return;
  const syncKey = readSettings().syncKey.trim();
  if (syncKey.length < MIN_SYNC_KEY_LENGTH) return;
  try {
    const response = await postJson({ key: syncKey, take: true });
    if (!response.ok) return;
    const wrap = ((await response.json()) as { wrap?: unknown }).wrap;
    if (typeof wrap !== "string" || !/^[0-9a-f]{56,400}$/.test(wrap)) return;
    const bytes = new Uint8Array((wrap.match(/../g) ?? []).map((pair) => parseInt(pair, 16)));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await wrapKey(syncKey, "decrypt"), bytes.slice(12));
    const secret = new TextDecoder().decode(plain);
    if (!SECRET_SHAPE.test(secret)) return;
    window.localStorage.setItem(STORE_KEY, secret);
    window.dispatchEvent(new Event(ZTERM_LINKED_EVENT));
  } catch {
    /* 受け取れなくても、画面は止めない(次に開いた時にまた見る) */
  }
};

/**
 * 車載機で短い番号を打ってわたす道: 住所のうしろに `#zc=番号`(12 字。家の PC が出す。30 分だけ・1 回だけ)。
 * 番号から作った鍵で、預けてある受信機の鍵をほどいて覚える。ok(入った)・none(番号つきの住所ではない)・bad(合わない・期限切れ)。
 */
export const takeZtermCodeFromHash = async (): Promise<"none" | "ok" | "bad"> => {
  const match = /(?:^#|&)zc=([0-9a-z-]{12,20})(?:&|$)/i.exec(window.location.hash);
  if (!match) return "none";
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  const code = match[1].toUpperCase().replace(/[^A-Z2-9]/g, "");
  const syncKey = readSettings().syncKey.trim();
  if (code.length !== 12 || syncKey.length < MIN_SYNC_KEY_LENGTH || !crypto?.subtle) return "bad";
  try {
    const response = await postJson({ key: syncKey, codeTake: hex(await sha256(`zcar-zterm-code-id-v1:${code}`)) });
    if (!response.ok) return "bad";
    const wrap = ((await response.json()) as { wrap?: unknown }).wrap;
    if (typeof wrap !== "string" || !/^[0-9a-f]{56,400}$/.test(wrap)) return "bad";
    const bytes = new Uint8Array((wrap.match(/../g) ?? []).map((pair) => parseInt(pair, 16)));
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode("zcar-zterm-code-key-v1"), iterations: 200000 },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const secret = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12)));
    if (!SECRET_SHAPE.test(secret)) return "bad";
    window.localStorage.setItem(STORE_KEY, secret);
    window.dispatchEvent(new Event(ZTERM_LINKED_EVENT));
    return "ok";
  } catch {
    return "bad";
  }
};

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

const sha256 = (text: string): Promise<ArrayBuffer> => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

type Opened = { who: string; text: string; audio: Blob | null; members: ZtermMembers | null; zc?: ZcarPick | null };

/** 候補の形を確かめて読む。null は「候補なし」。 */
const readZc = (value: unknown): ZcarPick | null => {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const cands = Array.isArray(v.cands)
    ? v.cands
        .map((c) => (c && typeof c === "object" ? (c as Record<string, unknown>) : {}))
        .filter((c) => typeof c.name === "string" && c.name)
        .slice(0, 5)
        .map((c) => ({ name: String(c.name).slice(0, 40), area: typeof c.area === "string" ? c.area.slice(0, 40) : "" }))
    : [];
  const at = typeof v.at === "number" ? v.at : 0;
  if (!at) return null;
  const step = typeof v.step === "string" ? v.step : "";
  if (step !== "find" && cands.length === 0) return null;
  const i = typeof v.i === "number" && v.i >= 0 && v.i < cands.length ? Math.floor(v.i) : 0;
  return { at, q: typeof v.q === "string" ? v.q.slice(0, 40) : "", cands, i, step };
};

/** みんなの状態の形を確かめて読む。形: { 名前: [状態, 最後に動いてからの秒] }。 */
const readMembers = (value: unknown, now: number): ZtermMembers | null => {
  if (!value || typeof value !== "object") return null;
  const members: ZtermMembers = {};
  for (const name of ZTERM_MEMBERS) {
    const entry = (value as Record<string, unknown>)[name];
    if (!Array.isArray(entry)) continue;
    const state = entry[0] === "work" || entry[0] === "think" ? entry[0] : "idle";
    const age = typeof entry[1] === "number" && entry[1] >= 0 ? entry[1] : 86400;
    members[name] = { state, at: now - age * 1000 };
  }
  return members;
};

/** 暗号のかたまりをほどく。形: "ZT1" + 乱数12 + AES-GCM( 長さ4 + JSON + 声 )。 */
const open = async (key: CryptoKey, data: ArrayBuffer): Promise<Opened | null> => {
  const bytes = new Uint8Array(data);
  if (bytes.length < 3 + 12 + 16 + 4 || bytes[0] !== 0x5a || bytes[1] !== 0x54 || bytes[2] !== 0x31) return null;
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(3, 15) }, key, bytes.slice(15)));
  const jsonLength = new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0);
  if (jsonLength > plain.length - 4) return null;
  const head = JSON.parse(new TextDecoder().decode(plain.slice(4, 4 + jsonLength))) as Record<string, unknown>;
  const who = typeof head.who === "string" ? head.who.slice(0, 4) : "";
  const text = typeof head.text === "string" ? head.text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT) : "";
  const mime = head.mime === "audio/mpeg" || head.mime === "audio/wav" ? head.mime : "";
  const sound = plain.slice(4 + jsonLength);
  return {
    who,
    text,
    audio: mime && sound.length > 0 ? new Blob([sound], { type: mime }) : null,
    members: readMembers(head.st, Date.now()),
    zc: "zc" in head ? readZc(head.zc) : undefined,
  };
};

/** 受信機の鍵を持っているか(鍵があとから届いた時も、すぐ変わる)。 */
export function useZtermLinked(): boolean {
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    const refresh = () => setLinked(ztermLinked());
    refresh();
    window.addEventListener(ZTERM_LINKED_EVENT, refresh);
    return () => window.removeEventListener(ZTERM_LINKED_EVENT, refresh);
  }, []);
  return linked;
}

/**
 * 受信機から届いたもの: いま話している言葉(無ければ null)、これまでの言葉(新しいものが上)、みんなの状態。
 * 声もここから出す。on が false(鍵を持っていない)なら何もしない。
 */
export function useZtermRelay(on: boolean): ZtermFeed {
  const [say, setSay] = useState<ZtermSay | null>(null);
  const [log, setLog] = useState<ZtermLog[]>([]);
  const [members, setMembers] = useState<ZtermMembers>({});
  const [zc, setZc] = useState<ZcarPick | null>(null);
  const count = useRef(0);
  const queue = useRef<(Opened & { again?: boolean })[]>([]);
  const playing = useRef(false);
  const controls = useRef({ skip: () => {}, repeat: () => {} });

  useEffect(() => {
    if (!on) return;
    const secret = readSecret();
    const syncKey = readSettings().syncKey.trim();
    if (!secret || !crypto?.subtle) return;
    let stopped = false;
    let timer = 0;
    let hideTimer = 0;
    let player: HTMLAudioElement | null = null;
    // いま出している声を、すぐ終わらせる手(スキップ用)。出していなければ null。
    let cut: (() => void) | null = null;
    let last: Opened | null = null;

    const playNext = () => {
      if (stopped) return;
      const next = queue.current.shift();
      if (!next) {
        playing.current = false;
        return;
      }
      playing.current = true;
      window.clearTimeout(hideTimer);
      last = next;
      // もう一度(リピート)の時は、言葉の行を増やさない。
      if (!next.again) {
        count.current += 1;
        const entry = { key: count.current, who: next.who, text: next.text };
        setLog((before) => [entry, ...before].slice(0, MAX_LOG));
      }
      // 話した人は「いま動いた」ことにする(状態が届かない人も、話した時は棒が点く)。
      setMembers((before) => ({ ...before, [next.who]: { state: before[next.who]?.state ?? "idle", at: Date.now() } }));
      const finish = (wait: number) => {
        if (stopped) return;
        hideTimer = window.setTimeout(() => {
          if (queue.current.length === 0) setSay(null);
        }, wait);
        playNext();
      };
      let done = false;
      if (!next.audio) {
        setSay({ who: next.who, text: next.text, muted: false });
        const endText = (wait: number) => {
          if (done) return;
          done = true;
          cut = null;
          finish(wait);
        };
        const textTimer = window.setTimeout(() => endText(LINGER_MS), Math.min(TEXT_ONLY_MS, 2500 + next.text.length * 90));
        cut = () => {
          window.clearTimeout(textTimer);
          endText(0);
        };
        return;
      }
      const url = URL.createObjectURL(next.audio);
      const audio = new Audio(url);
      player = audio;
      const end = (wait: number) => {
        if (done) return;
        done = true;
        cut = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        URL.revokeObjectURL(url);
        if (player === audio) player = null;
        finish(wait);
      };
      cut = () => end(0);
      audio.onended = () => end(LINGER_MS);
      audio.onerror = () => end(TEXT_ONLY_MS);
      setSay({ who: next.who, text: next.text, muted: false });
      audio.play().catch(() => {
        // 画面にまだ触れていない(ブラウザが声を出させない)。言葉だけ出す。
        setSay({ who: next.who, text: next.text, muted: true });
        window.setTimeout(() => end(LINGER_MS), TEXT_ONLY_MS - LINGER_MS);
      });
    };

    controls.current = {
      skip: () => cut?.(),
      repeat: () => {
        if (!last) return;
        queue.current.unshift({ ...last, again: true });
        if (cut) cut();
        else if (!playing.current) playNext();
      },
    };

    void (async () => {
      const id = hex(await sha256(`zcar-zterm-id-v1:${secret}`));
      const key = await crypto.subtle.importKey("raw", await sha256(`zcar-zterm-enc-v1:${secret}`), "AES-GCM", false, ["decrypt"]);
      let since = -1;
      // これより新しいものだけ、声と言葉を出す(開く前のものは、みんなの状態だけ使う)。
      let liveFrom = Number.MAX_SAFE_INTEGER;
      let claimed = false;

      const claim = async () => {
        if (syncKey.length < MIN_SYNC_KEY_LENGTH) return false;
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: syncKey, claim: id }),
          cache: "no-store",
        });
        return response.ok;
      };

      const poll = async () => {
        if (stopped) return;
        let wait = POLL_MS;
        try {
          if (document.visibilityState === "visible") {
            if (!claimed) claimed = await claim();
            if (claimed) {
              const response = await fetch(`${ENDPOINT}?id=${id}&since=${since}`, { cache: "no-store" });
              if (response.status === 404) {
                claimed = false;
                wait = RETRY_MS;
              } else if (response.status === 204) {
                if (since < 0) {
                  // 最初の問い合わせ: 今の時刻をもらい、少し前からすぐ読みなおす(みんなの状態が、開いてすぐ出るように)。
                  liveFrom = Number(response.headers.get("X-Zterm-Now")) || Date.now();
                  since = liveFrom - CATCH_UP_MS;
                  wait = 300;
                }
              } else if (response.ok) {
                const seq = Number(response.headers.get("X-Zterm-Seq"));
                const data = await response.arrayBuffer();
                if (Number.isFinite(seq) && seq > since) since = seq;
                const opened = await open(key, data).catch(() => null);
                if (opened?.members) {
                  const fresh = opened.members;
                  setMembers((before) => {
                    const merged: ZtermMembers = { ...before };
                    for (const name of Object.keys(fresh)) {
                      merged[name] = { state: fresh[name].state, at: Math.max(fresh[name].at, before[name]?.at ?? 0) };
                    }
                    return merged;
                  });
                }
                if (opened && opened.zc !== undefined) setZc(opened.zc);
                if (opened && (opened.text || opened.audio) && seq > liveFrom) {
                  queue.current.push(opened);
                  if (!playing.current) playNext();
                }
                wait = 300;
              } else {
                wait = RETRY_MS;
              }
            } else {
              wait = RETRY_MS;
            }
          }
        } catch {
          wait = RETRY_MS;
        }
        if (!stopped) timer = window.setTimeout(() => void poll(), wait);
      };
      void poll();
    })();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(hideTimer);
      if (player) player.pause();
      queue.current = [];
      playing.current = false;
      controls.current = { skip: () => {}, repeat: () => {} };
    };
  }, [on]);

  return { say, zc, log, members, skip: () => controls.current.skip(), repeat: () => controls.current.repeat() };
}

type Box = { x: number; y: number; w: number; h: number };
const place = (box: Box) => ({ left: box.x, top: box.y, width: box.w, height: box.h });

/**
 * サイバーの真ん中(地図のかわり): Z ターミナルで話した人の札と言葉。新しいものが上で、いちばん上は大きく出す。
 * 鍵を持っている車載機でだけ出す(持っていなければ、今までどおり地図)。
 * わくの左半分を押すと「もう一度」、右半分を押すと「次へ」(見た目は変えない)。
 */
export function ZtermPanel({ box, feed, card }: { box: Box; feed: ZtermFeed; card?: ReactNode }) {
  const { say, log } = feed;
  return (
    <div className="ms-zterm-panel" style={place(box)}>
      <header>
        <i>VOICE LOG</i>
        <em data-on={say ? "1" : undefined}>{say ? (say.muted ? "TEXT ONLY" : "ON AIR") : "STANDBY"}</em>
      </header>
      {card}
      {log.length === 0 ? (
        card ? null : <p>NO SIGNAL</p>
      ) : (
        <ol role="log">
          {log.map((entry, index) => (
            <li key={entry.key} data-who={entry.who || "Z"} data-now={index === 0 && say ? "1" : undefined}>
              <b>{entry.who || "Z"}</b>
              <span className="ms-ja">{entry.text}</span>
            </li>
          ))}
        </ol>
      )}
      <button type="button" className="ms-zterm-tap" data-side="l" aria-label="もう一度" onClick={feed.repeat} />
      <button type="button" className="ms-zterm-tap" data-side="r" aria-label="次へ" onClick={feed.skip} />
    </div>
  );
}

/**
 * サイバーの左の列(気温・天気・世界の時計のかわり): みんなの状態。
 * いちばん上に、いま話している人を大きく。その下に 7 人を、いつも同じ並びで出す。
 * 棒は「どれだけ最近動いたか」: 作業中・考え中は全部点き、止まってから 1 分ごとに 1 本ずつ消える。
 */
export function ZtermMemberList({ box, feed }: { box: Box; feed: ZtermFeed }) {
  const { say, members } = feed;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="ms-zterm-members" style={place(box)}>
      <div className="ms-zterm-speaker" data-who={say ? say.who || "Z" : undefined} data-on={say ? "1" : undefined}>
        <b className="ms-ja">{say ? say.who || "Z" : "--"}</b>
        <span>{say ? "SPEAKING" : "STANDBY"}</span>
      </div>
      <ul>
        {ZTERM_MEMBERS.map((name) => {
          const member = members[name];
          const busy = member ? member.state !== "idle" : false;
          const speaking = say?.who === name;
          const lit = !member
            ? 0
            : busy || speaking
              ? BAR_COUNT
              : Math.max(0, BAR_COUNT - Math.floor(Math.max(0, now - member.at) / BAR_STEP_MS));
          return (
            <li key={name} data-who={name} data-on={busy || speaking ? "1" : undefined}>
              <b className="ms-ja">{name}</b>
              <span aria-hidden="true">
                {Array.from({ length: BAR_COUNT }, (_, i) => (
                  <i key={i} data-lit={i < lit ? "1" : undefined} />
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * ノーマル(近未来)のテーマ用(俊介さん 2026-12-13「AI がそこにいる感じに溶け込ませて」)。
 * 左の列の「世界の時刻」の所に出す、みんなの小さな列。W と Z をいちばん上に、B は NAVI の札つき。
 * 色は Z ターミナルと同じ(CSS の .zt-normal-*)。光らせない・点滅させない。
 */
export const ZTERM_NORMAL_ORDER = ["W", "Z", "D", "Y", "X", "隼", "B"];
const NORMAL_TAG: Record<string, string> = { W: "CODEX", Z: "GAMING2", B: "NAVI" };
const NORMAL_BARS = 8;

export function ZtermNormalMembers({ feed }: { feed: ZtermFeed }) {
  const { say, members } = feed;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <article className="green-world-times-card zt-normal-members" aria-label="Z Terminal members">
      <small>MEMBERS</small>
      <ul>
        {ZTERM_NORMAL_ORDER.map((name) => {
          const member = members[name];
          const busy = member ? member.state !== "idle" : false;
          const speaking = say?.who === name;
          const lit = !member
            ? 0
            : busy || speaking
              ? NORMAL_BARS
              : Math.max(0, NORMAL_BARS - Math.floor(Math.max(0, now - member.at) / BAR_STEP_MS));
          return (
            <li key={name} data-who={name} data-on={busy || speaking ? "1" : undefined}>
              <b className="ms-ja">{name}</b>
              <span aria-hidden="true">
                {Array.from({ length: NORMAL_BARS }, (_, i) => (
                  <i key={i} data-lit={i < lit ? "1" : undefined} />
                ))}
              </span>
              <em>{speaking ? "ON AIR" : NORMAL_TAG[name] ?? ""}</em>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

/**
 * ノーマルのまん中のメーターに重ねる印: 話している人の色の弧(外の輪)・丸の中いっぱいの返事の窓。
 * 話していない時は何も出さない。押しても何も起きない(下の地図やボタンの邪魔をしない)。
 */
export function ZtermNormalGaugeOverlay({ feed }: { feed: ZtermFeed }) {
  const { say } = feed;
  if (!say) return null;
  const who = say.who || "Z";
  return (
    <div className="zt-normal-overlay" data-who={who} aria-live="polite">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="zt-normal-arc" cx="50" cy="50" r="49" pathLength="100" />
        <circle className="zt-normal-dots" cx="50" cy="50" r="49" pathLength="100" />
      </svg>
      {/* 丸の中いっぱいの窓に、返事の文を大きく出す(俊介さん 2026-12-17・見本 B)。上の行に「だれ · 担当 · ON AIR」 */}
      <p className="zt-normal-say">
        <b className="ms-ja">
          {who}
          <small>{NORMAL_TAG[who] && who !== "B" ? ` · ${NORMAL_TAG[who]}` : ""} · {say.muted ? "TEXT ONLY" : "ON AIR"}</small>
        </b>
        <span className="ms-ja">{say.text || (say.muted ? "TEXT ONLY" : "")}</span>
      </p>
    </div>
  );
}

/** 上の帯の「いま話している人」の印。 */
export function ZtermNormalChip({ feed }: { feed: ZtermFeed }) {
  const { say } = feed;
  if (!say) return null;
  const who = say.who || "Z";
  return (
    <span className="zt-normal-chip" data-who={who}>
      <b className="ms-ja">{who}</b>
      <i>SPEAKING</i>
    </span>
  );
}

/** 話している人の色(ノーマルの印と同じ)。 */
const NEON_COLOR: Record<string, string> = {
  W: "#dfe5ea",
  Z: "#c8e04a",
  D: "#ff8a3d",
  Y: "#b48cf2",
  X: "#62aaf2",
  隼: "#19e3d2",
  B: "#b4bac0",
};
/** 丸い地図の窓の半径に対する、メーターの外の縁の半径の割合。 */
const NEON_RING_SCALE = 1.435;

/**
 * ノーマル(近未来)のメーターの外の縁を、ネオン管のように、いま話している人の色で光らせる
 * (俊介さん 2026-12-14「ネオンの LED の看板のチューブみたいに、リング全体が喋っている人と連動して光る」)。
 * 席に分けない・色を混ぜない。誰も話していない時は出さない。点滅させない。
 * テーマの色変え(filter)の外から重ねるので、人の色がそのまま出る。
 */
export function ZtermNeonRing({ feed, windowRef }: { feed: ZtermFeed; windowRef: RefObject<HTMLElement | null> }) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ cx: number; cy: number; r: number } | null>(null);
  const who = feed.say ? feed.say.who || "Z" : null;
  useEffect(() => {
    const layer = layerRef.current;
    const map = windowRef.current;
    if (!who || !layer || !map || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const base = layer.getBoundingClientRect();
      const rect = map.getBoundingClientRect();
      const half = rect.width / 2;
      const next = {
        cx: Math.round(rect.left - base.left + half),
        cy: Math.round(rect.top - base.top + half),
        r: Math.round(half * NEON_RING_SCALE),
      };
      setBox((current) => (current && current.cx === next.cx && current.cy === next.cy && current.r === next.r ? current : next));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    observer.observe(map);
    return () => observer.disconnect();
  }, [windowRef, who]);
  if (!who) return null;
  const color = NEON_COLOR[who] ?? NEON_COLOR.Z;
  return (
    <div ref={layerRef} className="zt-neon" data-who={who} aria-hidden="true">
      {box ? (
        <svg className="zt-neon-ring" style={{ left: box.cx - box.r - 40, top: box.cy - box.r - 40 }} width={box.r * 2 + 80} height={box.r * 2 + 80}>
          <defs>
            <filter id="zt-neon-wide" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="7" />
            </filter>
            <filter id="zt-neon-near" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.2" />
            </filter>
          </defs>
          <circle cx={box.r + 40} cy={box.r + 40} r={box.r} stroke={color} strokeWidth={16} fill="none" opacity={0.55} filter="url(#zt-neon-wide)" />
          <circle cx={box.r + 40} cy={box.r + 40} r={box.r} stroke={color} strokeWidth={7} fill="none" filter="url(#zt-neon-near)" />
          <circle cx={box.r + 40} cy={box.r + 40} r={box.r} stroke="#ffffff" strokeWidth={2} fill="none" opacity={0.75} />
        </svg>
      ) : null}
    </div>
  );
}

/**
 * ノーマルの右の柱(水温の欄)に出す、「いま話している人」の大きな札(俊介さん 2026-12-14「大きくドーンと」)。
 * 上の帯の小さな札のかわり。色は Z ターミナルと同じ人の色(テーマの色変えは CSS で打ち消す)。
 */
export function ZtermSpeakerCard({ feed }: { feed: ZtermFeed }) {
  const { say } = feed;
  if (!say) return null;
  const who = say.who || "Z";
  const tag = NORMAL_TAG[who];
  return (
    <article className="green-obd-card zt-speaker-card" data-who={who} aria-live="polite">
      <small>NOW SPEAKING</small>
      <p>
        <b className="ms-ja">{who}</b>
        <span className="ms-ja">が話しています</span>
      </p>
      <span>{tag ? `${tag} · ` : ""}{say.muted ? "TEXT ONLY" : "ON AIR"}</span>
    </article>
  );
}
