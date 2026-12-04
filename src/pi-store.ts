import type { MemorySql } from "./memory.ts";

/**
 * Pi 1.4+ rebuilds its SQLite task table on open (schema version 2), and Pi 1.6
 * rewrites tool and generation tasks to versions older code blocks. A store
 * written by Red's earlier Pi 1.3.0 code (schema version 1) therefore cannot be
 * reopened by that code once this build has opened it. Refuse such a store
 * unless the owner set ALLOW_PI_STORE_UPGRADE="true" for this deployment.
 *
 * Schema version 1 covers Pi 1.0 to 1.3; versions 1.4 and 1.5, which Red never
 * shipped, also record 2, so this check cannot tell them apart from 1.6.
 */
export const PI_STORE_SCHEMA_TABLE = "pi_durable_schema";
export const PI_STORE_SCHEMA_VERSION = 2;

export class PiStoreUpgradeRefused extends Error {
  constructor(version: number | string) {
    super(
      `Refusing to open a Pi store at schema version ${version}: this build migrates it to version ${PI_STORE_SCHEMA_VERSION} and older Red builds cannot open it again. Back up the store first, then set ALLOW_PI_STORE_UPGRADE="true" to upgrade it.`,
    );
    this.name = "PiStoreUpgradeRefused";
  }
}

/** Throws before Pi can open, and so migrate, an older store without the owner's setting. */
export function assertPiStoreOpenable(
  sql: MemorySql,
  options: { allowUpgrade: boolean },
): void {
  const exists = sql
    .exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      PI_STORE_SCHEMA_TABLE,
    )
    .toArray().length;
  if (!exists) return;
  const version = sql
    .exec(`SELECT version FROM ${PI_STORE_SCHEMA_TABLE} WHERE singleton = 1`)
    .toArray()[0]?.version;
  // A missing, non-integer or older version counts as an older store.
  const known =
    typeof version === "number" && Number.isInteger(version) ? version : null;
  if (
    (known === null || known < PI_STORE_SCHEMA_VERSION) &&
    !options.allowUpgrade
  )
    throw new PiStoreUpgradeRefused(known === null ? String(version) : known);
}
