/**
 * AI 陪练占座（W4-3）：
 *
 * - `room.create.withAi` 让 b 座由规则陪练占据，入座即就绪，真人不占位；
 * - 陪练只吃 `RoleView`，每轮（玩家完成一次动作）最多出一手；
 * - 投影 `peerStatus.ai` 是界面常驻「AI 模拟，非真人」的依据；
 * - `hosted` 只是开关：未接入时 AI 房间被明确拒绝，而不是静默降级。
 */

import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type RoleView, type ServerEvent } from "@rb/protocol";
import { createCompanion, type AiCompanion } from "@rb/ai";
import { GameServer, type Connection } from "../src/core.js";
import { MemoryStore } from "../src/store.js";

const ULID = "01JBR1DGE" + "0".repeat(17);
const NOW = 1_766_000_000_000;

function envelope(type: string, payload: Record<string, unknown>) {
  return { v: PROTOCOL_VERSION, type, id: ULID, ts: NOW, payload };
}

interface Recorder extends Connection {
  events: ServerEvent[];
}

function recorder(id: string): Recorder {
  const events: ServerEvent[] = [];
  return { id, events, send: (event) => events.push(event) };
}

function lastView(events: ServerEvent[]): RoleView {
  const views = events.filter((event) => event.type === "view.sync" || event.type === "view.patch");
  const last = views[views.length - 1];
  if (!last) throw new Error("没有收到投影");
  return (last.payload as { view: RoleView }).view;
}

function errors(events: ServerEvent[]): string[] {
  return events.filter((event) => event.type === "error").map((event) => (event.payload as { code: string }).code);
}

function aiServer(companion?: AiCompanion) {
  const server = new GameServer({
    store: new MemoryStore(),
    now: () => NOW,
    roomTtlMs: 0,
    ...(companion ? { aiCompanion: companion } : {}),
  });
  const a = recorder("conn-a");
  server.handle(
    a,
    envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A", withAi: true }),
  );
  const created = a.events[0]?.payload as { code: string; roomId: string };
  return { server, a, roomId: created.roomId, code: created.code };
}

function started(server: GameServer, a: Recorder, roomId: string) {
  server.handle(a, { ...envelope("room.ready", { actionId: "act-ready-a", ready: true }), roomId });
  server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId });
}

describe("AI 占座", () => {
  it("b 座由陪练占据：入座即就绪，投影带 ai 标记", () => {
    const { a } = aiServer();
    const view = lastView(a.events);
    expect(view.role).toBe("a");
    expect(view.peerStatus).toEqual({ online: true, ready: true, ai: true });
    expect(view.labels.aiSimulated).toBe("AI 模拟，非真人");
  });

  it("真人不能顶替陪练座位", () => {
    const { server, code } = aiServer();
    const b = recorder("conn-b");
    server.handle(b, envelope("room.join", { actionId: "act-join-1", code, displayName: "玩家B" }));
    expect(errors(b.events)).toEqual(["E_ROOM_FULL"]);
  });

  it("开局后陪练自动出一手，之后每轮最多一次", () => {
    const { server, a, roomId } = aiServer();
    started(server, a, roomId);

    const spoken = () => a.events.filter((event) => event.type === "comm.spoken");
    expect(spoken()).toHaveLength(1);
    expect((spoken()[0]?.payload as { from: string }).from).toBe("peer");
    expect(lastView(a.events).phase).toBe("playing");

    // 玩家出一手 → 陪练再出一手
    server.handle(a, { ...envelope("comm.speak", { actionId: "act-speak-1", mode: "card", cardId: "card-ask-open" }), roomId });
    expect(spoken()).toHaveLength(3);
    expect((spoken()[2]?.payload as { from: string }).from).toBe("peer");

    // 没有新的玩家动作时，陪练不会自己继续刷
    expect(spoken()).toHaveLength(3);
    expect(errors(a.events)).toEqual([]);
  });

  it("陪练出错不会拖垮真人的这一局", () => {
    const broken: AiCompanion = {
      engine: "rule",
      choose() {
        throw new Error("陪练内部错误");
      },
    };
    const { server, a, roomId } = aiServer(broken);
    started(server, a, roomId);

    expect(a.events.filter((event) => event.type === "comm.spoken")).toHaveLength(0);
    expect(lastView(a.events).phase).toBe("playing");
    expect(errors(a.events)).toEqual([]);
  });
});

describe("hosted 只是开关", () => {
  it("AI 引擎未接入时，AI 房间被明确拒绝", () => {
    const server = new GameServer({ now: () => NOW, roomTtlMs: 0, aiCompanion: createCompanion("hosted") });
    const a = recorder("conn-a");
    server.handle(
      a,
      envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A", withAi: true }),
    );
    expect(errors(a.events)).toEqual(["E_AI_UNAVAILABLE"]);
    expect(server.roomCount).toBe(0);
  });

  it("同一个服务端上，真人房照常可用", () => {
    const server = new GameServer({ now: () => NOW, roomTtlMs: 0, aiCompanion: createCompanion("hosted") });
    const a = recorder("conn-a");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    expect(errors(a.events)).toEqual([]);
    expect(lastView(a.events).peerStatus.ai).toBe(false);
  });
});
