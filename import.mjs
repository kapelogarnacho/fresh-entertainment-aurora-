// Loads data/*.csv into the database in one transaction: everything saves, or nothing does.
//   node scripts/import.mjs              check only, saves nothing
//   node scripts/import.mjs --commit     save
//   node scripts/import.mjs --templates  create blank CSV templates in data/
// Options: --dir <folder>   --timezone <zone> (default Africa/Nairobi)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse/sync';
import pg from 'pg';

// Parents come before the tables that point to them.
const TABLES = [
  'accounts', 'account_roles', 'artists', 'clients', 'venues', 'events', 'event_artists',
  'ticket_types', 'orders', 'order_items', 'tickets', 'content_items', 'playlists',
  'playlist_items', 'plans', 'subscriptions', 'play_history', 'booking_requests',
  'contracts', 'payments',
];
// Link tables have no ID of their own.
const LINK_KEYS = {
  account_roles: ['account_id', 'role'],
  event_artists: ['event_id', 'artist_id'],
  playlist_items: ['playlist_id', 'content_item_id'],
};
const MAX_ERRORS = 50;

const { values: opts } = parseArgs({ options: {
  commit: { type: 'boolean', default: false },
  templates: { type: 'boolean', default: false },
  dir: { type: 'string', default: 'data' },
  timezone: { type: 'string', default: 'Africa/Nairobi' },
} });

const connectionString = process.env.NETLIFY_DB_URL;
if (!connectionString) {
  console.error('Set NETLIFY_DB_URL to your database connection string first. See README.md.');
  process.exit(1);
}

const db = new pg.Client({ connectionString });

async function describe(table) {
  const { rows: columns } = await db.query(
    `SELECT column_name AS name, data_type AS type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [table]);
  if (!columns.length) throw new Error(`Table "${table}" does not exist. Apply the migrations first.`);
  const { rows: fks } = await db.query(
    `SELECT a.attname AS col, c.confrelid::regclass::text AS parent
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.conrelid = $1::regclass`, [table]);
  const parents = new Map(fks.map((f) => [f.col, f.parent]));
  // CSV header -> database column. "venue_external_id" in a CSV fills "venue_id".
  const fields = new Map();
  for (const { name, type } of columns) {
    if (name === 'id' || name === 'updated_at') continue;
    const parent = parents.get(name);
    fields.set(parent ? name.replace(/_id$/, '_external_id') : name, { name, type, parent });
  }
  return fields;
}

async function importTable(table, errors) {
  const file = join(opts.dir, `${table}.csv`);
  if (!existsSync(file)) return;
  const fail = (line, message) => errors.push(`${table}.csv line ${line}: ${message}`);

  let records;
  try {
    records = parse(readFileSync(file), { columns: true, bom: true, trim: true, skip_empty_lines: true, info: true });
  } catch (e) {
    errors.push(`${table}.csv: ${e.message}`);
    return;
  }
  if (!records.length) return;

  const fields = await describe(table);
  const unknown = Object.keys(records[0].record).filter((h) => !fields.has(h));
  if (unknown.length) {
    errors.push(`${table}.csv: unknown column(s) ${unknown.join(', ')}. Allowed: ${[...fields.keys()].join(', ')}`);
    return;
  }

  const ids = new Map();
  for (const { parent } of fields.values()) {
    if (!parent || ids.has(parent)) continue;
    const { rows } = await db.query(`SELECT external_id, id FROM ${parent} WHERE external_id IS NOT NULL`);
    ids.set(parent, new Map(rows.map((r) => [r.external_id, r.id])));
  }

  const key = LINK_KEYS[table] ?? ['external_id'];
  const seen = new Set();
  let saved = 0;

  for (const { record, info } of records) {
    if (errors.length >= MAX_ERRORS) return;
    const row = {};
    let ok = true;
    for (const [header, raw] of Object.entries(record)) {
      if (raw === '') continue; // blank = use the default, or keep the current value
      const { name, type, parent } = fields.get(header);
      if (parent) {
        row[name] = ids.get(parent).get(raw);
        if (!row[name]) { fail(info.lines, `${header} "${raw}" was not found in ${parent}`); ok = false; }
      } else if ((type === 'date' || type.startsWith('timestamp')) && !/^\d{4}-\d{2}-\d{2}/.test(raw)) {
        fail(info.lines, `${header} "${raw}" must start with YYYY-MM-DD`); ok = false;
      } else {
        row[name] = raw;
      }
    }
    if (!ok) continue;

    const missing = key.filter((k) => row[k] === undefined);
    if (missing.length) { fail(info.lines, `missing ${missing.join(', ')}`); continue; }
    const id = JSON.stringify(key.map((k) => row[k]));
    if (seen.has(id)) { fail(info.lines, 'duplicate of an earlier row in this file'); continue; }
    seen.add(id);

    const cols = Object.keys(row);
    const updates = cols.filter((c) => !key.includes(c)).map((c) => `${c} = EXCLUDED.${c}`);
    await db.query('SAVEPOINT r');
    try {
      await db.query(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
         ON CONFLICT (${key.join(', ')}) DO ${updates.length ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}`,
        Object.values(row));
      await db.query('RELEASE SAVEPOINT r');
      saved++;
    } catch (e) {
      if (!e.code) throw e;
      await db.query('ROLLBACK TO SAVEPOINT r');
      fail(info.lines, e.detail && e.code === '23505' ? `${e.message}. ${e.detail}` : e.message);
    }
  }
  console.log(`${table.padEnd(18)} ${saved} of ${records.length} rows OK`);
}

async function main() {
  await db.connect();
  if (opts.templates) {
    mkdirSync(opts.dir, { recursive: true });
    for (const table of TABLES) {
      const file = join(opts.dir, `${table}.csv`);
      if (existsSync(file)) { console.log(`Kept existing ${file}`); continue; }
      writeFileSync(file, [...(await describe(table)).keys()].join(',') + '\n');
    }
    console.log(`Templates are in ${opts.dir}/`);
    return;
  }

  const stray = readdirSync(opts.dir).filter((f) => /\.csv$/i.test(f) && !TABLES.includes(f.slice(0, -4)));
  if (stray.length) throw new Error(`These files match no table: ${stray.join(', ')}. Rename them, e.g. accounts.csv.`);

  await db.query('BEGIN');
  await db.query(`SELECT set_config('TimeZone', $1, true)`, [opts.timezone]);
  const errors = [];
  for (const table of TABLES) {
    await importTable(table, errors);
    if (errors.length >= MAX_ERRORS) break;
  }
  if (errors.length) {
    await db.query('ROLLBACK');
    console.error(`\n${errors.length}${errors.length >= MAX_ERRORS ? '+' : ''} problem(s). Nothing was saved.\n- ${errors.join('\n- ')}`);
    process.exitCode = 1;
  } else if (opts.commit) {
    await db.query('COMMIT');
    console.log('\nSaved.');
  } else {
    await db.query('ROLLBACK');
    console.log('\nCheck passed. Nothing was saved. Run again with --commit to save.');
  }
}

try {
  await main();
} catch (e) {
  console.error(`Import stopped, nothing was saved: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.end().catch(() => {});
}
