import { getDatabase } from '@netlify/database';
import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { handleAccountData } from '../lib/account-data.mjs';

export const config = { path: '/api/account-data' };

export default async (req) => {
  if (req.method !== 'GET') {
    try { verifyRequestOrigin(req); } catch { return Response.json({ error: 'Wrong origin.' }, { status: 403 }); }
  }
  try {
    return await handleAccountData(req, { user: await getUser(), pool: getDatabase().pool });
  } catch (e) {
    console.error('account-data failed', e);
    return Response.json({ error: 'The server could not finish this. Please try again.' }, { status: 500 });
  }
};
