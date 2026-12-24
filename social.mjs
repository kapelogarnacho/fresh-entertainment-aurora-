import { randomUUID } from 'node:crypto';
import { accountId } from './account-data.mjs';

const PAGE = 20;
const MAX_IMAGE_BYTES = 3_000_000;
const RESERVED = new Set(['admin', 'administrator', 'moderator', 'support', 'help', 'fresh', 'official', 'security']);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
const notFound = () => new Problem(404, 'This is not available. It may have been removed.');

// $1 is always the viewer's profile ID, or null when signed out or without a profile.
const notBlocked = (col) => `NOT EXISTS (SELECT 1 FROM blocks b WHERE
  (b.blocker_id = $1 AND b.blocked_id = ${col}) OR (b.blocked_id = $1 AND b.blocker_id = ${col}))`;

const POSTS = `
  SELECT p.id, p.seq::text AS seq, p.body, p.image_key, p.visibility, p.created_at,
         pr.username, pr.display_name, pr.avatar_key, p.author_id = $1 AS mine,
         (SELECT count(*)::int FROM social_likes l WHERE l.post_id = p.id) AS likes,
         (SELECT count(*)::int FROM social_comments c WHERE c.post_id = p.id) AS comments,
         EXISTS (SELECT 1 FROM social_likes l WHERE l.post_id = p.id AND l.profile_id = $1) AS liked
    FROM social_posts p JOIN public_profiles pr ON pr.account_id = p.author_id
   WHERE p.removed_at IS NULL AND pr.suspended_at IS NULL
     AND ($1::uuid IS NOT NULL OR p.visibility = 'public')
     AND ${notBlocked('p.author_id')}`;

const mediaUrl = (key) => (key ? `/social-media/${key}` : null);
const showPost = ({ image_key, avatar_key, ...p }) => ({ ...p, image: mediaUrl(image_key), avatar: mediaUrl(avatar_key) });

function text(value, max, label) {
  // Postgres cannot store null characters.
  const t = typeof value === 'string' ? value.replaceAll('\0', '').trim() : '';
  if ([...t].length > max) throw new Problem(400, `${label} can be up to ${max} characters.`);
  return t;
}

