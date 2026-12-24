// Sign-in dialogs shared by the Fresh app and the community pages.
import { acceptInvite, login, recoverPassword, requestPasswordRecovery, signup, updateUser } from '@netlify/identity';

export function dialog(title, text, { fields = [], buttons }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.style.cssText = 'margin:auto;max-width:420px;width:calc(100% - 32px);padding:22px;border-radius:18px;border:1px solid var(--line2);background:var(--card);color:var(--text)';
    const form = document.createElement('form');
    form.method = 'dialog';
    const h = document.createElement('h2');
    h.textContent = title; h.style.cssText = 'font-size:1.1rem;margin:0 0 8px';
    const p = document.createElement('p');
    p.textContent = text; p.style.cssText = 'color:var(--text2);font-size:.88rem;line-height:1.6;margin:0 0 14px';
    form.append(h, p);
    for (const f of fields) {
      const wrap = document.createElement('div'); wrap.className = 'field';
      const label = document.createElement('label'); label.textContent = f.label; label.htmlFor = 'fc_' + f.name;
      const input = document.createElement(f.type === 'textarea' ? 'textarea' : 'input');
      Object.assign(input, { id: 'fc_' + f.name, name: f.name, required: true });
      if (f.type !== 'textarea') input.type = f.type;
      if (f.autocomplete) input.autocomplete = f.autocomplete;
      if (f.minLength) input.minLength = f.minLength;
      if (f.maxLength) input.maxLength = f.maxLength;
      wrap.append(label, input); form.append(wrap);
    }
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:14px';
    for (const [value, label, kind] of buttons) {
      const b = document.createElement('button');
      b.textContent = label; b.value = value; b.className = 'btn ' + (kind || '');
      if (!fields.length || kind !== 'btn-primary') b.formNoValidate = true;
      row.append(b);
    }
    form.append(row); d.append(form); document.body.append(d);
    d.addEventListener('close', () => {
      const values = Object.fromEntries(new FormData(form));
      d.remove();
      resolve({ action: d.returnValue || 'cancel', values });
    });
    d.showModal();
  });
}

const EMAIL = { name: 'email', label: 'Email', type: 'email', autocomplete: 'email' };
const newPassword = { name: 'password', label: 'New password (8 or more characters)', type: 'password', autocomplete: 'new-password', minLength: 8 };

export function authMessage(e) {
  if (e.status === 429) return 'Too many attempts. Wait 15 minutes, then try again.';
  if (/invalid_grant/.test(e.message)) return 'Wrong email or password, or the email is not confirmed yet.';
  return e.message || 'Something went wrong. Please try again.';
}

export async function askSignIn(say, done) {
  const { action, values } = await dialog('Sign in to Fresh', 'Use the same account in the Fresh app and the community.', {
    fields: [EMAIL, { name: 'password', label: 'Password', type: 'password', autocomplete: 'current-password' }],
    buttons: [['go', 'Sign in', 'btn-primary'], ['forgot', 'Forgot password'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action === 'forgot') return forgot(say);
  if (action !== 'go') return;
  try {
    await done(await login(values.email.trim(), values.password));
  } catch (e) { say(authMessage(e), 'error'); }
}

export async function askCreateAccount(say, done, name) {
  const { action, values } = await dialog('Create your Fresh account', 'We will email you a link to confirm your address.', {
    fields: [EMAIL, { ...newPassword, label: 'Password (8 or more characters)' }],
    buttons: [['go', 'Create account', 'btn-primary'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action !== 'go') return;
  try {
    const created = await signup(values.email.trim(), values.password, name && name !== 'Guest' ? { full_name: name } : {});
    if (!created.confirmedAt) return say('Check your email and open the link to finish.');
    // Creating an account does not always start a session, so sign in as well.
    await done(await login(values.email.trim(), values.password));
  } catch (e) { say(authMessage(e), 'error'); }
}

async function forgot(say) {
  const { action, values } = await dialog('Reset your password', 'We will email you a reset link.', {
    fields: [EMAIL], buttons: [['go', 'Send link', 'btn-primary'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action !== 'go') return;
  try { await requestPasswordRecovery(values.email.trim()); say('If that account exists, a reset link is on its way.'); }
  catch (e) { say(authMessage(e), 'error'); }
}

export async function choosePassword(say, result) {
  const { action, values } = await dialog('Choose a password', 'Set the password for your Fresh account.', {
    fields: [newPassword], buttons: [['go', 'Save password', 'btn-primary'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action !== 'go') return;
  if (result.type === 'invite') await acceptInvite(result.token, values.password);
  else if (result.user) await updateUser({ password: values.password });
  else await recoverPassword(result.token, values.password);
  say('Password saved');
}
