import { describe, expect, it } from "vitest";
import { computeViewHash, omitKey, PROTOCOL_VERSION, type RoleView } from "@rb/protocol";
import { applyServerEvent, initialState, markEvicted, verifyViewHash } from "../src/roomState.js";

const ULID = "01JBR1DGE" + "0".repeat(17);

function makeView(overrides: Partial<RoleView> = {}): RoleView {
  const base: Omit<RoleView, "viewHash"> = {
    role: "a",
    scene: { id: "bridge-01", title: "涨水的河" },
    phase: "playing",
    freeTextEnabled: false,
    turn: 1,
    turnsLeft: 9,
    myClues: [{ id: "clue-a-1", text: "第一段只有石料能承重", requiresEvidence: false }],
    publicSegments: Array.from({ length: 6 }, (_, index) => ({
      index: index + 1,
      choice: null,
      status: "pending" as const,
      choices: ["stone", "sand"],
    })),
    peerStatus: { online: true, ready: true, ai: false },
    actions: ["comm.speak", "bridge.assign"],
    statementCards: [{ id: "card-ask-open", kind: "question", text: "你那边看到什么？" }],
    labels: { aiSimulated: "AI 模拟，非真人", simulatedNotice: "本场景为模拟推演，不是心理咨询。" },
    seq: 3,
  };
  return { ...base, ...overrides, viewHash: computeViewHash({ ...base, ...overrides }) };
}

function envelope(type: string, payload: Record<string, unknown>, roomId?: string) {
  return { v: PROTOCOL_VERSION, type, id: ULID, ts: 1_766_000_000_000, ...(roomId ? { roomId } : {}), payload };
}

