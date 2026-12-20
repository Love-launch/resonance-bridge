import { useState } from "react";
import type { RoleView } from "@rb/protocol";
import { useRoom } from "./useRoom.js";

export function App() {
  const { state, createRoom, joinRoom, connect } = useRoom();
  const [code, setCode] = useState("");
  const [name, setName] = useState("玩家");

  const view: RoleView | null = state.view;

  return (
    <main className="page">
      <header className="header">
        <div>
          <h1>共鸣之桥 · Resonance Bridge</h1>
          <p className="subtitle">两人各持一半线索，用受限的沟通方式把桥搭过河。</p>
        </div>
        <span className={`status status-${state.status}`}>{labelOfStatus(state.status)}</span>
      </header>

      {view ? (
        <Room view={view} code={state.code} hashOk={state.hashOk} />
      ) : (
        <section className="card">
          <h2>进入房间</h2>
          <div className="forms">
            <div className="form">
              <label htmlFor="name">你的名字</label>
              <input id="name" value={name} maxLength={20} onChange={(event) => setName(event.target.value)} />
              <button type="button" onClick={() => createRoom("bridge-01", name || "玩家")}>
                创建房间
              </button>
            </div>
            <div className="form">
              <label htmlFor="code">6 位房间码</label>
              <input
                id="code"
                value={code}
                maxLength={6}
                placeholder="ABC123"
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
              <button type="button" onClick={() => joinRoom(code, name || "玩家")} disabled={code.length !== 6}>
                加入房间
              </button>
            </div>
          </div>
          {state.status === "closed" && (
            <p className="warn">
              与服务端的连接已断开。
              <button type="button" className="link" onClick={connect}>
                重新连接
              </button>
            </p>
          )}
        </section>
      )}

      {state.errors.length > 0 && (
        <section className="card errors" aria-live="polite">
          <h2>服务端返回</h2>
          <ul>
            {state.errors.map((error, index) => (
              <li key={`${error}-${index}`}>{error}</li>
            ))}
          </ul>
        </section>
      )}

      <footer className="footer">
        <p>
          {view ? view.labels.simulatedNotice : "本场景为模拟推演，用于练习沟通方式，不是心理咨询。"}
        </p>
        <p className="muted">
          AI 陪练标识（不可关闭）：<strong>{view ? view.labels.aiSimulated : "AI 模拟，非真人"}</strong>
        </p>
        <p className="muted">W1 阶段为只读房间页：可创建/加入房间，玩法动作在后续工作包开放。</p>
      </footer>
    </main>
  );
}

function labelOfStatus(status: string): string {
  switch (status) {
    case "open":
      return "已连接";
    case "connecting":
      return "连接中";
    case "closed":
      return "已断开";
    default:
      return "未连接";
  }
}

function Room({ view, code, hashOk }: { view: RoleView; code: string | null; hashOk: boolean }) {
  return (
    <>
      <section className="card">
        <div className="room-head">
          <h2>房间 {code ?? "—"}</h2>
          <span className="badge">{phaseLabel(view.phase)}</span>
        </div>
        <dl className="meta">
          <div>
            <dt>你的角色</dt>
            <dd>{view.role === "a" ? "上游一侧（a）" : "下游一侧（b）"}</dd>
          </div>
          <div>
            <dt>回合</dt>
            <dd>
              {view.turn}（剩余 {view.turnsLeft}）
            </dd>
          </div>
          <div>
            <dt>对方</dt>
            <dd>
              {view.peerStatus.online ? "在线" : "离线"} · {view.peerStatus.ready ? "已就绪" : "未就绪"}
            </dd>
          </div>
          <div>
            <dt>投影校验</dt>
            <dd className={hashOk ? "ok" : "warn"}>{hashOk ? "viewHash 一致" : "viewHash 不一致，请联系维护者"}</dd>
          </div>
        </dl>
      </section>

      <section className="card">
        <h2>你的线索（只有你能看到）</h2>
        <ul className="clues">
          {view.myClues.map((clue) => (
            <li key={clue.id}>
              <p>{clue.text}</p>
              {clue.requiresEvidence && <span className="tag">需要说明依据</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>桥梁进度（公开信息）</h2>
        <ol className="segments">
          {view.publicSegments.map((segment) => (
            <li key={segment.index} className={segment.status === "confirmed" ? "confirmed" : undefined}>
              <span className="index">第 {segment.index} 段</span>
              <span className="choice">{segment.choice ?? "未指定"}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card">
        <h2>语句卡</h2>
        <ul className="cards">
          {view.statementCards.map((card) => (
            <li key={card.id}>
              <span className={`kind kind-${card.kind}`}>{kindLabel(card.kind)}</span>
              {card.text}
            </li>
          ))}
        </ul>
        <p className="muted">当前可用动作：{view.actions.join("、")}（W1 只读，按钮未开放）</p>
      </section>
    </>
  );
}

function phaseLabel(phase: RoleView["phase"]): string {
  switch (phase) {
    case "created":
      return "等待对方加入";
    case "ready":
      return "双方已就绪";
    case "playing":
      return "进行中";
    case "settled":
      return "已结算";
    default:
      return "已关闭";
  }
}

function kindLabel(kind: "question" | "constraint" | "ack"): string {
  if (kind === "question") return "提问";
  if (kind === "constraint") return "约束";
  return "复述";
}
