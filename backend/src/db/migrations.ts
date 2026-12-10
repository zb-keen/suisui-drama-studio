/**
 * 第 10 单 · 正式版本化迁移机制（schema_migrations + PRAGMA user_version）
 * 与 schema 单一真相源一致性校验。
 */
import type Database from 'better-sqlite3'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import * as schema from './schema.js'

export interface Migration {
  version: number
  name: string
  up: (sqlite: Database.Database) => void
}

export const MIGRATIONS: ReadonlyArray<Migration> = [
  {
    version: 1,
    name: 'baseline_schema_init',
    up: () => {
      // 基线表结构已由 initSqliteSchema 建立，本迁移将老库正式纳入版本化管理
    },
  },
  {
    version: 2,
    name: 'price_book_unique_and_fk_indexes',
    up: (sqlite) => {
      sqlite.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_price_book_unique_key
          ON price_book (service_type, provider, COALESCE(model, ''));
        CREATE INDEX IF NOT EXISTS idx_episodes_drama_id ON episodes (drama_id);
        CREATE INDEX IF NOT EXISTS idx_storyboards_episode_id ON storyboards (episode_id);
        CREATE INDEX IF NOT EXISTS idx_storyboard_lines_sb_id ON storyboard_lines (storyboard_id);
        CREATE INDEX IF NOT EXISTS idx_storyboard_pins_sb_id ON storyboard_asset_pins (storyboard_id);
        CREATE INDEX IF NOT EXISTS idx_cost_ledger_episode_id ON cost_ledger (episode_id);
      `)
    },
  },
  {
    version: 3,
    name: 'enforce_foreign_keys_and_integrity_ready',
    up: (sqlite) => {
      sqlite.pragma('foreign_keys = ON')
    },
  },
]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

export function getSchemaVersion(sqlite: Database.Database): number {
  const row = sqlite.pragma('user_version', { simple: true })
  return Number(row) || 0
}

export function listAppliedMigrations(sqlite: Database.Database): { version: number; name: string; applied_at: string }[] {
  const exists = sqlite.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'",
  ).get()
  if (!exists) return []
  return sqlite.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC').all() as any[]
}

/** 幂等执行所有未应用迁移，事务包裹并推进 PRAGMA user_version */
export function runMigrations(sqlite: Database.Database): { applied: number[]; currentVersion: number } {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `)
  const already = new Set(
    (sqlite.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map(r => r.version),
  )
  const applied: number[] = []
  const insert = sqlite.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')

  for (const m of MIGRATIONS) {
    if (already.has(m.version)) continue
    const tx = sqlite.transaction(() => {
      m.up(sqlite)
      insert.run(m.version, m.name, new Date().toISOString())
      sqlite.pragma(`user_version = ${m.version}`)
    })
    tx()
    applied.push(m.version)
  }

  // 确保 user_version 与最高迁移版本一致
  if (getSchemaVersion(sqlite) < LATEST_SCHEMA_VERSION) {
    sqlite.pragma(`user_version = ${LATEST_SCHEMA_VERSION}`)
  }
  return { applied, currentVersion: getSchemaVersion(sqlite) }
}

/** 外键完整性巡检（空数组表示全库零孤儿外键） */
export function checkReferentialIntegrity(sqlite: Database.Database): unknown[] {
  return sqlite.pragma('foreign_key_check') as unknown[]
}

/**
 * 校验 Drizzle schema.ts（单一真相源）与实际 SQLite 表/列/非空约束的一致性。
 * 返回漂移清单，空数组表示完全一致。
 */
export function verifySchemaParity(sqlite: Database.Database): string[] {
  const drifts: string[] = []
  for (const [exportName, tableObj] of Object.entries(schema)) {
    if (!tableObj || typeof tableObj !== 'object') continue
    let cfg: ReturnType<typeof getTableConfig>
    try {
      cfg = getTableConfig(tableObj as any)
    } catch {
      continue
    }
    const cols = sqlite.pragma(`table_info(${cfg.name})`) as { name: string; notnull: number; pk: number }[]
    if (!cols.length) {
      drifts.push(`missing table in SQLite: ${cfg.name} (from schema.${exportName})`)
      continue
    }
    const byName = new Map(cols.map(c => [c.name, c]))
    for (const col of cfg.columns) {
      const actual = byName.get(col.name)
      if (!actual) {
        drifts.push(`missing column ${cfg.name}.${col.name}`)
        continue
      }
      if (!actual.pk && Boolean(col.notNull) !== Boolean(actual.notnull)) {
        drifts.push(`notNull drift on ${cfg.name}.${col.name}: schema.ts=${col.notNull}, sqlite=${Boolean(actual.notnull)}`)
      }
    }
  }
  return drifts
}
