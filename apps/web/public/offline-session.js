// For a plugin's pages without a connection (docs/PLUGINS.md, "Offline page").
// It knows only what this browser already keeps and never holds a token.
const STORE = 'community-auth';
const PENDING = 'square-sign-out-pending';
const COOKIES = ['auth-session', 'user-role', 'last-page'];

/** The person this browser last showed as signed in: { id, name, managed }, or null. */
export function currentUser() {
  try {
    const { user, isAuthenticated } = JSON.parse(localStorage.getItem(STORE)).state;
    if (isAuthenticated !== true || typeof user?.id !== 'string' || !user.id) return null;
    return { id: user.id, name: typeof user.name === 'string' ? user.name : '', managed: user.profile?.managed === true };
  } catch {
    return null;
  }
}

/**
 * Signs an adult out on this device without a connection. The Core ends the
 * session on the server before its next request. Returns false, and changes
 * nothing, for a child profile or when the browser cannot remember the
 * sign-out. Afterwards load '/login' as a full page.
 */
export function signOut() {
  if (currentUser()?.managed) return false;
  try {
    localStorage.setItem(PENDING, '1');
    if (localStorage.getItem(PENDING) !== '1') return false;
    localStorage.removeItem(STORE);
  } catch {
    return false;
  }
  for (const name of COOKIES) document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT`;
  try {
    sessionStorage.clear();
  } catch {
    // Nothing kept, nothing to clear.
  }
  return true;
}
