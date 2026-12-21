import { useEffect, useRef, useState } from "react";
import {
  LABEL_AI_SIMULATED,
  MAX_FREE_TEXT_CODE_POINTS,
  type ContentSummary,
  type PublicSegment,
  type RoleView,
  type StatementCard,
} from "@rb/protocol";
import { useContentList, type ContentListState } from "./contentApi.js";
import { useRoom, type SegmentChoice, type UseRoom } from "./useRoom.js";
import type { RoomState } from "./roomState.js";
import { BridgeScene } from "./BridgeScene.js";
import { lastSpokenSignal, spokenSignal } from "./bridgeVisual.js";

export function App() {
  const room = useRoom();
  const { state } = room;
  const scenes = useContentList();
  const [code, setCode] = useState("");
  const [name, setName] = useState("玩家");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freeText, setFreeText] = useState(false);

  // 列表到达后默认选中第一个场景，少一次点击；用户点了别的就被覆盖
  useEffect(() => {
    if (selectedId === null && scenes.items.length > 0) setSelectedId(scenes.items[0]?.id ?? null);
  }, [scenes.items, selectedId]);

  const view: RoleView | null = state.view;
  const selected = scenes.items.find((item) => item.id === selectedId) ?? null;

  return (
    <main className="page">
      <header className="header">
        <div className="brand">
          <p className="eyebrow">沟通练习 · SIMULATED 模拟推演</p>
          <h1>
            共鸣之桥 <span className="brand-en">Resonance Bridge</span>
          </h1>
          <p className="subtitle">两人各持一半线索，用受限的沟通方式把桥搭过河。</p>
        </div>
        <div className="header-side">
          {/* 陪练局的标识常驻顶栏，不提供关闭入口（架构 §1.1 C-3） */}
          {view?.peerStatus.ai && (
            <span className="badge badge-ai" data-testid="ai-header-badge">
              {view.labels.aiSimulated}
            </span>
          )}
          <span className={`status status-${state.status}`} data-testid="conn-status">
            {state.evicted ? "已退出" : labelOfStatus(state.status)}
          </span>
          {/* 被顶号（4001）后不提供重连：再连只会把另一个标签页顶掉，是无谓操作 */}
          {!state.evicted && (
            <button
              type="button"
              className="small secondary"
              data-testid="reconnect"
              onClick={room.connect}
              disabled={state.status === "connecting"}
            >
              重新连接
            </button>
          )}
        </div>
      </header>

      {/* 被顶号（4001）：放在最外层，入口页与房间内都能看到，且不再诱导重连 */}
      {state.evicted && (
        <section className="card errors" role="alert" data-testid="evicted-notice">
          <h2>这个座位已在另一个标签页继续</h2>
          <p>
            本页已被接管，<strong>不再提供重新连接</strong>——再连只会把另一边顶掉。
            请回到那个标签页接着这一局；若想在本页重新开始，刷新页面即可。
          </p>
        </section>
      )}

      {view ? (
        <Room view={view} state={state} room={room} />
      ) : (
        <>
          <ScenePicker scenes={scenes} selectedId={selectedId} onSelect={setSelectedId} />
          <section className="card">
            <h2>进入房间</h2>
            <div className="forms">
              <div className="form">
                <label htmlFor="name">你的名字</label>
                <input id="name" value={name} maxLength={20} onChange={(event) => setName(event.target.value)} />
                <button
                  type="button"
                  data-testid="create-room"
                  disabled={!selected}
                  onClick={() => selected && room.createRoom(selected.id, name || "玩家", freeText)}
                >
                  {selected ? `用《${selected.title}》建房` : "先选一个场景"}
                </button>
                <label className="check" htmlFor="free-text">
                  <input
                    id="free-text"
                    type="checkbox"
                    data-testid="free-text-toggle"
                    checked={freeText}
                    onChange={(event) => setFreeText(event.target.checked)}
                  />
                  <span>允许自由文本（≤{MAX_FREE_TEXT_CODE_POINTS} 字，双方同规则）</span>
                </label>
                <p className="muted">关闭时只能用语句卡；开启后每一句都会先过入站检查。</p>
                <button
                  type="button"
                  className="secondary"
                  data-testid="create-ai-room"
                  disabled={!selected}
                  onClick={() => selected && room.createRoom(selected.id, name || "玩家", freeText, true)}
                >
                  和 AI 陪练开局
                </button>
                <p className="muted">
                  陪练走本地规则引擎，不看你的线索；界面全程标注「AI 模拟，非真人」。
                </p>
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
              <p className="warn">与服务端的连接已断开，点顶栏「重新连接」即可恢复。</p>
            )}
          </section>
          <HelpPanel />
        </>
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
          AI 陪练标识（不可关闭）：<strong>{view ? view.labels.aiSimulated : LABEL_AI_SIMULATED}</strong>
        </p>
        <p className="muted">所有判定以服务端投影为准；界面只按投影里的动作白名单开放按钮。</p>
      </footer>
    </main>
  );
}

