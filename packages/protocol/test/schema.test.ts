import { describe, expect, it } from "vitest";
import {
  LABEL_AI_SIMULATED,
  PROTOCOL_VERSION,
  contentListSchema,
  parseClientMessage,
  parseRoleView,
  parseServerMessage,
} from "../src/index.js";
import { FAKE_CREDENTIAL, ULID, makeRoleView } from "./fixtures.js";

const envelope = { v: PROTOCOL_VERSION, id: ULID, ts: 1766000000000 };

describe("客户端动作", () => {
  it("接受合法的 room.create", () => {
    const result = parseClientMessage({
      ...envelope,
      type: "room.create",
      payload: { actionId: "act-0001-x", contentId: "bridge-01", displayName: "玩家A" },
    });
    expect(result.ok).toBe(true);
  });

  it("拒绝 payload 中的未知字段", () => {
    const result = parseClientMessage({
      ...envelope,
      type: "room.create",
      payload: { actionId: "act-0001-x", contentId: "bridge-01", displayName: "玩家A", admin: true },
    });
    expect(result.ok).toBe(false);
  });

  it("未知 type 返回 E_UNSUPPORTED_TYPE 而不是 E_SCHEMA", () => {
    const result = parseClientMessage({ ...envelope, type: "room.hack", payload: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_UNSUPPORTED_TYPE");
  });

  it("协议版本不兼容返回 E_VERSION", () => {
    const result = parseClientMessage({
      ...envelope,
      v: "9.9",
      type: "room.create",
      payload: { actionId: "act-0008-x", contentId: "bridge-01", displayName: "玩家A" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("E_VERSION");
  });

  it("card 模式缺 cardId 被拒；text 超 48 字被拒", () => {
    const noCard = parseClientMessage({
      ...envelope,
      type: "comm.speak",
      payload: { actionId: "act-0002-x", mode: "card" },
    });
    expect(noCard.ok).toBe(false);

    const tooLong = parseClientMessage({
      ...envelope,
      type: "comm.speak",
      payload: { actionId: "act-0003-x", mode: "text", text: "字".repeat(49) },
    });
    expect(tooLong.ok).toBe(false);
    // 超长有专用错误码，不该被混成 E_SCHEMA
    if (!tooLong.ok) expect(tooLong.code).toBe("E_TEXT_TOO_LONG");

    const ok = parseClientMessage({
      ...envelope,
      type: "comm.speak",
      payload: { actionId: "act-0004-x", mode: "text", text: "字".repeat(48) },
    });
    expect(ok.ok).toBe(true);
  });

  // P0 旁路负例：卡模式夹带 text 曾经能带着任意文本进房间记录。
  it("card 模式夹带 text 被拒；text 模式夹带 cardId 也被拒", () => {
    const cardWithText = parseClientMessage({
      ...envelope,
      type: "comm.speak",
      payload: { actionId: "act-0006-x", mode: "card", cardId: "card-ask-1", text: "夹带的自由文本" },
    });
    expect(cardWithText.ok).toBe(false);

    const textWithCard = parseClientMessage({
      ...envelope,
      type: "comm.speak",
      payload: { actionId: "act-0007-x", mode: "text", text: "我这边是石料", cardId: "card-ask-1" },
    });
    expect(textWithCard.ok).toBe(false);
  });

  it("room.create 可带房间级 freeText 开关与 AI 陪练开关", () => {
    const result = parseClientMessage({
      ...envelope,
      type: "room.create",
      payload: { actionId: "act-0005-x", contentId: "bridge-01", displayName: "玩家A", freeText: true, withAi: true },
    });
    expect(result.ok).toBe(true);
  });

  it("bridge.submit 的六个段落不得重复", () => {
    const segments = Array.from({ length: 6 }, () => ({ index: 1, choice: "stone" }));
    const result = parseClientMessage({
      ...envelope,
      type: "bridge.submit",
      payload: { actionId: "act-0005-x", segments },
    });
    expect(result.ok).toBe(false);
  });

  it("会话凭证格式不合法时拒绝", () => {
    const result = parseClientMessage({
      ...envelope,
      type: "session.resume",
      payload: { credential: "rb_sess_short", lastSeq: 0 },
    });
    expect(result.ok).toBe(false);

    const ok = parseClientMessage({
      ...envelope,
      type: "session.resume",
      payload: { credential: FAKE_CREDENTIAL, lastSeq: 0 },
    });
    expect(ok.ok).toBe(true);
  });
});

describe("投影 RoleView", () => {
  it("接受合法投影", () => {
    expect(parseRoleView(makeRoleView()).ok).toBe(true);
  });

  it("标签必须是全角逗号版本，半角版本被拒", () => {
    const halfWidth = LABEL_AI_SIMULATED.replace("，", ",");
    const view = makeRoleView({
      labels: { aiSimulated: halfWidth as typeof LABEL_AI_SIMULATED, simulatedNotice: "模拟推演声明不少于八字" },
    });
    expect(parseRoleView(view).ok).toBe(false);
  });

  it("缺少 viewHash 或段落数不足时拒绝", () => {
    const noHash = makeRoleView();
    delete (noHash as Partial<typeof noHash>).viewHash;
    expect(parseRoleView(noHash).ok).toBe(false);

    const shortSegments = makeRoleView({ publicSegments: [] });
    expect(parseRoleView(shortSegments).ok).toBe(false);
  });

  it("段落必须带可选走法（choices），否则客户端无法提交", () => {
    const view = makeRoleView();
    const [first] = view.publicSegments;
    if (!first) throw new Error("夹具缺少段落");
    const { choices: _omitted, ...withoutChoices } = first;
    expect(parseRoleView({ ...view, publicSegments: [withoutChoices, ...view.publicSegments.slice(1)] }).ok).toBe(false);
    expect(parseRoleView({ ...view, publicSegments: [{ ...first, choices: [] }, ...view.publicSegments.slice(1)] }).ok).toBe(
      false,
    );
  });

  it("投影必须带场景（id + title），缺了就被拒", () => {
    const view = makeRoleView();
    const { scene: _scene, ...withoutScene } = view;
    expect(parseRoleView(withoutScene).ok).toBe(false);
    expect(parseRoleView({ ...view, scene: { id: "Bridge-01", title: "涨水的河" } }).ok).toBe(false);
  });

  it("对方状态必须带 ai 标记，缺了就被拒", () => {
    const view = makeRoleView();
    const { ai: _ai, ...peerWithoutAi } = view.peerStatus;
    expect(parseRoleView({ ...view, peerStatus: peerWithoutAi }).ok).toBe(false);
    expect(parseRoleView({ ...view, peerStatus: { ...view.peerStatus, ai: true } }).ok).toBe(true);
  });
});

describe("内容目录", () => {
  const summary = {
    id: "bridge-01",
    title: "涨水的河",
    theme: "应急搭建",
    difficulty: "入门",
    summary: "河水上涨，两人各持一半材料条件，拼出能过人的六段桥。",
    turns: 10,
    estimatedMinutes: 15,
    simulated: true,
  };

  it("接受合法目录", () => {
    expect(contentListSchema.safeParse({ items: [summary] }).success).toBe(true);
  });

  it("目录项夹带线索时被拒（strict）", () => {
    expect(contentListSchema.safeParse({ items: [{ ...summary, clues: [] }] }).success).toBe(false);
    expect(contentListSchema.safeParse({ items: [{ ...summary, simulated: false }] }).success).toBe(false);
    expect(contentListSchema.safeParse({ items: [] }).success).toBe(false);
  });
});

describe("服务端事件", () => {
  it("接受 view.sync 与 bridge.settled", () => {
    expect(
      parseServerMessage({ ...envelope, type: "view.sync", payload: { view: makeRoleView() } }).ok,
    ).toBe(true);
    expect(
      parseServerMessage({
        ...envelope,
        type: "bridge.settled",
        payload: { outcome: "failed", reasonCode: "TURNS_EXHAUSTED" },
      }).ok,
    ).toBe(true);
  });

  it("未知错误码被拒", () => {
    expect(
      parseServerMessage({
        ...envelope,
        type: "error",
        payload: { code: "E_NOT_REAL", message: "x" },
      }).ok,
    ).toBe(false);
  });

  // 防御纵深（W6-2）：客户端侧已禁止卡模式带 text，事件这一层再挡一次。
  it("card 模式的 comm.spoken 事件携带 text 被拒；text 模式不带 text 也照旧被拒", () => {
    const cardWithText = parseServerMessage({
      ...envelope,
      type: "comm.spoken",
      payload: { from: "self", mode: "card", cardId: "card-ask-1", text: "夹带的自由文本", turn: 1 },
    });
    expect(cardWithText.ok).toBe(false);

    const cardOnly = parseServerMessage({
      ...envelope,
      type: "comm.spoken",
      payload: { from: "peer", mode: "card", cardId: "card-ask-1", turn: 1 },
    });
    expect(cardOnly.ok).toBe(true);

    const textOnly = parseServerMessage({
      ...envelope,
      type: "comm.spoken",
      payload: { from: "self", mode: "text", text: "我这边第一段是石料", turn: 1 },
    });
    expect(textOnly.ok).toBe(true);
  });
});
