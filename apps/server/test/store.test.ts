/**
 * 存储契约：SQLite 与内存实现必须给出同样的计数。
 *
 * 这里用**真实临时文件**跑：`node:sqlite` 不可用时 `openSqliteStore` 会退回内存，
 * 文件不存在 —— 断言会直接红，而不是悄悄用内存“通过”。
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type ServerEvent } from "@rb/protocol";
import { appendStoredEvent, type StoredEvent } from "@rb/engine";
import { GameServer, type Connection } from "../src/core.js";
import { openSqliteStore } from "../src/store.js";

const T0 = 1_766_000_000_000;

const dirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "rb-store-"));
  dirs.push(dir);
  return join(dir, "events.sqlite");
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function chained(roomId: string, count: number): StoredEvent[] {
  let log: StoredEvent[] = [];
  for (let index = 1; index <= count; index += 1) {
    const record = appendStoredEvent(log, { type: "room.created", payload: { roomId } }, null, T0 + index);
    log = [...log, record];
  }
  return log;
}

describe("SqliteStore", () => {
  it("按房间计数，且关库重开后仍然读得到（真的落盘了）", async () => {
    const file = tempDbPath();
    const store = await openSqliteStore(file);

    store.append("rb_room_aaa111", chained("rb_room_aaa111", 3));
    store.append("rb_room_bbb222", chained("rb_room_bbb222", 2));

    expect(existsSync(file)).toBe(true);
    expect(store.count("rb_room_aaa111")).toBe(3);
    expect(store.count("rb_room_bbb222")).toBe(2);
    expect(store.count("rb_room_unknown")).toBe(0);
    store.close();

    const reopened = await openSqliteStore(file);
    expect(reopened.count("rb_room_aaa111")).toBe(3);
    expect(reopened.count("rb_room_bbb222")).toBe(2);
    reopened.close();
  });

  it("落盘路径下，服务端投影的 seq 与事件行数一致（多实例前必须）", async () => {
    const file = tempDbPath();
    const store = await openSqliteStore(file);
    const server = new GameServer({ store, now: () => T0 });

    const a = recorder("conn-a");
    const b = recorder("conn-b");
    server.handle(a, envelope("room.create", { actionId: "act-create-1", contentId: "bridge-01", displayName: "玩家A" }));
    const created = a.events[0]?.payload as { code: string; roomId: string };
    server.handle(b, envelope("room.join", { actionId: "act-join-1", code: created.code, displayName: "玩家B" }));
    for (const [conn, act] of [
      [a, "act-ready-a"],
      [b, "act-ready-b"],
    ] as const) {
      server.handle(conn, { ...envelope("room.ready", { actionId: act, ready: true }), roomId: created.roomId });
    }
    server.handle(a, { ...envelope("room.start", { actionId: "act-start" }), roomId: created.roomId });

    const seq = lastViewSeq(a.events);
    expect(seq).toBeGreaterThan(0);
    expect(store.count(created.roomId)).toBe(seq);

    server.close();
    const reopened = await openSqliteStore(file);
    expect(reopened.count(created.roomId)).toBe(seq);
    reopened.close();
  });
});

interface Recorder extends Connection {
  events: ServerEvent[];
}

function recorder(id: string): Recorder {
  const events: ServerEvent[] = [];
  return { id, events, send: (event) => events.push(event) };
}

function envelope(type: string, payload: Record<string, unknown>, roomId?: string) {
  return {
    v: PROTOCOL_VERSION,
    type,
    id: "01JBR1DGE" + "0".repeat(17),
    ts: T0,
    ...(roomId ? { roomId } : {}),
    payload,
  };
}

function lastViewSeq(events: ServerEvent[]): number {
  const views = events.filter((event) => event.type === "view.sync" || event.type === "view.patch");
  const last = views[views.length - 1];
  return (last?.payload as { view: { seq: number } } | undefined)?.view.seq ?? 0;
}
