import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import {
  assertPiStoreOpenable,
  PiStoreUpgradeRefused,
} from "../src/pi-store.ts";
import type { MemorySql } from "../src/memory.ts";

// Synthetic store made by the real 1.3.0 harness; see test/fixtures/generate-pi-durable-1.3.0.mjs.
const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/pi-durable-1.3.0.json", import.meta.url),
    "utf8",
  ),
) as { sql: string };

function withDatabase(run: (path: string) => Promise<void> | void) {
  const dir = mkdtempSync(join(tmpdir(), "red-pi-store-"));
  return Promise.resolve(run(join(dir, "do.sqlite"))).finally(() =>
    rmSync(dir, { recursive: true, force: true }),
  );
}

function sqlOf(db: DatabaseSync): MemorySql {
  return {
    exec: (query, ...bindings) => {
      const rows = db.prepare(query).all(...bindings);
      return { toArray: () => rows as Record<string, unknown>[] };
    },
  };
}

function inspect(path: string) {
  const db = new DatabaseSync(path);
  try {
    const master = db
      .prepare(
        "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name",
      )
      .all() as { type: string; name: string; sql: string | null }[];
    const rows = Object.fromEntries(
      master
        .filter((m) => m.type === "table" && !m.name.startsWith("sqlite_"))
        .map((m) => [
          m.name,
          db.prepare(`SELECT * FROM "${m.name}" ORDER BY rowid`).all(),
        ]),
    );
    const version = (
      db.prepare("SELECT version FROM pi_durable_schema").get() as {
        version: number;
      }
    ).version;
    const tasks = master.find((m) => m.name === "pi_tasks")?.sql ?? "";
    return { version, tasks, master, rows };
  } finally {
    db.close();
  }
}

function check(path: string, allowUpgrade: boolean) {
  const db = new DatabaseSync(path);
  try {
    assertPiStoreOpenable(sqlOf(db), { allowUpgrade });
  } finally {
    db.close();
  }
}

test("a Pi 1.3.0 store is refused without the owner's upgrade setting and left unchanged", () =>
  withDatabase((path) => {
    const db = new DatabaseSync(path);
    db.exec(fixture.sql);
    db.close();
    const before = inspect(path);
    assert.equal(before.version, 1);
    assert.throws(() => check(path, false), PiStoreUpgradeRefused);
    assert.throws(() => check(path, false), /ALLOW_PI_STORE_UPGRADE/);
    // Every table's schema and every row, Pi's and the host's, is unchanged.
    const after = inspect(path);
    assert.ok(Object.keys(before.rows).length > 5);
    assert.deepEqual(after.master, before.master);
    assert.deepEqual(after.rows, before.rows);
    assert.doesNotMatch(after.tasks, /sleeping/);
  }));

test("the owner's explicit setting lets the real migration run once", () =>
  withDatabase(async (path) => {
    const db = new DatabaseSync(path);
    db.exec(fixture.sql);
    db.close();
    check(path, true);
    const storage = await openNodeSqliteStorage(path, { prefix: "pi_" });
    await storage.close(context);
    assert.equal(inspect(path).version, 2);
    assert.match(inspect(path).tasks, /sleeping/);
    // Already migrated: the setting is no longer needed.
    check(path, false);
  }));

test("a new object with no Pi store opens without the setting", () =>
  withDatabase((path) => {
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE red_operations (id TEXT PRIMARY KEY)");
    db.close();
    check(path, false);
  }));

test("an unreadable Pi schema version is treated as an older store", () =>
  withDatabase((path) => {
    const db = new DatabaseSync(path);
    // Not STRICT, so a corrupt non-integer version can be stored.
    db.exec(
      "CREATE TABLE pi_durable_schema (singleton INTEGER PRIMARY KEY, version)",
    );
    db.prepare("INSERT INTO pi_durable_schema VALUES (1, ?)").run("two");
    db.close();
    assert.throws(() => check(path, false), PiStoreUpgradeRefused);
    check(path, true);
    const empty = new DatabaseSync(path);
    empty.exec("DELETE FROM pi_durable_schema");
    empty.close();
    assert.throws(() => check(path, false), PiStoreUpgradeRefused);
  }));
