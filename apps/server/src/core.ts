/**
 * 服务端核心：与传输无关。
 *
 * 职责：房间注册、会话凭证、把协议动作映射成引擎动作、追加事件日志、
 * **按角色**投影并广播。所有出站消息都经 `@rb/protocol` 的类型约束，
 * 且只用投影里的字段 —— 对方的线索不会出现在任何一条下行的 JSON 里。
 */

import {
  ERROR_MESSAGES,
  PROTOCOL_VERSION,
  canonicalJson,
  parseClientMessage,
  type ConflictReason,
  type ContentSummary,
  type ErrorCode,
  type RoleView,
  type ServerEvent,
} from "@rb/protocol";
import {
  appendStoredEvent,
  createInitialState,
  joinSeat,
  projectRoleView,
  reduce,
  seatAi,
  type EngineAction,
  type EngineContent,
  type EngineEvent,
  type GameState,
  type Role,
  type StoredEvent,
} from "@rb/engine";
import { createCompanion, type AiCompanion } from "@rb/ai";
import { loadContent } from "@rb/content";
import { listContentSummaries } from "./catalog.js";
import { moderateText } from "./moderation.js";
import { roomCode, ulid } from "./ids.js";
import { DEFAULT_ACTION_RULE, DEFAULT_ENTRY_RULE, DEFAULT_SPEAK_RULE, RateLimiter, type RateLimitRule } from "./rate.js";
import { credentialsMatch, createCredential, hashCredential, newRoomId } from "./session.js";
import { MemoryStore, type EventStore } from "./store.js";

export interface Connection {
  id: string;
  send(event: ServerEvent): void;
  /**
   * 服务端主动断开这条连接（座位被同角色的新连接接管时使用）。
   * 内存实现可以不给；给了就必须真的把底层 socket 关掉。
   */
  close?(): void;
}

interface Room {
  code: string;
  roomId: string;
  content: EngineContent;
  state: GameState;
  log: StoredEvent[];
  seq: number;
  connections: Partial<Record<Role, Connection>>;
  credentialHashes: Partial<Record<Role, string>>;
  /** 幂等重放缓存：键是「角色:actionId」，值是载荷指纹、写入时间与当时的出站事件。 */
  replies: Map<string, { fingerprint: string; at: number; events: ServerEvent[] }>;
  /** 由 AI 陪练占据的座位；`null` 表示两座都是真人。 */
  aiRole: Role | null;
  /** 最后一次有消息往来的时间，用于 TTL 回收。 */
  lastActivityAt: number;
}

/** 空闲房间的默认存活时间：30 分钟。 */
export const DEFAULT_ROOM_TTL_MS = 30 * 60_000;

/** 幂等重放缓存的存活时间：远长于一次正常重发，又不至于撑满一场长局。 */
export const DEFAULT_REPLY_TTL_MS = 10 * 60_000;

/** 单个房间最多记住多少条重放回复；超出即淘汰最早的一条。 */
export const MAX_REPLIES_PER_ROOM = 256;

export interface GameServerOptions {
  store?: EventStore;
  now?: () => number;
  contentProvider?: (id: string) => EngineContent;
  /** 场景目录（只含公开元数据）；默认读 `packages/content/content/`。 */
  contentCatalog?: () => readonly ContentSummary[];
  /** 房间空闲多久后回收；`0` 表示不回收（仅测试用）。 */
  roomTtlMs?: number;
  actionRule?: RateLimitRule;
  speakRule?: RateLimitRule;
  /** 建房 / 加入 / 重连的按连接限流规则。 */
  entryRule?: RateLimitRule;
  /** 幂等回复缓存存活时间与单房间条数上限（仅测试用小值）。 */
  replyTtlMs?: number;
  maxRepliesPerRoom?: number;
  /** AI 陪练；默认规则引擎（零费用）。`hosted` 未接入时 AI 房间会被拒。 */
  aiCompanion?: AiCompanion;
}

function defaultContentProvider(id: string): EngineContent {
  const loaded = loadContent(id);
  if (!loaded.ok) throw new Error(loaded.errors.join("; "));
  return loaded.value.content as unknown as EngineContent;
}

