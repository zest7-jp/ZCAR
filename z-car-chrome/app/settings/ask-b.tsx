"use client";

/**
 * スマホの「目的地」タブの「B に頼む」(俊介さん 2026-12-16「iPhone の ZCAR から使えたらいいな」「A」)。
 * 言葉を zterm.php に置くと、家の PC の zcar-ask.js が取りに来て、ナビ係(B)に渡す。
 * B さんが場所を調べて、目的地の一覧に足して★にする(一覧に B の札が出る)。
 * 送れるのは、合言葉で車とつないであるスマホだけ。言葉は家の PC が取ると、サーバーから消える。
 */
import { useState } from "react";

const ENDPOINT = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/zterm.php`;
const MAX_TEXT = 200;

type State = "idle" | "sending" | "sent" | "no-receiver" | "busy" | "error";

const NOTE: Record<State, string> = {
  idle: "店の名前や「近くのコンビニ」など。B さんが調べて★に入れます。",
  sending: "送っています…",
  sent: "B さんに送りました。調べて★に入れます(少しかかります)。",
  "no-receiver": "車の Z ターミナルの受信機が、まだつながっていません。",
  busy: "続けて送りすぎです。少し待ってから送ってください。",
  error: "送れませんでした。電波を確かめて、もう一度送ってください。",
};

export function AskB({ syncKey }: { syncKey: string }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<State>("idle");

  const send = async () => {
    const ask = text.trim();
    if (!ask || state === "sending") return;
    setState("sending");
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: syncKey, ask }),
      });
      if (res.ok) {
        setState("sent");
        setText("");
      } else {
        setState(res.status === 409 ? "no-receiver" : res.status === 429 ? "busy" : "error");
      }
    } catch {
      setState("error");
    }
  };

  return (
    <form
      className="zr-ask"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <p className="zr-ask-head">
        <small>ASK B</small>
        <b>B に頼む</b>
      </p>
      <div className="zr-ask-row">
        <input
          type="text"
          value={text}
          maxLength={MAX_TEXT}
          placeholder="例: 枚方のエディオン"
          enterKeyHint="send"
          onChange={(event) => {
            setText(event.target.value);
            if (state !== "sending") setState("idle");
          }}
        />
        <button type="submit" disabled={!text.trim() || state === "sending"}>
          送る
        </button>
      </div>
      <p className={`zr-ask-note is-${state}`} role="status">
        {NOTE[state]}
      </p>
    </form>
  );
}
