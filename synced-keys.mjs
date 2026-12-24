// Browser storage keys that are saved to the account.
// Left out on purpose: the Pixora vault, Fresh Mail, and per-device settings and consent.
export const SYNCED_KEYS = [
  'user', 'theme', 'posts', 'pix', 'stories', 'shorts', 'notifs', 'convos', 'directory',
  'following', 'followers', 'progress', 'achievements', 'achieve', 'guide', 'feed_prefs',
  'notes', 'reminders', 'events', 'dates', 'contacts', 'tables', 'todos', 'alarms_v1',
  'aura_rules', 'aura_settings', 'aura_log', 'selfhelp_v1', 'biz_tools_v1', 'pixoraGallery',
  'finance_v1', 'tradeSim_v2', 'stream_v1', 'workforce_v1', 'freecom',
  'cart', 'addresses', 'market_orders',
].map((k) => 'fe_' + k);