/** 载荷指纹：规范化 JSON，字段顺序不同不算换载荷。 */
function digest(payload: Record<string, unknown>): string {
  return canonicalJson(payload);
}

export class GameServer {
  private readonly rooms = new Map<string, Room>();
  private readonly byCode = new Map<string, Room>();
  private readonly bindings = new Map<string, { roomId: string; role: Role }>();
  private readonly credentialIndex = new Map<string, { roomId: string; role: Role }>();
  private readonly store: EventStore;
  private readonly now: () => number;
  private readonly contentProvider: (id: string) => EngineContent;
  private readonly contentCatalog: () => readonly ContentSummary[];
  private readonly roomTtlMs: number;
  private readonly replyTtlMs: number;
  private readonly maxRepliesPerRoom: number;
  private readonly actionLimiter: RateLimiter;
  private readonly speakLimiter: RateLimiter;
  private readonly entryLimiter: RateLimiter;
  private readonly aiCompanion: AiCompanion;
  /** 场景目录只读且不随房间变化：启动后算一次，`GET /content` 不再重复读盘。 */
  private catalogCache: readonly ContentSummary[] | null = null;

  constructor(options: GameServerOptions = {}) {
    this.store = options.store ?? new MemoryStore();
    this.now = options.now ?? (() => Date.now());
    this.contentProvider = options.contentProvider ?? defaultContentProvider;
    this.contentCatalog = options.contentCatalog ?? (() => listContentSummaries());
    this.roomTtlMs = options.roomTtlMs ?? DEFAULT_ROOM_TTL_MS;
    this.replyTtlMs = options.replyTtlMs ?? DEFAULT_REPLY_TTL_MS;
    this.maxRepliesPerRoom = options.maxRepliesPerRoom ?? MAX_REPLIES_PER_ROOM;
    this.actionLimiter = new RateLimiter(options.actionRule ?? DEFAULT_ACTION_RULE);
    this.speakLimiter = new RateLimiter(options.speakRule ?? DEFAULT_SPEAK_RULE);
    this.entryLimiter = new RateLimiter(options.entryRule ?? DEFAULT_ENTRY_RULE);
    this.aiCompanion = options.aiCompanion ?? createCompanion("rule");
  }

  /** 房间数，仅用于健康检查与测试。 */
  get roomCount(): number {
    return this.rooms.size;
  }

  /** 场景目录（公开元数据），供 `GET /content` 使用；首次调用后缓存。 */
  listContent(): readonly ContentSummary[] {
    if (!this.catalogCache) this.catalogCache = this.contentCatalog();
    return this.catalogCache;
  }

  handle(connection: Connection, raw: unknown): void {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.sendError(connection, parsed.code, parsed.message);
      return;
    }

    const message = parsed.value;
    // 建房 / 加入 / 重连没有房间可归属，按连接限流；否则脚本可以无限建房占内存
    if (message.type === "room.create" || message.type === "room.join" || message.type === "session.resume") {
      if (!this.entryLimiter.take(connection.id, this.now())) {
        const actionId = "actionId" in message.payload ? message.payload.actionId : undefined;
        this.sendError(connection, "E_RATE_LIMITED", "操作过于频繁，请稍后再试", actionId);
        return;
      }
    }

