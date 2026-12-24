import { SYNCED_KEYS } from '../../src/synced-keys.mjs';

const MAX_VALUE_BYTES = 4_000_000;
const allowed = new Set(SYNCED_KEYS);
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// Finds the signed-in person's account, creating it on first use.
export async function accountId(pool, user) {
  const found = await pool.query('SELECT id, status FROM accounts WHERE auth_provider_id = $1', [user.id]);
  if (found.rows[0]) return found.rows[0];
  // An imported account is claimed only when the email address was confirmed.
  if (user.confirmedAt) {
    const claimed = await pool.query(
      `UPDATE accounts SET auth_provider_id = $1
        WHERE lower(email) = lower($2) AND auth_provider_id IS NULL RETURNING id, status`, [user.id, user.email]);
    if (claimed.rows[0]) return claimed.rows[0];
  }
  const created = await pool.query(
    `INSERT INTO accounts (auth_provider_id, email, full_name) VALUES ($1, $2, $3)
     ON CONFLICT (auth_provider_id) DO UPDATE SET auth_provider_id = EXCLUDED.auth_provider_id
     RETURNING id, status`, [user.id, user.email, user.name || user.email]);
  return created.rows[0];
}

export async function handleAccountData(req, { user, pool }) {
  if (!user?.id || !user.email) return json({ error: 'Sign in first.' }, 401);
  let account;
  try {
    account = await accountId(pool, user);
  } catch (e) {
    if (e.code === '23505') return json({ error: 'This email already belongs to another account.' }, 409);
    throw e;
  }
  if (account.status !== 'active') return json({ error: 'This account is not active.' }, 403);

  if (req.method === 'GET') {
    // ?versions=1 skips the values, for quick checks.
    const cols = new URL(req.url).searchParams.has('versions') ? 'key, version' : 'key, version, value';
    const { rows } = await pool.query(`SELECT ${cols} FROM account_data WHERE account_id = $1`, [account.id]);
    return json({ items: rows });
  }

  if (req.method === 'DELETE') {
    await pool.query('DELETE FROM account_data WHERE account_id = $1', [account.id]);
    return json({ ok: true });
  }

  if (req.method === 'PUT') {
    const body = await req.json().catch(() => null);
    if (!Array.isArray(body?.items) || body.items.length > SYNCED_KEYS.length) return json({ error: 'Bad request.' }, 400);
    const results = [];
    for (const { key, value, baseVersion } of body.items) {
      if (!allowed.has(key) || value === undefined) { results.push({ key, error: 'not_allowed' }); continue; }
      const text = JSON.stringify(value);
      if (Buffer.byteLength(text) > MAX_VALUE_BYTES) { results.push({ key, error: 'too_large' }); continue; }
      try {
        // Saves only if nobody saved a newer version since this device last read it.
        const { rows } = await pool.query(
          `INSERT INTO account_data AS d (account_id, key, value) VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (account_id, key) DO UPDATE
             SET value = EXCLUDED.value, version = d.version + 1, updated_at = now()
           WHERE d.version = $4 RETURNING version`,
          [account.id, key, text, Number.isInteger(baseVersion) ? baseVersion : null]);
        results.push(rows[0] ? { key, version: rows[0].version } : { key, error: 'conflict' });
      } catch (e) {
        if (!String(e.code).startsWith('22')) throw e; // 22xxx = text Postgres cannot store
        results.push({ key, error: 'invalid' });
      }
    }
    return json({ results });
  }
  return json({ error: 'Method not allowed.' }, 405);
}