function HelpPanel() {
  return (
    <section className="card" aria-labelledby="help-heading" data-testid="help-panel">
      <h2 id="help-heading">帮助与说明</h2>
      <ul className="help-list">
        <li>
          <strong>这是什么</strong>：一款沟通练习游戏，全部内容为 SIMULATED（模拟推演）。
          它<strong>不是心理咨询</strong>，也不用于任何评估或诊断。
        </li>
        <li>
          <strong>AI 陪练</strong>：点「和 AI 陪练开局」可与规则陪练对局，界面始终标注
          「{LABEL_AI_SIMULATED}」，没有关闭入口；真人房里也不会偷偷把对手换成 AI。
        </li>
        <li>
          <strong>隐私</strong>：无需注册、不收集账号信息；房间码只是定位房间，不是凭证。
          房间空闲 30 分钟后回收，事件记录只用于复盘与排错。
        </li>
        <li>
          <strong>如果你正处在困难中</strong>：本项目不是危机干预渠道。请优先联系当地紧急服务、
          专业机构或你信任的人；练习本身不能替代任何形式的帮助。
        </li>
      </ul>
    </section>
  );
}

function ScenePicker({
  scenes,
  selectedId,
  onSelect,
}: {
  scenes: ContentListState;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="card" aria-labelledby="scene-heading">
      <h2 id="scene-heading">选择场景</h2>
      <p className="muted">全部场景均为模拟推演（SIMULATED），用来练习沟通方式，不是心理咨询。</p>

      {scenes.status === "loading" && (
        <p className="muted" data-testid="scene-loading">
          正在加载场景列表…
        </p>
      )}

      {scenes.status === "error" && (
        <p className="warn">
          {scenes.message}{" "}
          <button type="button" className="link" onClick={scenes.reload}>
            重试
          </button>
        </p>
      )}

      {scenes.items.length > 0 && (
        <ul className="scenes" data-testid="scene-list" aria-label="可选场景">
          {scenes.items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={item.id === selectedId ? "scene selected" : "scene"}
                data-testid={`scene-${item.id}`}
                aria-pressed={item.id === selectedId}
                onClick={() => onSelect(item.id)}
              >
                <span className="scene-head">
                  <strong>{item.title}</strong>
                  <span className="badge badge-sim">SIMULATED</span>
                </span>
                <span className="scene-meta">
                  {item.theme} · {item.difficulty} · 约 {item.estimatedMinutes} 分钟 · {item.turns} 回合
                </span>
                <span className="scene-summary">{item.summary}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="muted" data-testid="selected-scene">
        {selectedLabel(scenes.items, selectedId)}
      </p>
    </section>
  );
}

function selectedLabel(items: ContentSummary[], selectedId: string | null): string {
  const selected = items.find((item) => item.id === selectedId);
  return selected ? `当前选择：${selected.title}（${selected.theme} · ${selected.difficulty}）` : "尚未选择场景";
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
  // 校验失败时整间房转只读：展示的是上一份可信投影，任何动作都不放行
  const can = (action: string) =>
    state.hashOk && view.actions.includes(action as RoleView["actions"][number]);
  const myReady = view.role === "a" ? (state.seats?.a ?? false) : (state.seats?.b ?? false);
  const [acked, setAcked] = useState(false);
  const placedCount = view.publicSegments.filter((segment) => segment.choice !== null).length;

  // 复述/提问的反馈是瞬时事件：AI 可能马上接话，不能只看「最后一条发言」
  const [recentSignal, setRecentSignal] = useState<"ack" | "question" | null>(null);
  const seenSpoken = useRef(0);

  useEffect(() => {
    if (state.spoken.length <= seenSpoken.current) {
      seenSpoken.current = state.spoken.length;
      return;
    }
    const fresh = state.spoken.slice(seenSpoken.current);
    seenSpoken.current = state.spoken.length;
    const hit = fresh.map((entry) => spokenSignal(view, entry)).find((kind) => kind === "ack" || kind === "question");
    if (hit === "ack" || hit === "question") setRecentSignal(hit);
  }, [state.spoken, view]);

  useEffect(() => {
    if (recentSignal === null) return;
    const timer = window.setTimeout(() => setRecentSignal(null), 1300);
    return () => window.clearTimeout(timer);
  }, [recentSignal]);

  // 瞬时信号优先；超时后回落到「最后一条发言」，减少动效时仍保留静态形状
  const sceneSignal = recentSignal ?? lastSpokenSignal(view, state.spoken);
  // 最近一次是提问卡时，轻推一下「需要说明依据」的线索；只是视觉提示
  const hiddenNeedHit = sceneSignal === "question";

  return (
    <>
      {!state.hashOk && (
        <section className="card errors" role="alert" data-testid="hash-warning">
          <h2>投影校验失败，已转为只读</h2>
          <p>
            收到的投影与 viewHash 不一致：界面保留的是<strong>上一份</strong>通过校验的内容，不会渲染被改动过的数据。
            在此期间所有操作关闭；若怀疑是连接问题，可点顶栏「重新连接」。
          </p>
        </section>
      )}
      <section className="card">
        <div className="room-head">
          <h2>
            房间 <span data-testid="room-code">{state.code ?? "—"}</span>
          </h2>
          {/* 阶段是异步变化的，用 status 让读屏软件播报，而不是靠视觉轮询 */}
          <span className="badge phase-badge" data-testid="phase" role="status" aria-live="polite">
            {phaseLabel(view.phase)}
          </span>
        </div>
        <dl className="meta">
          <div>
            <dt>场景</dt>
            <dd data-testid="room-scene">
              {view.scene.title}
              <span className="muted"> · {view.scene.id} · SIMULATED</span>
            </dd>
          </div>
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
            <dd data-testid="peer-status">
              {view.peerStatus.online ? "在线" : "离线"} · {view.peerStatus.ready ? "已就绪" : "未就绪"}
              {view.peerStatus.ai && <span className="tag ai-tag">AI 模拟，非真人</span>}
            </dd>
          </div>
          <div>
            <dt>投影校验</dt>
            <dd className={state.hashOk ? "ok" : "warn"}>
              {state.hashOk ? "viewHash 一致" : "viewHash 不一致，已转只读"}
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
            <li
              key={clue.id}
              className={clue.requiresEvidence && hiddenNeedHit ? "clue-need-hit" : undefined}
            >
              <p>{clue.text}</p>
              {clue.requiresEvidence && <span className="tag tag-evidence">需要说明依据</span>}
              {clue.requiresEvidence && hiddenNeedHit && (
                <span className="clue-halo" key={`halo-${state.spoken.length}`} aria-hidden="true" />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card bridge-card">
        <div className="section-head">
          <h2>桥梁进度（公开信息）</h2>
          <span className="muted">
            {placedCount}/{view.publicSegments.length} 段已铺设
          </span>
        </div>
        <BridgeScene view={view} settlement={state.settled} spoken={state.spoken} signal={sceneSignal} />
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
            <p className="muted">用卡片说话，一次一张；卡片文案由场景给出，双方一致。</p>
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

          <SpeakPanel view={view} room={room} can={can} />
          <AssignPanel view={view} room={room} can={can} />
          <SubmitPanel view={view} room={room} can={can} />
        </>
      )}

      {state.spoken.length > 0 && (
        <section className="card">
          <h2>对话记录</h2>
          {view.peerStatus.ai && (
            <p className="muted" data-testid="ai-transcript-badge">
              本局对手是<strong>{view.labels.aiSimulated}</strong>，它的发言由本地规则引擎生成。
            </p>
          )}
          <ol className="transcript" aria-live="polite" aria-relevant="additions">
            {state.spoken.map((entry, index) => {
              const kind = entry.cardId
                ? view.statementCards.find((card) => card.id === entry.cardId)?.kind
                : undefined;
              return (
                <li
                  key={`${entry.turn}-${index}`}
                  data-testid={`spoken-${index}`}
                  className={kind ? `spoken-${kind}` : undefined}
                >
                  <span className={entry.from === "self" ? "who self" : "who peer"}>
                    {entry.from === "self" ? "你" : view.peerStatus.ai ? "对方 · AI" : "对方"}
                  </span>
                  <span>{cardTextOf(view, entry.cardId) ?? entry.text ?? "（空发言）"}</span>
                  {kind === "ack" && <span className="echo-mark" aria-hidden="true" />}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {view.phase === "settled" && (
        <section className="card">
          <h2>复盘</h2>
          <p className="muted">复盘只描述刚才的沟通方式，不评价人，也不是任何评估结论。</p>
          {view.peerStatus.ai && (
            <p className="muted" data-testid="ai-settle-badge">
              本局对手为<strong>{view.labels.aiSimulated}</strong>：复盘只关于沟通方式，不评价你这个人。
            </p>
          )}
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

function SpeakPanel({
  view,
  room,
  can,
}: {
  view: RoleView;
  room: UseRoom;
  can: (action: string) => boolean;
}) {
  const [text, setText] = useState("");
  const length = Array.from(text).length;

  if (!view.freeTextEnabled) {
    return (
      <section className="card">
        <h2>自由文本</h2>
        <p className="muted" data-testid="free-text-off">
          本房间未开启自由文本，请用上面的语句卡发言。想要更自由的表达，下一局建房时打开开关。
        </p>
      </section>
    );
  }

  return (
    <section className="card">
      <h2>自由文本（≤ {MAX_FREE_TEXT_CODE_POINTS} 字）</h2>
      <p className="muted">每一句都会在生成消息前过一遍入站检查；没通过的内容不会进入房间记录，也不消耗回合。</p>
      <div className="text-row">
        <input
          data-testid="speak-text"
          aria-label="自由文本发言"
          value={text}
          maxLength={MAX_FREE_TEXT_CODE_POINTS}
          onChange={(event) => setText(event.target.value)}
        />
        <span className="muted" data-testid="text-count">
          {length}/{MAX_FREE_TEXT_CODE_POINTS}
        </span>
        <button
          type="button"
          data-testid="speak-text-submit"
          disabled={!can("comm.speak") || length === 0}
          onClick={() => {
            room.speakText(text);
            setText("");
          }}
        >
          发送
        </button>
      </div>
    </section>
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
