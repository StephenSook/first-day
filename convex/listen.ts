import type { Step } from "../jobs/types";

/** Longest correction he can fit on a line of the notebook. */
export const MAX_WORDS = 200;

/** Ways people correct somebody without naming a thing: "other way up", "not like that". */
const CORRECTIONS = [
  "upside down",
  "wrong",
  "other way",
  "other end",
  "other side",
  "way round",
  "way up",
  "backwards",
  "back to front",
  "turn it",
  "turn that",
  "turn the",
  "flip",
  "not",
  "stop",
  "too much",
  "too many",
  "far too",
  "enough",
  "instead",
  "easy there",
  "careful",
  "take it",
  "take that",
  "take some",
  "take the",
  "get rid",
  "should be",
  "supposed to",
];

/**
 * Chat, a memory or a question about something else. It is still written down, because it is often
 * the best thing said all afternoon. He just does not change anything because of it.
 */
const CHAT = [
  /^(i )?(dont|do not) know\b/,
  /^(no idea|not sure)\b/,
  /\bused to\b/,
  /\bremind(s|ed)? (me|us)\b/,
  /\bremember\b/,
  /\b(my|your|our) (own )?(dad|dads|father|mother|mum|mom|granddad|grandad|grandfather|grandma|gran|nan|aunt|uncle|sister|brother|wife|husband|neighbou?r|knees?|back|tea)\b/,
  /^(did|has|shall|are|do) (we|you|your|i|those|these|they)\b/,
  /^have (we|you) (got|still)\b/,
  /^(what time|who|i wonder|i (do )?like|i love|look at (that|his) (nice|little|lovely))\b/,
  /^(is|isnt|whats) (that|it) (a|my|your|funny|little|empty)\b/,
  /\bwe (grew|had|bought)\b/,
  /\b(like|as) (that one|ours|mine)\b/,
  /\b(weather|knees?|hip) (is|at|for|are|hurts?|aches?|acting)\b/,
  /\b(any|no|be) (sound|talking)\b/,
  /^(oh |well )?(thats|its) (a|such a) (very )?(pretty|nice|lovely|beautiful|good)\b/,
  /^(oh |well )?i (do )?(like|love)\b/,
  /\b(could|would) do with (a|one|some)\b/,
  /^(oh )?listen to (that|the|this)\b/,
  /^where(d| did| do)? you (get|buy|find)\b/,
  /^(was|were) (it|that|this)\b/,
  /\b(we|weve|we have) got\b/,
  /\bthan (mine|ours|yours)\b/,
  /\benough for (me|us|everyone)\b/,
];

/**
 * The room they are sitting in, rather than the job on the screen. A sentence about one of these is
 * chat too, unless the step has the same thing in its picture: the fence starts with his coffee.
 */
const ROOM = [
  "kettle",
  "tea",
  "coffee",
  "biscuit",
  "biscuits",
  "dinner",
  "supper",
  "lunch",
  "glasses",
  "curtain",
  "curtains",
  "blind",
  "blinds",
  "fan",
  "remote",
  "volume",
  "telly",
  "tv",
  "commercial",
  "commercials",
  "advert",
  "adverts",
  "glare",
  "texting",
];

/** Corrections strong enough to act on even in the middle of chat, sarcasm included. */
const PLAINLY_WRONG = [
  /\b(upside down|wrong (end|way|side)|other (way|end) (up|round|around))\b/,
  /^(are|were) (you|we) \w+ing\b.* or /,
  /\b(forty|thirty|twenty|fifty|all my) years?\b.* (never|yet|new)\b/,
];

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The person's own words, unchanged apart from spaces, unprintable characters and length. */
export const tidy = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cf}]+/gu, (run) => (/\s/.test(run) ? " " : ""))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_WORDS)
    .trim();

/** Matches the start of a word, so "root" also hears "roots" and "water" hears "watering". */
const pointsAt = (step: Step, text: string) =>
  step.about.some((word) => ` ${text}`.includes(` ${word}`));

/**
 * Is this sentence about the mistake in front of them? It only decides whether he fixes it now
 * or asks which bit to change. Nobody is ever told that they were not understood.
 */
export function landsOn(step: Step, words: string): boolean {
  const text = plain(words);
  if (PLAINLY_WRONG.some((phrase) => phrase.test(text))) return true;
  if (CHAT.some((chat) => chat.test(text))) return false;
  const room = ROOM.filter((thing) => !pointsAt(step, thing));
  // A tea towel is kitchen kit, not a cup of tea.
  const said = ` ${text} `.replace(/ tea towels? /g, " towel ");
  if (room.some((thing) => said.includes(` ${thing} `))) return false;
  if (CORRECTIONS.some((phrase) => ` ${text} `.includes(` ${phrase} `))) return true;
  return pointsAt(step, text);
}

/**
 * True when the microphone has heard him say his own line, or most of it, in his order. Somebody
 * can answer him with his own words in another order ("The flour goes in first"), and that counts.
 */
export function sameWords(line: string, words: string): boolean {
  const his = plain(line).split(" ");
  const heard = plain(words).split(" ");
  // Each word comes at or after the last one, so a word heard twice still counts, but only once
  // towards most of his line.
  let at = 0;
  const places = new Set<number>();
  const inOrder = heard.every((word) => {
    at = his.indexOf(word, Math.max(0, at - 1)) + 1;
    places.add(at);
    return at > 0;
  });
  return inOrder && places.size > his.length / 2;
}