describe("客户端投影归约", () => {
  it("room.created 记录房间码、房间标识与凭证", () => {
    const next = applyServerEvent(
      initialState,
      envelope("room.created", { code: "ABC123", roomId: "rb_room_demo01", credential: `rb_sess_${"z".repeat(24)}` }),
    );
    expect(next.code).toBe("ABC123");
    expect(next.roomId).toBe("rb_room_demo01");
    expect(next.credential).toContain("rb_sess_");
  });

  it("从信封捕获 roomId：加入方没有 room.created 也能拿到", () => {
    const next = applyServerEvent(initialState, envelope("view.sync", { view: makeView() }, "rb_room_demo01"));
    expect(next.roomId).toBe("rb_room_demo01");
  });

  it("view.sync 落地投影并校验哈希", () => {
    const view = makeView();
    const next = applyServerEvent(initialState, envelope("view.sync", { view }));
    expect(next.view?.myClues).toHaveLength(1);
    expect(next.hashOk).toBe(true);
    expect(verifyViewHash(view)).toBe(true);
  });

  it("投影被改动时保留上一份可信投影并转只读（不静默渲染）", () => {
    const good = makeView();
    const trusted = applyServerEvent(initialState, envelope("view.sync", { view: good }));
    expect(trusted.hashOk).toBe(true);

    const tampered = { ...good, myClues: [{ id: "clue-x", text: "别人的线索", requiresEvidence: false }] };
    const next = applyServerEvent(trusted, envelope("view.patch", { view: tampered }));

    expect(next.hashOk).toBe(false);
    // 界面继续显示上一份通过校验的投影，被改过的内容不落地
    expect(next.view).toEqual(trusted.view);
    expect(JSON.stringify(next.view)).not.toContain("别人的线索");
    expect(verifyViewHash(tampered as RoleView)).toBe(false);
  });

  it("校验失败后，下一份合法投影可以恢复渲染", () => {
    const good = makeView();
    let state = applyServerEvent(initialState, envelope("view.sync", { view: good }));
    state = applyServerEvent(state, envelope("view.patch", { view: { ...good, turn: 99 } }));
    expect(state.hashOk).toBe(false);

    const repaired = makeView({ turn: 4 });
    state = applyServerEvent(state, envelope("view.sync", { view: repaired }));
    expect(state.hashOk).toBe(true);
    expect(state.view?.turn).toBe(4);
  });

  it("viewHash 与字段顺序无关", () => {
    const view = makeView();
    const reordered = Object.fromEntries(Object.entries(omitKey(view as unknown as Record<string, unknown>, "viewHash")).reverse());
    expect(computeViewHash(reordered)).toBe(view.viewHash);
  });

  it("error 消息进入错误列表，且最多保留 5 条", () => {
    let state = initialState;
    for (let i = 0; i < 7; i += 1) {
      state = applyServerEvent(state, envelope("error", { code: "E_PHASE", message: `错误 ${i}` }));
    }
    expect(state.errors).toHaveLength(5);
    expect(state.errors[4]).toBe("错误 6");
  });

  it("E_CONFLICT 按 reason 分别提示：被顶号 / 需重新加入 / 换 actionId", () => {
    const evicted = applyServerEvent(
      initialState,
      envelope("error", { code: "E_CONFLICT", message: "座位已在别处恢复，本连接退出", reason: "SESSION_EVICTED" }),
    );
    const ahead = applyServerEvent(
      initialState,
      envelope("error", { code: "E_CONFLICT", message: "本地序号领先服务端，请重新加入房间", reason: "RESUME_AHEAD" }),
    );
    const reused = applyServerEvent(
      initialState,
      envelope("error", { code: "E_CONFLICT", message: "同一操作标识不能用于不同内容", reason: "ACTION_ID_REUSED" }),
    );

    // 被顶号：这一页已经失效，提示要指向「另一个标签页」，而不是诱导重新加入
    expect(evicted.errors[0]).toContain("另一个标签页");
    expect(evicted.errors[0]).not.toContain("重新加入");
    // 序号领先：只能重新加入
    expect(ahead.errors[0]).toContain("重新加入");
    expect(ahead.errors[0]).not.toContain("另一个标签页");
    // 载荷冲突：换个 actionId 重发
    expect(reused.errors[0]).toContain("刷新");

    // 三句互不相同，避免又退回「一个错误码一句话」
    expect(new Set([evicted.errors[0], ahead.errors[0], reused.errors[0]]).size).toBe(3);
  });

  it("缺 reason 的 E_CONFLICT 回落服务端原文（兼容旧服务端）", () => {
    const next = applyServerEvent(initialState, envelope("error", { code: "E_CONFLICT", message: "旧服务端的说明" }));
    expect(next.errors[0]).toBe("旧服务端的说明");
  });

  it("被顶号后进入终态：evicted 置位，普通断线不受影响", () => {
    // 服务端先发 E_CONFLICT(reason=SESSION_EVICTED) 再以 4001 关闭，两种到达顺序都要进同一终态
    const byError = applyServerEvent(
      initialState,
      envelope("error", { code: "E_CONFLICT", message: "座位已在别处恢复，本连接退出", reason: "SESSION_EVICTED" }),
    );
    expect(byError.evicted).toBe(true);

    const byClose = markEvicted(initialState);
    expect(byClose.evicted).toBe(true);
    expect(byClose.status).toBe("closed");

    // 对照：普通断线（非 4001）不该被误判成被顶号，否则重连入口会被错误收起来
    expect(initialState.evicted).toBe(false);
  });

  it("不符合协议的消息不会污染状态", () => {
    const next = applyServerEvent(initialState, { type: "view.sync", payload: { view: { role: "a" } } });
    expect(next.view).toBeNull();
    expect(next.errors[0]).toContain("不符合协议");
  });

  it("comm.spoken 进入对话记录，并保留 from 与 cardId", () => {
    let state = applyServerEvent(
      initialState,
      envelope("comm.spoken", { from: "peer", mode: "card", cardId: "card-say-1", turn: 2 }),
    );
    state = applyServerEvent(state, envelope("comm.spoken", { from: "self", mode: "text", text: "我这边第一段是石料", turn: 3 }));
    expect(state.spoken).toHaveLength(2);
    expect(state.spoken[0]).toMatchObject({ from: "peer", cardId: "card-say-1" });
    expect(state.spoken[1]).toMatchObject({ from: "self", text: "我这边第一段是石料" });
  });

  it("room.seatChanged 记录双方就绪状态", () => {
    const next = applyServerEvent(
      initialState,
      envelope("room.seatChanged", {
        seats: [
          { role: "a", ready: true, online: true },
          { role: "b", ready: false, online: true },
        ],
      }),
    );
    expect(next.seats).toEqual({ a: true, b: false });
  });

  it("debrief.ready 保存复盘文案", () => {
    const next = applyServerEvent(
      initialState,
      envelope("debrief.ready", {
        debrief: {
          prompt: "回看这一局：哪一句约束最先被说清？",
          observations: [
            { dimension: "information-sharing", text: "前三个段落都由上游一侧先给出条件" },
            { dimension: "confirmation", text: "复述集中在第四段与第六段" },
          ],
        },
      }),
    );
    expect(next.debrief?.observations).toHaveLength(2);
  });

  it("bridge.settled 只保存服务端给的结果，不反推具体段落", () => {
    const built = applyServerEvent(
      initialState,
      envelope("bridge.settled", { outcome: "built", reasonCode: "ALL_SEGMENTS_MATCH" }),
    );
    expect(built.settled).toEqual({ outcome: "built", reasonCode: "ALL_SEGMENTS_MATCH" });
    // 该事件本身不携带段落明细，客户端也没有地方可以「补算」
    expect(built.view).toBeNull();

    const mismatch = applyServerEvent(
      initialState,
      envelope("bridge.settled", { outcome: "failed", reasonCode: "SEGMENT_MISMATCH" }),
    );
    expect(mismatch.settled).toEqual({ outcome: "failed", reasonCode: "SEGMENT_MISMATCH" });
  });

  it("记录已见最大 seq，供重连时 session.resume 上报", () => {
    let state = applyServerEvent(initialState, { ...envelope("view.sync", { view: makeView() }), seq: 7 });
    expect(state.lastSeq).toBe(7);
    // 乱序或重复的较小序号不回退
    state = applyServerEvent(state, { ...envelope("room.seatChanged", { seats: [] }), seq: 4 });
    expect(state.lastSeq).toBe(7);
    state = applyServerEvent(state, { ...envelope("view.patch", { view: makeView() }), seq: 9 });
    expect(state.lastSeq).toBe(9);
  });
});
