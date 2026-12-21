import { recall, remember } from "./store";

/** A visit is held by two keys. `token` can talk to him. `filmKey` can only watch the film. */
export type Keys = { token: string; filmKey: string };

const STORE = "first-day";
const SHAPE = /^#with=([A-Za-z0-9_-]{22,64})\.([A-Za-z0-9_-]{22,64})$/;

const make = (): Keys => ({ token: crypto.randomUUID(), filmKey: crypto.randomUUID() });

function save(keys: Keys) {
  remember(STORE, JSON.stringify(keys));
  remember(STORE, JSON.stringify(keys), "sessionStorage");
  return keys;
}

type Held = {
  keys: Keys;
  /** The visit may already have started, here or on another screen. */
  resumed: boolean;
  /** This screen came in through a second-screen link, so another one is already talking. */
  joined: boolean;
};

/** Keys from a second-screen link, else this tab's visit, else the last one here, else new. */
export function loadKeys(): Held {
  const joined = SHAPE.exec(location.hash);
  if (joined) {
    history.replaceState(null, "", location.pathname);
    return { keys: save({ token: joined[1], filmKey: joined[2] }), resumed: true, joined: true };
  }
  try {
    const kept = JSON.parse(
      recall(STORE, "sessionStorage") ?? recall(STORE) ?? "null",
    ) as Keys | null;
    if (kept?.token && kept.filmKey) return { keys: kept, resumed: true, joined: false };
  } catch {
    // Unreadable storage is the same as none.
  }
  return { keys: save(make()), resumed: false, joined: false };
}

export const newKeys = () => save(make());

// Both links keep their key after the "#", which browsers never send to a server.
export const joinLink = ({ token, filmKey }: Keys) =>
  `${location.origin}/#with=${token}.${filmKey}`;
export const filmLink = (filmKey: string) => `${location.origin}/film#${filmKey}`;
