import { isJob } from "../jobs";
import { isMade } from "../jobs/made";
import { forgetItem, recall, remember } from "./store";

/** A visit is held by two keys. `token` can talk to him. `filmKey` can only watch the film. */
export type Keys = { token: string; filmKey: string };

const STORE = "first-day";
const SHAPE = /^#with=([A-Za-z0-9_-]{22,64})\.([A-Za-z0-9_-]{22,64})$/;

const make = (): Keys => ({ token: crypto.randomUUID(), filmKey: crypto.randomUUID() });

/** Sets, or with nothing clears, this tab's keys on the history entry, keeping anything else. */
function onEntry(kept?: string) {
  const state: Record<string, unknown> =
    history.state && typeof history.state === "object" ? { ...history.state } : {};
  if (kept === undefined) {
    if (!(STORE in state)) return;
    delete state[STORE];
  } else state[STORE] = kept;
  history.replaceState(Object.keys(state).length ? state : null, "");
}

/** A reload belongs to this tab, even if another tab has since started over. */
function keepInTab(kept: string) {
  remember(STORE, kept, "sessionStorage");
  // If the browser refused the write, keep the keys on this history entry, out of the URL.
  onEntry(recall(STORE, "sessionStorage") === kept ? undefined : kept);
}

/**
 * Remembers the keys, with the job once somebody has picked one. Only this tab's copy says it
 * joined through a link: a new tab opened later is a screen of its own.
 */
function save(keys: Keys, job?: string, joined = false, thisTabOnly = false) {
  if (!thisTabOnly) remember(STORE, JSON.stringify({ ...keys, job }));
  keepInTab(JSON.stringify({ ...keys, job, joined }));
  return keys;
}

type Held = {
  keys: Keys;
  /** The job picked on this screen. Once the visit has started, the visit's own job counts. */
  job?: string;
  /** The visit may already have started, here or on another screen. */
  resumed: boolean;
  /** This screen came in through a second-screen link, so another one is already talking. */
  joined: boolean;
};

/** "?job=bread" skips the first screen. It is read once and taken off the address. */
function jobAsked() {
  const query = new URLSearchParams(location.search);
  const job = query.get("job");
  if (job === null) return undefined;
  query.delete("job");
  const rest = query.toString();
  history.replaceState(history.state, "", location.pathname + (rest && `?${rest}`) + location.hash);
  return isJob(job) ? job : undefined;
}

/** Keys from a second-screen link, else this tab's visit, else the last one here, else new. */
export function loadKeys(): Held {
  const asked = jobAsked();
  const joined = SHAPE.exec(location.hash);
  if (joined) {
    history.replaceState(history.state, "", location.pathname);
    const keys = save({ token: joined[1], filmKey: joined[2] }, undefined, true);
    return { keys, resumed: true, joined: true };
  }
  try {
    const tab: string | null = history.state?.[STORE] ?? recall(STORE, "sessionStorage");
    const saved = tab ?? recall(STORE);
    const kept = JSON.parse(saved ?? "null") as (Keys & { job?: unknown; joined?: boolean }) | null;
    const job =
      typeof kept?.job === "string" && (isJob(kept.job) || isMade(kept.job)) ? kept.job : undefined;
    // Asking for another job in the address starts a new visit of that job.
    if (kept?.token && kept.filmKey && (!asked || asked === job)) {
      // The browser's shared copy is pinned to this tab without anything only a tab may say.
      if (!tab) keepInTab(JSON.stringify({ token: kept.token, filmKey: kept.filmKey, job }));
      return {
        keys: { token: kept.token, filmKey: kept.filmKey },
        job,
        resumed: true,
        // Only this tab's own copy can say it joined through a link.
        joined: tab !== null && kept.joined === true,
      };
    }
  } catch {
    // Unreadable storage is the same as none.
  }
  return { keys: save(make(), asked), job: asked, resumed: false, joined: false };
}

/** The browser stops keeping an erased visit's keys, unless another visit has taken their place. */
export function forget(token: string) {
  try {
    if ((JSON.parse(recall(STORE) ?? "null") as Keys | null)?.token === token) forgetItem(STORE);
  } catch {
    // Unreadable storage is the same as none.
  }
}

/** New keys. Kept for this tab only until a job is picked, if `thisTabOnly`. */
export const newKeys = (thisTabOnly = false) => save(make(), undefined, false, thisTabOnly);

/** Remembers the job picked on the first screen, so a reload keeps it. */
export const keepJob = (keys: Keys, job: string) => void save(keys, job);

// Both links keep their key after the "#", which browsers never send to a server.
export const joinLink = ({ token, filmKey }: Keys) =>
  `${location.origin}/#with=${token}.${filmKey}`;
export const filmLink = (filmKey: string) => `${location.origin}/film#${filmKey}`;
