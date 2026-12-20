/**
 * 事件日志存储。
 *
 * 默认内存（测试与本地演示）；设置 `RB_DB` 后用 Node 22 内置的 `node:sqlite` 落盘。
 * 只追加，不更新、不删除（架构 §8.2）。
 */

import { createRequire } from "node:module";
import type { StoredEvent } from "@rb/engine";

export interface EventStore {
  append(roomId: string, events: readonly StoredEvent[]): void;
  count(roomId: string): number;
  close(): void;
}

export class MemoryStore implements EventStore {
  private readonly rows = new Map<string, StoredEvent[]>();

  append(roomId: string, events: readonly StoredEvent[]): void {
    const list = this.rows.get(roomId) ?? [];
    list.push(...events);
    this.rows.set(roomId, list);
  }

  count(roomId: string): number {
    return this.rows.get(roomId)?.length ?? 0;
  }

  close(): void {
    this.rows.clear();
  }
}

interface SqliteStatement {
  run(...params: unknown[]): void;
  get(...params: unknown[]): unknown;
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

/**
 * 打开 SQLite 存储。`node:sqlite` 在 Node 22 仍是实验特性，
 * 因此失败时**退回内存**并打一条警告，而不是让服务起不来。
 *
 * 用 `createRequire` 而不是 `import()`：`node:sqlite` 不在 Vite/Vitest 的内置模块表里，
 * 动态 import 会被改写成裸模块名 `sqlite` 而加载失败。
 */
export async function openSqliteStore(path: string): Promise<EventStore> {
  try {
    const require = createRequire(import.meta.url);
    const module = require("node:sqlite") as unknown as {
      DatabaseSync: new (file: string) => SqliteDatabase;
    };
    const db = new module.DatabaseSync(path);
    db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        room_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        action TEXT,
        prev_hash TEXT NOT NULL,
        event_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, seq)
      )
    `);
    const insert = db.prepare(
      "INSERT INTO events (room_id, seq, type, payload, action, prev_hash, event_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const countRows = db.prepare("SELECT COUNT(*) AS n FROM events WHERE room_id = ?");

    return {
      append(roomId, events) {
        for (const event of events) {
          insert.run(
            roomId,
            event.seq,
            event.type,
            JSON.stringify(event.payload),
            event.action ? JSON.stringify(event.action) : null,
            event.prevHash,
            event.eventHash,
            event.createdAt,
          );
        }
      },
      count(roomId) {
        const row = countRows.get(roomId) as { n: number | bigint } | undefined;
        return Number(row?.n ?? 0);
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    console.warn(`[store] 无法打开 SQLite（${path}），退回内存存储：${(error as Error).message}`);
    return new MemoryStore();
  }
}