    switch (message.type) {
      case "room.create":
        this.createRoom(connection, message.payload);
        return;
      case "room.join":
        this.joinRoom(connection, message.payload.code, message.payload.actionId);
        return;
      case "session.resume":
        this.resume(connection, message.payload.credential, message.payload.lastSeq);
        return;
      default:
        this.applyRoomAction(connection, message.type, message.payload, message.roomId);
    }
  }

  disconnect(connection: Connection): void {
    const binding = this.bindings.get(connection.id);
    if (!binding) return;
    const room = this.rooms.get(binding.roomId);
    this.bindings.delete(connection.id);
    if (!room) return;

    if (room.connections[binding.role]?.id === connection.id) {
      delete room.connections[binding.role];
    }
    room.lastActivityAt = this.now();
    this.broadcastSeats(room);
    this.pushViews(room);
  }

  /**
   * 回收空闲房间：从内存索引里摘掉，并把仍在的连接告警后解除绑定。
   * 事件日志是只追加的，不删库；重连会因为房间不存在而拿到 `E_NOT_FOUND`。
   *
   * @returns 本次回收的房间数
   */
  sweep(): number {
    const now = this.now();
    let reclaimed = 0;

    if (this.roomTtlMs > 0) {
      for (const room of [...this.rooms.values()]) {
        if (now - room.lastActivityAt < this.roomTtlMs) continue;
        reclaimed += 1;

        for (const role of ["a", "b"] as const) {
          const target = room.connections[role];
          if (!target) continue;
          this.sendError(target, "E_TIMEOUT", "房间长时间无活动，已回收", undefined);
          this.bindings.delete(target.id);
          delete room.connections[role];
        }
        for (const [connectionId, binding] of this.bindings) {
          if (binding.roomId === room.roomId) this.bindings.delete(connectionId);
        }
        for (const [hash, entry] of this.credentialIndex) {
          if (entry.roomId === room.roomId) this.credentialIndex.delete(hash);
        }

        this.rooms.delete(room.roomId);
        this.byCode.delete(room.code);
      }
    }

    // 回收房间之外，还要清掉两类只增不减的内存：限流窗口外的空键、过期的幂等回复
    this.actionLimiter.prune(now);
    this.speakLimiter.prune(now);
    this.entryLimiter.prune(now);
    if (this.replyTtlMs > 0) {
      for (const room of this.rooms.values()) {
        for (const [key, reply] of room.replies) {
          if (now - reply.at >= this.replyTtlMs) room.replies.delete(key);
        }
      }
    }

    return reclaimed;
  }

  close(): void {
    this.store.close();
    this.rooms.clear();
    this.byCode.clear();
    this.bindings.clear();
    this.credentialIndex.clear();
    this.actionLimiter.clear();
    this.speakLimiter.clear();
    this.entryLimiter.clear();
    this.catalogCache = null;
  }

  /* ------------------------------------------------------------------ */

  private createRoom(
    connection: Connection,
    payload: { contentId: string; actionId: string; freeText?: boolean; withAi?: boolean },
  ): void {
    const { contentId, actionId } = payload;
    const withAi = payload.withAi === true;
    // 陪练只有规则引擎可用；hosted 只是开关，未接入时诚实拒绝 AI 房间而不是静默降级
    if (withAi && this.aiCompanion.engine !== "rule") {
      this.sendError(connection, "E_AI_UNAVAILABLE", ERROR_MESSAGES.E_AI_UNAVAILABLE, actionId);
      return;
    }

    let content: EngineContent;
    try {
      content = this.contentProvider(contentId);
    } catch {
      this.sendError(connection, "E_CONTENT_UNAVAILABLE", `内容不可用：${contentId}`, actionId);
      return;
    }

    const roomId = newRoomId();
    const code = this.uniqueCode();
    // 自由文本是**房间级**开关（D5=C）：建房时定下，双方同规则；
    // 默认关闭，只用语句卡，避免默认就把开放文本带给每一局。
    const freeText = payload.freeText === true;
    let state = createInitialState(roomId, content, { freeText });
    state = joinSeat(state, "a", this.now());
    // 与 AI 陪练开局：b 座立刻入座并置为已就绪，玩家只需要自己点准备
    if (withAi) state = seatAi(state, "b", this.now());
    const credential = createCredential();

    const room: Room = {
      code,
      roomId,
      content,
      state,
      log: [],
      seq: 0,
      connections: {},
      credentialHashes: { a: hashCredential(credential) },
      replies: new Map(),
      aiRole: withAi ? "b" : null,
      lastActivityAt: this.now(),
    };

    this.rooms.set(roomId, room);
    this.byCode.set(code, room);
    this.credentialIndex.set(hashCredential(credential), { roomId, role: "a" });
    this.bind(connection, room, "a");

    this.appendServerEvent(room, "room.created", { code, roomId });
    connection.send(this.event(room, "room.created", { code, roomId, credential }, room.seq));
    this.pushView(connection, room, "a", "view.sync");
  }

  private joinRoom(connection: Connection, code: string, actionId: string): void {
    const room = this.byCode.get(code);
    if (!room) {
      this.sendError(connection, "E_NOT_FOUND", "房间不存在或已关闭", actionId);
      return;
    }

    const taken: Role[] = [];
    if (room.credentialHashes.a) taken.push("a");
    if (room.credentialHashes.b) taken.push("b");
    // AI 座位不发票证，但同样算“已占”：真人不能顶替陪练
    if (room.aiRole) taken.push(room.aiRole);
    const free: Role | undefined = (["a", "b"] as const).find((role) => !taken.includes(role));
    if (!free) {
      this.sendError(connection, "E_ROOM_FULL", "房间已满", actionId);
      return;
    }

    const credential = createCredential();
    room.credentialHashes[free] = hashCredential(credential);
    room.state = joinSeat(room.state, free, this.now());
    room.lastActivityAt = this.now();
    this.credentialIndex.set(hashCredential(credential), { roomId: room.roomId, role: free });
    this.bind(connection, room, free);

    this.appendServerEvent(room, "room.joined", { role: free, seatCount: taken.length + 1 });
    connection.send(
      this.event(room, "room.joined", { role: free, seatCount: taken.length + 1, credential }, room.seq),
    );
    this.broadcastSeats(room);
    this.pushViews(room);
  }

  /**
   * 重连：凭证 → 座位 → 全量投影（架构 §3.3 / §6.4）。
   *
   * - `lastSeq` 是客户端「已经见到的最大 seq」。落后时不需要补历史——`view.sync` 是整份投影，
   *   直接覆盖本地即可（协议 §6：不合并、不提供按 seq 拉历史）；
   *   但**领先**服务端时说明这份本地投影不可能由本房间产出（另一个实例、或被改过），
   *   直接拒掉，避免拿着不明状态继续操作。
   * - 一人一座：同角色的旧连接若还挂着（复制标签页、旧 socket 没断干净），
   *   必须先请它让位并解除绑定，否则两条连接会共享同一座位的写权限。
   */
  private resume(connection: Connection, credential: string, lastSeq: number): void {
    const entry = [...this.credentialIndex.entries()].find(([hash]) => credentialsMatch(credential, hash));
    if (!entry) {
      this.sendError(connection, "E_UNAUTHENTICATED", "会话凭证无效", undefined);
      return;
    }
    const target = entry[1];
    const room = this.rooms.get(target.roomId);
    if (!room) {
      this.sendError(connection, "E_NOT_FOUND", "房间已关闭", undefined);
      return;
    }
    if (lastSeq > room.seq) {
      this.sendError(connection, "E_CONFLICT", "本地序号领先服务端，请重新加入房间", undefined, "RESUME_AHEAD");
      return;
    }

    const previous = room.connections[target.role];
    if (previous && previous.id !== connection.id) {
      this.sendError(previous, "E_CONFLICT", "座位已在别处恢复，本连接退出", undefined, "SESSION_EVICTED");
      this.bindings.delete(previous.id);
      delete room.connections[target.role];
      previous.close?.();
    }

    this.bind(connection, room, target.role);
    room.lastActivityAt = this.now();
    this.broadcastSeats(room);
    this.pushView(connection, room, target.role, "view.sync");
    this.pushViews(room, target.role);
  }

  private applyRoomAction(
    connection: Connection,
    type: "room.ready" | "room.start" | "room.leave" | "comm.speak" | "bridge.assign" | "bridge.submit" | "debrief.ack",
    payload: Record<string, unknown>,
    roomIdHint: string | undefined,
  ): void {
    const binding = this.bindings.get(connection.id);
    if (!binding) {
      this.sendError(connection, "E_UNAUTHENTICATED", "尚未加入房间", undefined);
      return;
    }
    const room = this.rooms.get(binding.roomId);
    if (!room) {
      this.sendError(connection, "E_NOT_FOUND", "房间已关闭", undefined);
      return;
    }
    if (roomIdHint && roomIdHint !== room.roomId) {
      this.sendError(connection, "E_FORBIDDEN", "房间与凭证不一致", undefined);
      return;
    }

    room.lastActivityAt = this.now();

    // 幂等重放先于限流：重发同一个 actionId 不该因为“发得太快”被拒
    const actionId = typeof payload.actionId === "string" ? payload.actionId : undefined;
    const replyKey = actionId ? `${binding.role}:${actionId}` : undefined;
    if (replyKey) {
      const cached = room.replies.get(replyKey);
      if (cached) {
        // 同一个 actionId 换了载荷：这不是重放，是复用标识，直接回冲突而不是吐出旧结果
        if (cached.fingerprint !== digest(payload)) {
          this.sendError(connection, "E_CONFLICT", ERROR_MESSAGES.E_CONFLICT, actionId, "ACTION_ID_REUSED");
          return;
        }
        for (const event of cached.events) connection.send(event);
        this.pushView(connection, room, binding.role, "view.sync");
        return;
      }
    }

    const limitKey = `${room.roomId}:${binding.role}`;
    if (!this.actionLimiter.take(limitKey, this.now())) {
      this.sendError(connection, "E_RATE_LIMITED", "动作过于频繁，请稍后再试", undefined);
      return;
    }
    if (type === "comm.speak" && !this.speakLimiter.take(limitKey, this.now())) {
      this.sendError(connection, "E_RATE_LIMITED", "发言过于频繁，请稍后再试", undefined);
      return;
    }

    // 入站审核在事件生成**之前**：命中即返回中性错误，不产生事件、不消耗回合、不写日志。
    // 判据是「这条动作里有没有文本」，不是 `mode`——按 mode 判断会漏掉卡模式夹带的文本。
    // 两个座位走同一条路径，所以审核是双向对称的。
    if (type === "comm.speak" && typeof payload.text === "string") {
      if (!moderateText(payload.text).ok) {
        this.sendError(connection, "E_TEXT_REJECTED", ERROR_MESSAGES.E_TEXT_REJECTED, actionId);
        return;
      }
    }

    const action = this.toEngineAction(type, binding.role, payload);
    if (!action) {
      this.sendError(connection, "E_SCHEMA", `动作缺少必要字段：${type}`, actionId);
      return;
    }

    const result = reduce(room.state, action, { now: this.now(), content: room.content });
    if (!result.ok) {
      this.sendError(connection, result.code, result.message, actionId);
      return;
    }

    const outgoing = this.commit(room, action, result.state, result.events, binding.role);
    if (replyKey) {
      room.replies.set(replyKey, { fingerprint: digest(payload), at: this.now(), events: outgoing });
      // 长局里 actionId 是无限的：超过上限就淘汰最早一条，避免单房间无限增长
      while (room.replies.size > this.maxRepliesPerRoom) {
        const oldest = room.replies.keys().next().value;
        if (oldest === undefined) break;
        room.replies.delete(oldest);
      }
    }

    if (type === "room.leave") {
      delete room.connections[binding.role];
      this.bindings.delete(connection.id);
    }

    this.pushViews(room);

    // 玩家动完一手，轮到陪练：每次只出一次手，避免与玩家抢节奏
    this.runCompanion(room);
  }

  /**
   * 落盘 + 广播。返回**发起人视角**的事件列表（用于幂等重放缓存）。
   *
   * 同一事件对两个座位 payload 不同（`from` 被改写），所以只缓存一份；
   * 缓存两份会导致重放时把同一条事件重复投递给同一个人。
   */
  private commit(
    room: Room,
    action: EngineAction,
    nextState: GameState,
    events: EngineEvent[],
    actor: Role,
  ): ServerEvent[] {
    const stored = this.persist(room, events, action);
    room.state = nextState;

    const outgoing: ServerEvent[] = [];
    for (let index = 0; index < events.length; index += 1) {
      const engineEvent = events[index];
      const storedEvent = stored[index];
      if (!engineEvent || !storedEvent) continue;
      for (const role of ["a", "b"] as const) {
        const target = room.connections[role];
        if (!target) continue;
        const adapted = this.adapt(room, engineEvent, role, actor);
        const event = this.event(room, engineEvent.type, adapted, storedEvent.seq);
        target.send(event);
        if (role === actor) outgoing.push(event);
      }
    }
    return outgoing;
  }

  /**
   * AI 陪练出招：**只吃投影**，与真人玩家完全同权。
   *
   * 触发点固定在「玩家完成一次动作之后」，每轮最多一次；
   * 走与玩家相同的限流器与入站审核，产出的事件照常落盘、照常广播。
   */
  private runCompanion(room: Room): void {
    const aiRole = room.aiRole;
    if (!aiRole || room.state.phase !== "playing") return;

    const view: RoleView = projectRoleView(room.state, aiRole, room.content, {
      seq: Math.max(1, room.seq),
      presence: { a: this.isOnline(room, "a"), b: this.isOnline(room, "b") },
    });

    let reply: ReturnType<AiCompanion["choose"]>;
    try {
      reply = this.aiCompanion.choose(view);
    } catch {
      // 陪练不可用不该影响真人这一局：静默跳过，房间照常继续
      return;
    }
    if (!reply) return;

    const move = reply.move;
    if (move.mode === "text") {
      if (!room.state.freeTextEnabled) return;
      if (!moderateText(move.text).ok) return;
    }

    // 与真人共用同一个限流器：陪练也没有刷屏额度
    if (!this.speakLimiter.take(`${room.roomId}:${aiRole}`, this.now())) return;

    const action: EngineAction =
      move.mode === "card"
        ? { type: "comm.speak", actor: aiRole, mode: "card", cardId: move.cardId }
        : { type: "comm.speak", actor: aiRole, mode: "text", text: move.text };

    const result = reduce(room.state, action, { now: this.now(), content: room.content });
    if (!result.ok) return;

    this.commit(room, action, result.state, result.events, aiRole);
    this.pushViews(room);
  }

  private toEngineAction(
    type: "room.ready" | "room.start" | "room.leave" | "comm.speak" | "bridge.assign" | "bridge.submit" | "debrief.ack",
    actor: Role,
    payload: Record<string, unknown>,
  ): EngineAction | null {
    switch (type) {
      case "room.ready":
        return typeof payload.ready === "boolean" ? { type: "room.ready", actor, ready: payload.ready } : null;
      case "room.start":
        return { type: "room.start", actor };
      case "room.leave":
        return { type: "room.leave", actor };
      case "debrief.ack":
        return { type: "debrief.ack", actor };
      case "comm.speak": {
        const mode = payload.mode === "card" ? "card" : payload.mode === "text" ? "text" : null;
        if (!mode) return null;
        // 服务端再挡一次模式互斥：schema 已经拒了，这里保证内部调用（陪练）也走同一条约束
        return {
          type: "comm.speak",
          actor,
          mode,
          ...(mode === "card" && typeof payload.cardId === "string" ? { cardId: payload.cardId } : {}),
          ...(mode === "text" && typeof payload.text === "string" ? { text: payload.text } : {}),
        };
      }
      case "bridge.assign":
        return typeof payload.segment === "number" && typeof payload.choice === "string"
          ? { type: "bridge.assign", actor, segment: payload.segment, choice: payload.choice }
          : null;
      case "bridge.submit":
        return Array.isArray(payload.segments)
          ? { type: "bridge.submit", actor, segments: payload.segments as Array<{ index: number; choice: string }> }
          : null;
      default:
        return null;
    }
  }

  /* ------------------------------------------------------------------ */

  private bind(connection: Connection, room: Room, role: Role): void {
    const previous = this.bindings.get(connection.id);
    if (previous) {
      const oldRoom = this.rooms.get(previous.roomId);
      if (oldRoom && oldRoom.connections[previous.role]?.id === connection.id) {
        delete oldRoom.connections[previous.role];
        this.broadcastSeats(oldRoom);
        this.pushViews(oldRoom);
      }
    }
    this.bindings.set(connection.id, { roomId: room.roomId, role });
    room.connections[role] = connection;
  }

  private uniqueCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = roomCode();
      if (!this.byCode.has(candidate)) return candidate;
    }
    throw new Error("无法生成唯一房间码");
  }

  private persist(room: Room, events: EngineEvent[], action: EngineAction | null): StoredEvent[] {
    const stored: StoredEvent[] = [];
    for (const event of events) {
      const record = appendStoredEvent(room.log, event, action, this.now());
      room.log = [...room.log, record];
      room.seq = record.seq;
      stored.push(record);
    }
    if (stored.length > 0) this.store.append(room.roomId, stored);
    return stored;
  }

  private appendServerEvent(room: Room, type: ServerEvent["type"], payload: Record<string, unknown>): StoredEvent {
    const record = appendStoredEvent(room.log, { type, payload }, null, this.now());
    room.log = [...room.log, record];
    room.seq = record.seq;
    this.store.append(room.roomId, [record]);
    return record;
  }

  private adapt(room: Room, event: EngineEvent, receiver: Role, actor: Role): Record<string, unknown> {
    if (event.type === "comm.spoken") {
      return { ...event.payload, from: receiver === actor ? "self" : "peer" };
    }
    if (event.type === "room.seatChanged") {
      const seats = (event.payload.seats as Array<{ role: Role; ready: boolean }>) ?? [];
      return {
        seats: seats.map((seat) => ({ ...seat, online: this.isOnline(room, seat.role) })),
      };
    }
    return event.payload;
  }

  private broadcastSeats(room: Room): void {
    if (room.seq === 0) return;
    const record = this.appendServerEvent(room, "room.seatChanged", {
      seats: (["a", "b"] as const).map((role) => ({
        role,
        ready: room.state.seats[role]?.ready ?? false,
        online: this.isOnline(room, role),
      })),
    });
    for (const role of ["a", "b"] as const) {
      const target = room.connections[role];
      if (!target) continue;
      target.send(
        this.event(
          room,
          "room.seatChanged",
          {
            seats: (["a", "b"] as const).map((seatRole) => ({
              role: seatRole,
              ready: room.state.seats[seatRole]?.ready ?? false,
              online: this.isOnline(room, seatRole),
            })),
          },
          record.seq,
        ),
      );
    }
  }

  private pushViews(room: Room, exclude?: Role): void {
    for (const role of ["a", "b"] as const) {
      if (exclude === role) continue;
      const target = room.connections[role];
      if (!target) continue;
      this.pushView(target, room, role, "view.patch");
    }
  }

  private pushView(connection: Connection, room: Room, role: Role, type: "view.sync" | "view.patch"): void {
    const view: RoleView = projectRoleView(room.state, role, room.content, {
      seq: Math.max(1, room.seq),
      presence: { a: this.isOnline(room, "a"), b: this.isOnline(room, "b") },
    });
    connection.send(this.event(room, type, { view }, view.seq));
  }

  private event(room: Room, type: string, payload: Record<string, unknown>, seq: number): ServerEvent {
    return {
      v: PROTOCOL_VERSION,
      id: ulid(this.now()),
      ts: this.now(),
      roomId: room.roomId,
      seq,
      type,
      payload,
    } as ServerEvent;
  }

  private sendError(
    connection: Connection,
    code: ErrorCode,
    message: string,
    actionId?: string,
    reason?: ConflictReason,
  ): void {
    connection.send({
      v: PROTOCOL_VERSION,
      id: ulid(this.now()),
      ts: this.now(),
      type: "error",
      payload: {
        code,
        message: message.slice(0, 200),
        ...(actionId ? { actionId } : {}),
        ...(reason ? { reason } : {}),
      },
    } as ServerEvent);
  }

  /** AI 座位没有连接，但对玩家来说它一直在场：在线的判断要把陪练算进去。 */
  private isOnline(room: Room, role: Role): boolean {
    return room.aiRole === role || Boolean(room.connections[role]);
  }
}
