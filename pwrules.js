// Password rules shared by "Create account" and "Choose a new password": 8+ characters, letters plus a
// number or symbol, and not a common password or the email itself.
const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwertyuiop', 'qwerty123',
  '11111111', '00000000', 'iloveyou', 'abcd1234', 'abc12345', 'letmein1', 'welcome1', 'returnguards', 'returnguard', 'passw0rd']);

export function rules(pw, email = '') {
  const mail = String(email).toLowerCase();
  const local = mail.split('@')[0];
  const low = pw.toLowerCase();
  return {
    length: pw.length >= 8,
    mix: /[a-z]/i.test(pw) && /[^a-z]/i.test(pw),
    common: pw.length > 0 && !COMMON.has(low) && !/^(.)\1+$/.test(pw)
      && !(local.length >= 4 && low.includes(local)) && low !== mail,
  };
}

export const RULES_HTML = `<ul class="pw-rules" aria-live="polite">
  <li data-rule="length">At least 8 characters</li>
  <li data-rule="mix">Letters and at least one number or symbol</li>
  <li data-rule="common">Not a common password or your email</li>
</ul>`;

/** Ticks the rules inside `root`; true when all pass. */
export function showRules(root, pw, email) {
  const r = rules(pw, email);
  root.querySelectorAll('[data-rule]').forEach((li) => li.classList.toggle('ok', r[li.dataset.rule]));
  return Object.values(r).every(Boolean);
}
