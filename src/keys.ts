/** A visit is held by two keys. `token` can talk to him. `filmKey` can only watch the film. */
export type Keys = { token: string; filmKey: string };

const STORE = "first-day";
const SHAPE = /^#with=([A-Za-z0-9_-]{22,64})\.([A-Za-z0-9_-]{22,64})$/;

const make = (): Keys => ({ token: crypto.randomUUID(), filmKey: crypto.randomUUID() });

function save(keys: Keys) {
  try {
    localStorage.setItem(STORE, JSON.stringify(keys));
  } catch {
    // Private windows may refuse storage. The visit still works until the tab closes.
  }
  return keys;
}

/** Keys from a second-screen link, else the visit already open here, else a new one. */
export function loadKeys(): { keys: Keys; resumed: boolean } {
  const joined = SHAPE.exec(location.hash);
  if (joined) {
    history.replaceState(null, "", location.pathname);
    return { keys: save({ token: joined[1], filmKey: joined[2] }), resumed: true };
  }
  try {
    const kept = JSON.parse(localStorage.getItem(STORE) ?? "null") as Keys | null;
    if (kept?.token && kept.filmKey) return { keys: kept, resumed: true };
  } catch {
    // Unreadable storage is the same as none.
  }
  return { keys: save(make()), resumed: false };
}

export const newKeys = () => save(make());

// Both links keep their key after the "#", which browsers never send to a server.
export const joinLink = ({ token, filmKey }: Keys) =>
  `${location.origin}/#with=${token}.${filmKey}`;
export const filmLink = (filmKey: string) => `${location.origin}/film#${filmKey}`;