function jpeg(base64) {
  if (typeof base64 !== 'string' || base64.length > MAX_IMAGE_BYTES * 1.4) throw new Problem(400, 'That photo is too large.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) throw new Problem(400, 'That photo is too large.');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Problem(400, 'That file is not a supported photo.');
  return bytes;
}

async function saveImage(media, base64) {
  const bytes = jpeg(base64);
  const key = randomUUID();
  await media.set(key, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  return key;
}
const removeImages = (media, keys) =>
  Promise.all(keys.filter(Boolean).map((k) => media.delete(k).catch((e) => console.error('photo not deleted', k, e))));

async function viewerProfile(pool, user) {
  if (!user?.id) return null;
  const { rows } = await pool.query(
    `SELECT p.* FROM public_profiles p JOIN accounts a ON a.id = p.account_id WHERE a.auth_provider_id = $1`, [user.id]);
  return rows[0] ?? null;
}

async function findPost(pool, viewer, id) {
  if (!UUID.test(id)) throw notFound();
  const { rows } = await pool.query(`${POSTS} AND p.id = $2`, [viewer, id]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

async function findProfile(pool, viewer, username) {
  const { rows } = await pool.query(
    `SELECT pr.account_id, pr.username, pr.display_name, pr.bio, pr.avatar_key, pr.created_at,
            pr.account_id = $1 AS mine,
            (SELECT count(*)::int FROM follows f JOIN public_profiles x ON x.account_id = f.follower_id
              WHERE f.followed_id = pr.account_id AND x.suspended_at IS NULL) AS followers,
            (SELECT count(*)::int FROM follows f JOIN public_profiles x ON x.account_id = f.followed_id
              WHERE f.follower_id = pr.account_id AND x.suspended_at IS NULL) AS following,
            EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followed_id = pr.account_id) AS followed,
            EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = $1 AND b.blocked_id = pr.account_id) AS blocked
       FROM public_profiles pr
      WHERE pr.username = $2 AND pr.suspended_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocked_id = $1 AND b.blocker_id = pr.account_id)`,
    [viewer, String(username).toLowerCase()]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

const showProfile = ({ account_id, avatar_key, ...p }) => ({ ...p, avatar: mediaUrl(avatar_key) });

async function limit(pool, table, column, viewer, max, period) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1 AND created_at > now() - $2::interval`, [viewer, period]);
  if (rows[0].n >= max) throw new Problem(429, 'You are doing that too often. Please try again later.');
}

async function saveProfile({ pool, media, user, me, body }) {
  if (!user.confirmedAt) throw new Problem(403, 'Confirm your email address first.');
  const username = text(body.username, 20, 'Username').toLowerCase().replace(/^@/, '');
  const name = text(body.display_name, 50, 'Name');
  const bio = text(body.bio, 300, 'Bio');
  if (!/^[a-z0-9_]{3,20}$/.test(username)) throw new Problem(400, 'Usernames need 3 to 20 letters, numbers or underscores.');
  if (RESERVED.has(username)) throw new Problem(400, 'That username is not available.');
  if (!name) throw new Problem(400, 'Enter a name.');
  if (!me && body.adult !== true) throw new Problem(400, 'Confirm that you are 18 or older.');
  let account;
  try { account = await accountId(pool, user); }
  catch (e) { throw e.code === '23505' ? new Problem(409, 'This email already belongs to another account.') : e; }
  if (account.status !== 'active') throw new Problem(403, 'This account is not active.');

  const uploaded = body.avatar ? await saveImage(media, body.avatar) : null;
  const avatar = uploaded ?? (body.avatar === null ? null : me?.avatar_key ?? null);
  try {
    await pool.query(
      `INSERT INTO public_profiles (account_id, username, display_name, bio, avatar_key, adult_confirmed_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (account_id) DO UPDATE SET username = EXCLUDED.username, display_name = EXCLUDED.display_name,
         bio = EXCLUDED.bio, avatar_key = EXCLUDED.avatar_key`, [account.id, username, name, bio, avatar]);
  } catch (e) {
    await removeImages(media, [uploaded]);
    throw e.code === '23505' ? new Problem(409, 'That username is already taken.') : e;
  }
  if (me?.avatar_key && me.avatar_key !== avatar) await removeImages(media, [me.avatar_key]);
  return json({ username });
}

async function report({ pool, viewer, body }) {
  const reason = text(body.reason, 500, 'Reason');
  if (!reason) throw new Problem(400, 'Tell us what is wrong.');
  let target;
  if (body.type === 'post') {
    const p = await findPost(pool, viewer, String(body.id));
    target = { id: p.id, text: p.body || '(photo)', username: p.username };
  } else if (body.type === 'comment' && UUID.test(body.id)) {
    const { rows } = await pool.query(
      `SELECT c.id, c.post_id, c.body AS text, pr.username FROM social_comments c
         JOIN public_profiles pr ON pr.account_id = c.author_id WHERE c.id = $1`, [body.id]);
    if (!rows[0]) throw notFound();
    await findPost(pool, viewer, rows[0].post_id);
    target = rows[0];
  } else if (body.type === 'profile') {
    const p = await findProfile(pool, viewer, body.id);
    target = { id: p.account_id, text: `${p.display_name}\n${p.bio}`, username: p.username };
  } else throw notFound();
  await limit(pool, 'social_reports', 'reporter_id', viewer, 30, '1 day');
  await pool.query(
    `INSERT INTO social_reports (reporter_id, target_type, target_id, target_author, target_text, reason)
     VALUES ($1, $2, $3, (SELECT account_id FROM public_profiles WHERE username = $4), $5, $6)
     ON CONFLICT (reporter_id, target_type, target_id)
       DO UPDATE SET reason = EXCLUDED.reason, target_text = EXCLUDED.target_text, status = 'open'`,
    [viewer, body.type, target.id, target.username, target.text, reason]);
  return json({ ok: true });
}

async function moderate({ pool, media, user, id, body }) {
  if (!UUID.test(id)) throw notFound();
  const { rows: [r] } = await pool.query('SELECT * FROM social_reports WHERE id = $1', [id]);
  if (!r) throw notFound();
  let status = 'dismissed';
  if (body.action === 'remove' && r.target_type === 'post') {
    const { rows } = await pool.query(
      `UPDATE social_posts p SET removed_at = now(), image_key = NULL FROM social_posts old
        WHERE p.id = $1 AND old.id = p.id RETURNING old.image_key`, [r.target_id]);
    await removeImages(media, rows.map((x) => x.image_key));
    status = 'removed';
  } else if (body.action === 'remove' && r.target_type === 'comment') {
    await pool.query('DELETE FROM social_comments WHERE id = $1', [r.target_id]);
    status = 'removed';
  } else if (body.action === 'suspend') {
    await pool.query('UPDATE public_profiles SET suspended_at = now() WHERE account_id = $1', [r.target_author]);
    status = 'suspended';
  } else if (body.action !== 'dismiss') throw new Problem(400, 'Unknown action.');
  await pool.query(
    `UPDATE social_reports SET status = $1, handled_by = $2, handled_at = now()
      WHERE status = 'open' AND target_type = $3 AND target_id = $4`, [status, user.email, r.target_type, r.target_id]);
  return json({ ok: true });
}

async function route(req, { user, pool, media }) {
  const url = new URL(req.url);
  const [a, b, c] = url.pathname.replace(/^\/api\/social\/?/, '').split('/').map(decodeURIComponent);
  const m = req.method;
  const profile = await viewerProfile(pool, user);
  const viewer = profile && !profile.suspended_at ? profile.account_id : null;
  const admin = !!user?.roles?.includes('admin');
  const body = m === 'POST' || m === 'PUT' ? await req.json().catch(() => ({})) ?? {} : {};
  const before = /^\d{1,18}$/.test(url.searchParams.get('before') ?? '') ? url.searchParams.get('before') : null;
  const page = (rows) => json({ posts: rows.slice(0, PAGE).map(showPost), next: rows.length > PAGE ? rows[PAGE - 1].seq : null });

  // ----- anyone -----
  if (m === 'GET') {
    if (a === 'me') {
      return json({ signedIn: !!user, email: user?.email, confirmed: !!user?.confirmedAt, admin, suspended: !!profile?.suspended_at,
        profile: profile && { username: profile.username, display_name: profile.display_name, bio: profile.bio, avatar: mediaUrl(profile.avatar_key) } });
    }
    if (a === 'feed') {
      const following = url.searchParams.get('scope') === 'following'
        ? 'AND (p.author_id = $1 OR p.author_id IN (SELECT followed_id FROM follows WHERE follower_id = $1))' : '';
      const { rows } = await pool.query(
        `${POSTS} AND ($2::bigint IS NULL OR p.seq < $2) ${following} ORDER BY p.seq DESC LIMIT ${PAGE + 1}`, [viewer, before]);
      return page(rows);
    }
    if (a === 'profiles' && !b) {
      const q = (url.searchParams.get('q') ?? '').replaceAll('\0', '').trim().replace(/^@/, '').slice(0, 50).replace(/[\\%_]/g, '\\$&');
      const { rows } = await pool.query(
        `SELECT pr.username, pr.display_name, pr.bio, pr.avatar_key FROM public_profiles pr
          WHERE pr.suspended_at IS NULL AND (pr.username ILIKE $2 OR pr.display_name ILIKE $2) AND ${notBlocked('pr.account_id')}
          ORDER BY pr.created_at DESC LIMIT 30`, [viewer, `%${q}%`]);
      return json({ profiles: rows.map(showProfile) });
    }
    if (a === 'profiles' && b) {
      const p = await findProfile(pool, viewer, b);
      if (!c) return json({ profile: showProfile(p) });
      if (c === 'posts') {
        const { rows } = await pool.query(
          `${POSTS} AND p.author_id = $3 AND ($2::bigint IS NULL OR p.seq < $2) ORDER BY p.seq DESC LIMIT ${PAGE + 1}`,
          [viewer, before, p.account_id]);
        return page(rows);
      }
    }
    if (a === 'posts' && b) {
      const p = await findPost(pool, viewer, b);
      if (!c) return json({ post: showPost(p) });
      if (c === 'comments') {
        const { rows } = await pool.query(
          `SELECT c.id, c.body, c.created_at, pr.username, pr.display_name, pr.avatar_key,
                  c.author_id = $1 AS mine, (p.author_id = $1) AS on_mine
             FROM social_comments c JOIN public_profiles pr ON pr.account_id = c.author_id
             JOIN social_posts p ON p.id = c.post_id
            WHERE c.post_id = $2 AND pr.suspended_at IS NULL AND ${notBlocked('c.author_id')}
            ORDER BY c.created_at DESC LIMIT 200`, [viewer, b]);
        return json({ comments: rows.reverse().map(({ avatar_key, ...x }) => ({ ...x, avatar: mediaUrl(avatar_key) })) });
      }
    }
  }

  // ----- signed in -----
  if (!user) throw new Problem(401, 'Sign in first.');
  if (a === 'admin' && b === 'reports') {
    if (!admin) throw new Problem(403, 'Only moderators can do this.');
    if (m === 'GET') {
      const { rows } = await pool.query(
        `SELECT r.id, r.target_type, r.target_id, r.target_text, r.reason, r.created_at, t.username AS author, x.username AS reporter
           FROM social_reports r LEFT JOIN public_profiles t ON t.account_id = r.target_author
           LEFT JOIN public_profiles x ON x.account_id = r.reporter_id
          WHERE r.status = 'open' ORDER BY r.created_at LIMIT 100`);
      return json({ reports: rows });
    }
    if (m === 'POST' && c) return moderate({ pool, media, user, id: c, body });
  }
  if (profile?.suspended_at) throw new Problem(403, 'Your public profile is suspended.');
  if (a === 'me' && b === 'profile' && m === 'PUT') return saveProfile({ pool, media, user, me: profile, body });
  if (!viewer) throw new Problem(403, 'Create your public profile first.');

  // ----- people with a profile -----
  if (a === 'me' && b === 'profile' && m === 'DELETE') {
    const { rows } = await pool.query('SELECT image_key FROM social_posts WHERE author_id = $1', [viewer]);
    await pool.query('DELETE FROM public_profiles WHERE account_id = $1', [viewer]);
    await removeImages(media, [profile.avatar_key, ...rows.map((r) => r.image_key)]);
    return json({ ok: true });
  }
  if (a === 'blocks' && m === 'GET') {
    const { rows } = await pool.query(
      `SELECT pr.username, pr.display_name FROM blocks b JOIN public_profiles pr ON pr.account_id = b.blocked_id
        WHERE b.blocker_id = $1 ORDER BY b.created_at DESC`, [viewer]);
    return json({ blocks: rows });
  }
  if (a === 'profiles' && b && (m === 'POST' || m === 'DELETE') && (c === 'follow' || c === 'block')) {
    const other = (await findProfile(pool, viewer, b));
    if (other.mine) throw new Problem(400, 'That is your own profile.');
    const pair = [viewer, other.account_id];
    if (c === 'follow') {
      if (m === 'POST' && other.blocked) throw new Problem(400, 'Unblock this person first.');
      await pool.query(m === 'POST' ? 'INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM follows WHERE follower_id = $1 AND followed_id = $2', pair);
    } else if (m === 'POST') {
      // One statement, so a block never leaves a follow behind.
      await pool.query(
        `WITH gone AS (DELETE FROM follows WHERE (follower_id = $1 AND followed_id = $2) OR (follower_id = $2 AND followed_id = $1))
         INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, pair);
    } else await pool.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', pair);
    return json({ ok: true });
  }
  if (a === 'posts' && !b && m === 'POST') {
    const words = text(body.body, 2000, 'Posts');
    if (!words && !body.image) throw new Problem(400, 'Write something or add a photo.');
    const visibility = body.visibility === 'members' ? 'members' : 'public';
    await limit(pool, 'social_posts', 'author_id', viewer, 50, '1 day');
    const key = body.image ? await saveImage(media, body.image) : null;
    try {
      const { rows } = await pool.query(
        'INSERT INTO social_posts (author_id, body, image_key, visibility) VALUES ($1, $2, $3, $4) RETURNING id',
        [viewer, words, key, visibility]);
      return json({ id: rows[0].id }, 201);
    } catch (e) { await removeImages(media, [key]); throw e; }
  }
  if (a === 'posts' && b) {
    const p = await findPost(pool, viewer, b);
    if (!c && m === 'DELETE') {
      if (!p.mine) throw new Problem(403, 'You can only delete your own posts.');
      await pool.query('DELETE FROM social_posts WHERE id = $1', [b]);
      await removeImages(media, [p.image_key]);
      return json({ ok: true });
    }
    if (c === 'like' && (m === 'POST' || m === 'DELETE')) {
      await pool.query(m === 'POST' ? 'INSERT INTO social_likes (post_id, profile_id) VALUES ($1, $2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM social_likes WHERE post_id = $1 AND profile_id = $2', [b, viewer]);
      const { rows } = await pool.query('SELECT count(*)::int AS likes FROM social_likes WHERE post_id = $1', [b]);
      return json(rows[0]);
    }
    if (c === 'comments' && m === 'POST') {
      const words = text(body.body, 1000, 'Comments');
      if (!words) throw new Problem(400, 'Write a comment first.');
      await limit(pool, 'social_comments', 'author_id', viewer, 60, '1 hour');
      await pool.query('INSERT INTO social_comments (post_id, author_id, body) VALUES ($1, $2, $3)', [b, viewer, words]);
      return json({ ok: true }, 201);
    }
  }
  if (a === 'comments' && b && m === 'DELETE') {
    if (!UUID.test(b)) throw notFound();
    // The comment's writer or the post's owner can delete it.
    const { rowCount } = await pool.query(
      `DELETE FROM social_comments c USING social_posts p
        WHERE c.id = $1 AND p.id = c.post_id AND (c.author_id = $2 OR p.author_id = $2)`, [b, viewer]);
    if (!rowCount) throw notFound();
    return json({ ok: true });
  }
  if (a === 'reports' && m === 'POST') return report({ pool, viewer, body });
  throw new Problem(404, 'Not found.');
}

export async function handleSocial(req, deps) {
  try {
    return await route(req, deps);
  } catch (e) {
    if (e instanceof Problem) return json({ error: e.message }, e.status);
    if (e instanceof URIError) return json({ error: 'Not found.' }, 404);
    throw e;
  }
}

// Serves a photo only to people who may see the post or profile it belongs to.
export async function handleMedia(req, { getUser, pool, media }) {
  const key = new URL(req.url).pathname.split('/').pop();
  const missing = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  if (!UUID.test(key)) return missing();
  const visible = async (viewer) => (await pool.query(
    `SELECT 1 FROM (${POSTS} AND p.image_key = $2) x
      UNION ALL SELECT 1 FROM public_profiles WHERE avatar_key = $2 AND suspended_at IS NULL`, [viewer, key])).rows.length > 0;
  if (!await visible(null)) { // not public, so check who is asking
    const profile = await viewerProfile(pool, await getUser());
    if (!profile || profile.suspended_at || !await visible(profile.account_id)) return missing();
  }
  const data = await media.get(key, { type: 'arrayBuffer' });
  if (!data) return missing();
  return new Response(data, { headers: { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=300' } });
}

const attr = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// The light page behind shared links. Link previews see only what a signed-out visitor could see.
export async function handlePage(req, { pool }) {
  const url = new URL(req.url);
  const [, kind, id] = url.pathname.split('/');
  let title = 'Fresh community', about = 'Profiles and posts from people on Fresh Entertainment.', image = null, status = 200;
  try {
    if (kind === 'u') {
      const p = await findProfile(pool, null, decodeURIComponent(id ?? ''));
      title = `${p.display_name} (@${p.username}) on Fresh`;
      about = p.bio || `See ${p.display_name}’s posts on Fresh.`;
      image = mediaUrl(p.avatar_key);
    } else if (kind === 'p') {
      const p = await findPost(pool, null, id ?? '');
      title = `${p.display_name} on Fresh`;
      about = p.body.slice(0, 200) || 'See this photo on Fresh.';
      image = mediaUrl(p.image_key ?? p.avatar_key);
    }
  } catch (e) {
    if (!(e instanceof Problem) && !(e instanceof URIError)) throw e;
    if (kind === 'u') status = 404; // a members-only post still opens for members
  }
  const og = [['og:title', title], ['og:description', about], ['og:type', 'website'], ['og:url', url.origin + url.pathname],
    ...(image ? [['og:image', url.origin + image]] : [])].map(([p, v]) => `<meta property="${p}" content="${attr(v)}">`).join('\n');
  return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${attr(title)}</title>
<meta name="description" content="${attr(about)}">
${og}
<link rel="stylesheet" href="/community.css">
<script defer src="/community.js"></script>
</head>
<body>
<header class="top"><nav aria-label="Main"><a class="brand" href="/">Fresh</a><span id="nav"></span></nav></header>
<main id="main"><p class="quiet">Loading…</p></main>
<div id="toast" role="status"></div>
<noscript>Please turn on JavaScript to see this page.</noscript>
</body>
</html>`, { status, headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'private, no-store',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'self'",
  } });
}
