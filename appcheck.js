// App Check: proves requests come from our own website, not from a script reusing the public Firebase config.
// The site key is public by design and only works on returnguards.com. Enforcement is switched on in the
// Firebase console later; until then a failed check doesn't block anything.
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-check.js';

const SITE_KEY = '6LfoPk4uAAAAANdOeM_CQ5OljbPjNmHoSFbR7mrk';

export function startAppCheck(app) {
  if (!/(^|\.)returnguards\.com$/.test(location.hostname)) return; // local testing: the key is locked to our domain
  try {
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(SITE_KEY), isTokenAutoRefreshEnabled: true });
  } catch (e) {
    console.warn('App Check unavailable', e);
  }
}
