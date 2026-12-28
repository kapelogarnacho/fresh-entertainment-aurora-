// The shared community: feed, public profiles, posts, reports. Built into public/community.js.
import { getUser, logout, refreshSession } from '@netlify/identity';
import { askCreateAccount, askSignIn, dialog } from './auth.mjs';

const main = document.getElementById('main');
let me = { signedIn: false, profile: null };
let screen = 0; // increases on every page change, so late replies are ignored

// Builds elements from data. Text is never treated as HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
function say(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
}

async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch('/api/social/' + path, {
      method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body),
    });
  } catch { throw new Error('No connection. Check your internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

// Runs a button's work once at a time and shows any problem.
const act = (work) => async (e) => {
  e.preventDefault();
  const b = e.currentTarget;
  const button = b.tagName === 'FORM' ? b.querySelector('[type=submit]') : b;
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { await work(e, b); } catch (err) { say(err.message); } finally { if (button) button.disabled = false; }
};

const go = (path) => { history.pushState(null, '', path); render(); };
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-in]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
addEventListener('popstate', render);
const link = (href, props, ...c) => h('a', { href, 'data-in': '', ...props }, ...c);

const face = (p, big) => (p.avatar
  ? h('img', { className: 'face' + (big ? ' big' : ''), src: p.avatar, alt: '' })
  : h('span', { className: 'face' + (big ? ' big' : ''), 'aria-hidden': 'true' }, [...p.display_name][0].toUpperCase()));

function when(iso) {
  const min = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h`;
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

async function share(path, title) {
  const url = location.origin + path;
  if (navigator.share) {
    try { await navigator.share({ title, url }); } catch (e) { if (e.name !== 'AbortError') throw e; }
    return;
  }
  try { await navigator.clipboard.writeText(url); say('Link copied'); }
  catch { prompt('Copy this link', url); }
}

// Returns true when the person has a profile; otherwise guides them to one.
function ready() {
  if (me.profile && !me.suspended) return true;
  if (me.suspended) say('Your public profile is suspended.');
  else if (me.signedIn) go('/community/profile');
  else askSignIn(say, signedIn);
  return false;
}
async function signedIn() { await loadMe(); render(); }
async function loadMe() { me = await api('me'); nav(); }

function nav() {
  document.getElementById('nav').replaceChildren(
    link('/community', {}, 'Community'), link('/community/people', {}, 'People'),
    ...(me.admin ? [link('/community/reports', {}, 'Reports')] : []),
    me.profile ? link('/u/' + me.profile.username, {}, 'My profile')
      : me.signedIn ? link('/community/profile', {}, 'My profile')
        : h('button', { className: 'plain', onclick: () => askSignIn(say, signedIn) }, 'Sign in'));
}

async function askReport(type, id) {
  if (!ready()) return;
  const { action, values } = await dialog('Report', 'A moderator will review this. The person will not be told who reported them.', {
    fields: [{ name: 'reason', label: 'What is wrong?', type: 'textarea', maxLength: 500 }],
    buttons: [['go', 'Send report', 'btn-primary'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action !== 'go') return;
  await api('reports', 'POST', { type, id, reason: values.reason });
  say('Report sent. Thank you.');
}

const confirmed = async (title, text, yes) =>
  (await dialog(title, text, { buttons: [['go', yes, 'btn-danger'], ['cancel', 'Cancel', 'btn-ghost']] })).action === 'go';

// ---------- photos ----------
// Shrinks the photo and re-saves it, which also removes the location stored inside it.
async function photo(file, max, square) {
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('This photo type is not supported. Try a JPEG or PNG.'); }
  const side = Math.min(img.width, img.height);
  const [sw, sh] = square ? [side, side] : [img.width, img.height];
  const scale = Math.min(1, max / Math.max(sw, sh));
  const canvas = h('canvas', { width: Math.max(1, Math.round(sw * scale)), height: Math.max(1, Math.round(sh * scale)) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
  img.close();
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  const data = await new Promise((r, no) => {
    const f = new FileReader(); f.onload = () => r(f.result); f.onerror = no; f.readAsDataURL(blob);
  });
  return { base64: data.split(',')[1], preview: URL.createObjectURL(blob) };
}

function photoPicker(label, max, square, start) {
  let picked;
  const view = h('div', { className: 'preview' });
  const input = h('input', { type: 'file', accept: 'image/*', className: 'hidden-input', onchange: async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    try { picked = await photo(f, max, square); show(picked.preview); } catch (e) { say(e.message); }
  } });
  const show = (src) => view.replaceChildren(...(src ? [
    h('img', { src, alt: 'Selected photo', className: square ? 'face big' : '' }),
    h('button', { type: 'button', className: 'plain', onclick: () => { picked = null; show(); } }, 'Remove photo')] : []));
  show(start);
  // value(): undefined = unchanged, null = removed, text = new photo
  return { el: h('div', {}, h('label', { className: 'btn' }, input, label), view),
    value: () => (picked ? picked.base64 : picked) };
}

// ---------- posts ----------
function postCard(p, alone) {
  const like = h('button', { className: 'plain', 'aria-pressed': String(p.liked), onclick: act(async () => {
    if (!ready()) return;
    const { likes } = await api(`posts/${p.id}/like`, p.liked ? 'DELETE' : 'POST');
    p.liked = !p.liked; p.likes = likes;
    like.textContent = likeText(p); like.setAttribute('aria-pressed', String(p.liked));
  }) }, likeText(p));
  const card = h('article', { className: 'card' },
    h('div', { className: 'who' }, link('/u/' + p.username, { className: 'person' }, face(p), h('span', {}, h('b', {}, p.display_name), h('small', {}, '@' + p.username))),
      link('/p/' + p.id, { className: 'quiet' }, when(p.created_at))),
    p.body && h('p', { className: 'words' }, p.body),
    p.image && h('img', { className: 'photo', src: p.image, alt: `Photo shared by ${p.display_name}`, loading: 'lazy' }),
    p.visibility === 'members' && h('p', { className: 'quiet' }, 'Members only'),
    h('div', { className: 'actions' }, like,
      !alone && link('/p/' + p.id, {}, `${p.comments} ${p.comments === 1 ? 'comment' : 'comments'}`),
      h('button', { className: 'plain', onclick: act(() => share('/p/' + p.id, `${p.display_name} on Fresh`)) }, 'Share'),
      p.mine ? h('button', { className: 'plain', onclick: act(async () => {
        if (!await confirmed('Delete this post?', 'Its comments and likes will be deleted too.', 'Delete post')) return;
        await api('posts/' + p.id, 'DELETE');
        say('Post deleted');
        alone ? go('/u/' + p.username) : card.remove();
      }) }, 'Delete')
        : h('button', { className: 'plain', onclick: act(() => askReport('post', p.id)) }, 'Report')));
  return card;
}
const likeText = (p) => `${p.liked ? '♥' : '♡'} ${p.likes} ${p.likes === 1 ? 'like' : 'likes'}`;

function postList(path, empty) {
  const box = h('div', {});
  const more = h('button', { className: 'btn', hidden: true, onclick: act(() => load()) }, 'Show more');
  let next = null;
  async function load() {
    const r = await api(path + (next ? (path.includes('?') ? '&' : '?') + 'before=' + next : ''));
    box.append(...r.posts.map((p) => postCard(p)));
    if (!box.children.length) box.append(h('p', { className: 'quiet' }, empty));
    next = r.next; more.hidden = !next;
  }
  return { el: h('div', {}, box, more), load };
}

function composer() {
  const words = h('textarea', { id: 'words', maxLength: 2000, rows: 3, placeholder: 'Share something…' });
  const pic = photoPicker('Add photo', 1600);
  const who = h('select', { id: 'whoSees' }, h('option', { value: 'public' }, 'Anyone, even without an account'), h('option', { value: 'members' }, 'Fresh members only'));
  return h('form', { className: 'card', onsubmit: act(async () => {
    await api('posts', 'POST', { body: words.value, image: pic.value() || undefined, visibility: who.value });
    say('Posted');
    render();
  }) },
  h('label', { htmlFor: 'words' }, 'New post'), words, pic.el,
  h('div', { className: 'row' }, h('label', { htmlFor: 'whoSees' }, 'Who can see it'), who, h('button', { type: 'submit', className: 'btn btn-primary' }, 'Post')));
}

// ---------- screens ----------
const invite = () => h('section', { className: 'card' },
  h('h2', {}, me.signedIn ? 'Create your public profile' : 'Join the Fresh community'),
  h('p', {}, 'Get your own link, share posts and photos, and follow people. For adults aged 18 and over.'),
  h('div', { className: 'row' }, me.signedIn ? link('/community/profile', { className: 'btn btn-primary' }, 'Create profile') : [
    h('button', { className: 'btn btn-primary', onclick: () => askCreateAccount(say, signedIn) }, 'Create account'),
    h('button', { className: 'btn', onclick: () => askSignIn(say, signedIn) }, 'Sign in')]));

async function feed() {
  const following = new URLSearchParams(location.search).get('show') === 'following' && me.profile;
  const posts = postList(following ? 'feed?scope=following' : 'feed', following ? 'Nothing here yet. Follow people to see their posts.' : 'No posts yet. Be the first to share something.');
  await posts.load();
  return [h('h1', {}, 'Community'), me.profile ? composer() : invite(),
    me.profile && h('div', { className: 'tabs' },
      link('/community', { 'aria-current': following ? null : 'page' }, 'Everyone'),
      link('/community?show=following', { 'aria-current': following ? 'page' : null }, 'Following')), posts.el];
}

async function profile(username) {
  const { profile: p } = await api('profiles/' + encodeURIComponent(username));
  document.title = `${p.display_name} (@${p.username}) on Fresh`;
  const url = `profiles/${p.username}`;
  const posts = postList(url + '/posts', 'No posts to show yet.');
  if (!p.blocked) await posts.load();
  const toggle = (what, on) => act(async () => { if (!ready()) return; await api(`${url}/${what}`, on ? 'DELETE' : 'POST'); render(); });
  return [h('section', { className: 'card profile' }, face(p, true), h('h1', {}, p.display_name), h('p', { className: 'quiet' }, '@' + p.username),
    p.bio && h('p', { className: 'words' }, p.bio),
    h('p', {}, h('b', {}, p.followers), p.followers === 1 ? ' follower · ' : ' followers · ', h('b', {}, p.following), ' following'),
    h('div', { className: 'row' },
      p.mine ? link('/community/profile', { className: 'btn' }, 'Edit profile')
        : p.blocked ? h('button', { className: 'btn', onclick: toggle('block', true) }, 'Unblock')
          : h('button', { className: 'btn' + (p.followed ? '' : ' btn-primary'), onclick: toggle('follow', p.followed) }, p.followed ? 'Unfollow' : 'Follow'),
      h('button', { className: 'btn' + (p.mine ? ' btn-primary' : ''), onclick: act(() => share('/u/' + p.username, `${p.display_name} on Fresh`)) }, 'Share profile')),
    !p.mine && h('div', { className: 'actions' },
      h('button', { className: 'plain', onclick: act(() => askReport('profile', p.username)) }, 'Report'),
      !p.blocked && h('button', { className: 'plain', onclick: act(async () => {
        if (!ready()) return;
        if (!await confirmed(`Block @${p.username}?`, 'You will not see each other’s posts, comments or profile while signed in. They can still open public posts if they sign out.', 'Block')) return;
        await api(url + '/block', 'POST'); render();
      }) }, 'Block'))),
  p.blocked ? h('p', { className: 'quiet' }, 'You blocked this person.') : posts.el];
}

async function post(id) {
  let p;
  try { ({ post: p } = await api('posts/' + encodeURIComponent(id))); }
  catch (e) {
    if (me.profile) throw e;
    return [h('h1', {}, 'This post is not public'), h('p', {}, 'It may be for Fresh members only, or it may have been removed.'), invite()];
  }
  const { comments } = await api(`posts/${id}/comments`);
  const input = h('textarea', { id: 'comment', rows: 2, maxLength: 1000, required: true });
  return [postCard(p, true), h('h2', {}, 'Comments'),
    comments.length ? comments.map((c) => h('div', { className: 'comment' }, face(c), h('div', {},
      h('div', {}, link('/u/' + c.username, {}, h('b', {}, c.display_name)), h('span', { className: 'quiet' }, ' ' + when(c.created_at))),
      h('p', { className: 'words' }, c.body),
      h('div', { className: 'actions' },
        (c.mine || c.on_mine) && h('button', { className: 'plain', onclick: act(async () => { await api('comments/' + c.id, 'DELETE'); render(); }) }, 'Delete'),
        !c.mine && h('button', { className: 'plain', onclick: act(() => askReport('comment', c.id)) }, 'Report')))))
      : h('p', { className: 'quiet' }, 'No comments yet.'),
    me.profile ? h('form', { className: 'card', onsubmit: act(async () => { await api(`posts/${id}/comments`, 'POST', { body: input.value }); render(); }) },
      h('label', { htmlFor: 'comment' }, 'Add a comment'), input, h('button', { type: 'submit', className: 'btn btn-primary' }, 'Comment')) : invite()];
}

async function people() {
  const q = new URLSearchParams(location.search).get('q') ?? '';
  const { profiles } = await api('profiles?q=' + encodeURIComponent(q));
  const input = h('input', { id: 'q', type: 'search', value: q, maxLength: 50 });
  return [h('h1', {}, 'People'),
    h('form', { className: 'row', onsubmit: (e) => { e.preventDefault(); go('/community/people?q=' + encodeURIComponent(input.value)); } },
      h('label', { htmlFor: 'q' }, 'Name or username'), input, h('button', { type: 'submit', className: 'btn' }, 'Search')),
    profiles.length ? profiles.map((p) => link('/u/' + p.username, { className: 'card person' }, face(p),
      h('span', {}, h('b', {}, p.display_name), h('small', {}, '@' + p.username), p.bio && h('small', {}, p.bio)))) : h('p', { className: 'quiet' }, 'Nobody found.')];
}

async function editProfile() {
  if (!me.signedIn) return [invite()];
  const p = me.profile;
  let draft = {};
  if (!p) try { draft = JSON.parse(localStorage.getItem('fe_user')) ?? {}; } catch { /* no app profile here */ }
  const known = draft.username && draft.username !== 'guest';
  const name = h('input', { id: 'name', required: true, maxLength: 50, value: p?.display_name ?? (known ? draft.name : '') ?? '' });
  const username = h('input', { id: 'username', required: true, maxLength: 20, pattern: '[A-Za-z0-9_]{3,20}', title: '3 to 20 letters, numbers or underscores', autocapitalize: 'none', value: p?.username ?? (known ? draft.username : '') });
  const bio = h('textarea', { id: 'bio', rows: 3, maxLength: 300, value: p?.bio ?? '' });
  const pic = photoPicker('Choose profile photo', 400, true, p?.avatar);
  const adult = h('input', { type: 'checkbox', required: true });
  const blocked = p && !me.suspended ? (await api('blocks')).blocks : [];
  return [h('h1', {}, p ? 'Edit profile' : 'Create your public profile'),
    !me.confirmed && h('p', { className: 'card' }, 'Open the confirmation link in your email before creating a profile.'),
    h('form', { className: 'card', onsubmit: act(async () => {
      const r = await api('me/profile', 'PUT', { display_name: name.value, username: username.value, bio: bio.value, avatar: pic.value(), adult: adult.checked });
      await loadMe();
      say(p ? 'Profile saved' : 'Your profile is live. Share your link!');
      go('/u/' + r.username);
    }) },
    h('p', {}, 'Anyone with your link can see your name, username, photo and bio.'),
    pic.el,
    h('label', { htmlFor: 'name' }, 'Name'), name,
    h('label', { htmlFor: 'username' }, 'Username'), username,
    h('p', { className: 'quiet' }, `Your link: ${location.host}/u/username.`, p ? ' Changing your username breaks links you already shared.' : ''),
    h('label', { htmlFor: 'bio' }, 'Bio (optional)'), bio,
    !p && h('label', { className: 'check' }, adult, 'I am 18 or older, and I will only share photos I have the right to share.'),
    h('button', { type: 'submit', className: 'btn btn-primary' }, p ? 'Save profile' : 'Create profile')),
    blocked.length > 0 && h('section', { className: 'card' }, h('h2', {}, 'Blocked people'), blocked.map((b) => link('/u/' + b.username, { className: 'person' }, `${b.display_name} (@${b.username})`))),
    h('div', { className: 'row' },
      h('button', { className: 'btn', onclick: act(async () => { await logout(); await loadMe(); go('/community'); }) }, 'Sign out'),
      p && !me.suspended && h('button', { className: 'btn btn-danger', onclick: act(async () => {
        if (!await confirmed('Delete your public profile?', 'This permanently deletes your profile, posts, photos, comments and follows. Your Fresh account and private data stay.', 'Delete profile')) return;
        await api('me/profile', 'DELETE'); await loadMe(); say('Profile deleted'); go('/community');
      }) }, 'Delete public profile'))];
}

async function reports() {
  const { reports: list } = await api('admin/reports');
  const button = (r, action, label, kind = '') => h('button', { className: 'btn ' + kind, onclick: act(async () => { await api('admin/reports/' + r.id, 'POST', { action }); say('Done'); render(); }) }, label);
  return [h('h1', {}, 'Reports to review'), list.length ? list.map((r) => h('section', { className: 'card' },
    h('p', { className: 'quiet' }, `${r.target_type} by @${r.author ?? 'deleted'} · reported by @${r.reporter ?? 'deleted'} · ${when(r.created_at)}`),
    h('p', { className: 'words' }, r.target_text), h('p', {}, h('b', {}, 'Reason: '), r.reason),
    h('div', { className: 'row' }, r.target_type === 'post' && link('/p/' + r.target_id, { className: 'btn' }, 'View post'),
      r.target_type !== 'profile' && button(r, 'remove', 'Remove ' + r.target_type, 'btn-danger'),
      r.author && button(r, 'suspend', 'Suspend person', 'btn-danger'), button(r, 'dismiss', 'Keep it')))) : h('p', { className: 'quiet' }, 'Nothing to review.')];
}

async function render() {
  const mine = ++screen;
  const [, a, b] = location.pathname.split('/');
  document.title = 'Fresh community';
  let content;
  try {
    content = await (a === 'u' ? profile(decodeURIComponent(b ?? '')) : a === 'p' ? post(b ?? '')
      : b === 'people' ? people() : b === 'profile' ? editProfile() : b === 'reports' ? reports() : feed());
  } catch (e) {
    content = [h('h1', {}, 'Not available'), h('p', {}, e.message), link('/community', { className: 'btn' }, 'Go to community')];
  }
  if (mine !== screen) return;
  main.replaceChildren(...content.flat().filter(Boolean));
  scrollTo(0, 0);
}

(async () => {
try { if (await getUser()) await refreshSession(); } catch { /* continue signed out */ }
try { await loadMe(); } catch (e) { nav(); say(e.message); }
render();
})();
