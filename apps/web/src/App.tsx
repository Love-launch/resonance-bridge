import { useState } from "react";
import type { PublicSegment, RoleView, StatementCard } from "@rb/protocol";
import { useRoom, type SegmentChoice, type UseRoom } from "./useRoom.js";
import type { RoomState } from "./roomState.js";

export function App() {
  const room = useRoom();
  const { state } = room;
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
        <Room view={view} state={state} room={room} />
      ) : (
        <section className="card">
          <h2>进入房间</h2>
          <div className="forms">
            <div className="form">
              <label htmlFor="name">你的名字</label>
              <input id="name" value={name} maxLength={20} onChange={(event) => setName(event.target.value)} />
              <button type="button" data-testid="create-room" onClick={() => room.createRoom("bridge-01", name || "玩家")}>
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
              <button
                type="button"
                data-testid="join-room"
                onClick={() => room.joinRoom(code, name || "玩家")}
                disabled={code.length !== 6}
              >
                加入房间
              </button>
            </div>
          </div>
          {state.status === "closed" && (
            <p className="warn">
              与服务端的连接已断开。
              <button type="button" className="link" onClick={room.connect}>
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
        <p className="muted">所有判定以服务端投影为准；界面只按投影里的动作白名单开放按钮。</p>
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

function Room({ view, state, room }: { view: RoleView; state: RoomState; room: UseRoom }) {
  const can = (action: string) => view.actions.includes(action as RoleView["actions"][number]);
  const myReady = view.role === "a" ? (state.seats?.a ?? false) : (state.seats?.b ?? false);
  const [acked, setAcked] = useState(false);

  return (
    <>
      <section className="card">
        <div className="room-head">
          <h2>
            房间 <span data-testid="room-code">{state.code ?? "—"}</span>
          </h2>
          {/* 阶段是异步变化的，用 status 让读屏软件播报，而不是靠视觉轮询 */}
          <span className="badge" data-testid="phase" role="status" aria-live="polite">
            {phaseLabel(view.phase)}
          </span>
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
            <dd className={state.hashOk ? "ok" : "warn"}>
              {state.hashOk ? "viewHash 一致" : "viewHash 不一致，请联系维护者"}
            </dd>
          </div>
        </dl>

        <div className="actions-row">
          <button
            type="button"
            data-testid="ready"
            aria-pressed={myReady}
            onClick={() => room.setReady(!myReady)}
            disabled={!can("room.ready")}
          >
            {myReady ? "取消就绪" : "我已就绪"}
          </button>
          <button type="button" data-testid="start" onClick={room.startRoom} disabled={!can("room.start") || view.phase !== "ready"}>
            开始一局
          </button>
          <button type="button" className="secondary" data-testid="leave" onClick={room.leaveRoom} disabled={!can("room.leave")}>
            离开房间
          </button>
        </div>
      </section>

      <section className="card">
        <h2>你的线索（只有你能看到）</h2>
        <ul className="clues" aria-label="你的线索，只有你能看到">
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
        <ol className="segments" aria-label="桥梁六段的公开进度">
          {view.publicSegments.map((segment) => (
            <li key={segment.index} className={segment.status === "confirmed" ? "confirmed" : undefined}>
              <span className="index">第 {segment.index} 段</span>
              <span className="choice">{segment.choice ?? "未指定"}</span>
              <span className="muted">{segment.status === "confirmed" ? "已确认" : "待确认"}</span>
            </li>
          ))}
        </ol>
      </section>

      {view.phase === "playing" && (
        <>
          <section className="card">
            <h2>语句卡（受限发言）</h2>
            <p className="muted">用卡片说话，一次一张；自由文本留到后续版本。</p>
            <ul className="cards">
              {view.statementCards.map((card) => (
                <li key={card.id}>
                  <span className={`kind kind-${card.kind}`}>{kindLabel(card.kind)}</span>
                  <span className="card-text">{card.text}</span>
                  <button
                    type="button"
                    className="small"
                    data-testid={`card-${card.id}`}
                    aria-label={`说出：${card.text}`}
                    onClick={() => room.speakCard(card.id)}
                    disabled={!can("comm.speak")}
                  >
                    说出
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <AssignPanel view={view} room={room} can={can} />
          <SubmitPanel view={view} room={room} can={can} />
        </>
      )}

      {state.spoken.length > 0 && (
        <section className="card">
          <h2>对话记录</h2>
          <ol className="transcript" aria-live="polite" aria-relevant="additions">
            {state.spoken.map((entry, index) => (
              <li key={`${entry.turn}-${index}`} data-testid={`spoken-${index}`}>
                <span className={entry.from === "self" ? "who self" : "who peer"}>
                  {entry.from === "self" ? "你" : "对方"}
                </span>
                <span>{cardTextOf(view, entry.cardId) ?? entry.text ?? "（空发言）"}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {view.phase === "settled" && (
        <section className="card">
          <h2>复盘</h2>
          {state.debrief ? (
            <div className="debrief">
              <p data-testid="debrief-prompt">{state.debrief.prompt}</p>
              <ul>
                {state.debrief.observations.map((item) => (
                  <li key={`${item.dimension}-${item.text}`}>{item.text}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="muted">复盘文案尚未到达。</p>
          )}
          <button
            type="button"
            data-testid="ack"
            onClick={() => {
              setAcked(true);
              room.ackDebrief();
            }}
            disabled={!can("debrief.ack")}
          >
            {acked ? "已标记为已读" : "我已读完复盘"}
          </button>
        </section>
      )}
    </>
  );
}

function AssignPanel({
  view,
  room,
  can,
}: {
  view: RoleView;
  room: UseRoom;
  can: (action: string) => boolean;
}) {
  const [draft, setDraft] = useState<Record<number, string>>({});
  const pending = view.publicSegments.filter((segment) => segment.choice === null);

  if (pending.length === 0) return null;

  return (
    <section className="card">
      <h2>指定段落走法</h2>
      <p className="muted">先把自己确定的段落标出来，双方看到的是同一份公开进度。</p>
      <ul className="assign">
        {pending.map((segment) => (
          <li key={segment.index}>
            <span className="index">第 {segment.index} 段</span>
            <select
              data-testid={`assign-${segment.index}`}
              aria-label={`第 ${segment.index} 段的可选走法`}
              value={draft[segment.index] ?? segment.choices[0] ?? ""}
              onChange={(event) => setDraft((previous) => ({ ...previous, [segment.index]: event.target.value }))}
            >
              {segment.choices.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="small"
              data-testid={`assign-submit-${segment.index}`}
              aria-label={`指定第 ${segment.index} 段的走法`}
              disabled={!can("bridge.assign")}
              onClick={() => room.assignSegment(segment.index, draft[segment.index] ?? segment.choices[0] ?? "")}
            >
              指定
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SubmitPanel({
  view,
  room,
  can,
}: {
  view: RoleView;
  room: UseRoom;
  can: (action: string) => boolean;
}) {
  const [draft, setDraft] = useState<Record<number, string>>({});

  const valueOf = (segment: PublicSegment): string =>
    draft[segment.index] ?? segment.choice ?? segment.choices[0] ?? "";

  const submit = () => {
    const segments: SegmentChoice[] = view.publicSegments.map((segment) => ({
      index: segment.index,
      choice: valueOf(segment),
    }));
    room.submitBridge(segments);
  };

  return (
    <section className="card">
      <h2>提交桥梁</h2>
      <p className="muted">六段各选一个走法；提交即结算，不能撤回。</p>
      <ul className="assign">
        {view.publicSegments.map((segment) => (
          <li key={segment.index}>
            <span className="index">第 {segment.index} 段</span>
            <select
              data-testid={`submit-${segment.index}`}
              aria-label={`提交时第 ${segment.index} 段的走法`}
              value={valueOf(segment)}
              onChange={(event) => setDraft((previous) => ({ ...previous, [segment.index]: event.target.value }))}
            >
              {segment.choices.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      <button type="button" data-testid="submit-bridge" onClick={submit} disabled={!can("bridge.submit")}>
        提交桥梁
      </button>
    </section>
  );
}

function cardTextOf(view: RoleView, cardId: string | undefined): string | null {
  if (!cardId) return null;
  const card: StatementCard | undefined = view.statementCards.find((item) => item.id === cardId);
  return card?.text ?? null;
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
