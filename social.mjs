import { getStore } from '@netlify/blobs';
import { getDatabase } from '@netlify/database';
import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { handleMedia, handlePage, handleSocial } from '../lib/social.mjs';

export const config = { path: ['/api/social/*', '/social-media/*', '/community', '/community/*', '/u/*', '/p/*'] };

export default async (req, context) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try { verifyRequestOrigin(req); } catch { return Response.json({ error: 'Wrong origin.' }, { status: 403 }); }
  }
  try {
    const { pathname } = new URL(req.url);
    const { pool } = getDatabase();
    if (!pathname.startsWith('/api/') && !pathname.startsWith('/social-media/')) return await handlePage(req, { pool });
    // Preview sites get their own photo store, so testing never deletes real photos.
    const name = context.deploy?.context === 'production' ? 'social-media' : 'social-media-preview';
    const media = getStore({ name, consistency: 'strong' });
    if (pathname.startsWith('/social-media/')) return await handleMedia(req, { getUser, pool, media });
    return await handleSocial(req, { user: await getUser(), pool, media });
  } catch (e) {
    console.error('social failed', e);
    return Response.json({ error: 'The server could not finish this. Please try again.' }, { status: 500 });
  }
};
