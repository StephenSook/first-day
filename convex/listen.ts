import type { Step } from "../jobs/types";

/** Longest correction he can fit on a line of the notebook. */
export const MAX_WORDS = 200;

/**
 * How he hears a sentence: the word lists below decide most at once. When they miss, the backend
 * asks this model on AssemblyAI's LLM Gateway (`hear` in convex/visits.ts), and the lists decide
 * again if it can't answer.
 */
export const HEARING_MODEL = "claude-haiku-4-5-20251001";

/**
 * The question for AssemblyAI's LLM Gateway about one sentence: does it correct him on this step?
 * The verdicts in `tests/convex/hearing.fixture.json` came from these exact words, so a change here
 * means asking again with `scripts/hearing.mjs`.
 */
export function hearingRequest(task: string, step: Step, words: string) {
  return {
    model: HEARING_MODEL,
    max_tokens: 3,
    temperature: 0,
    messages: [
      {
        role: "system",
        content:
          "You decide whether a sentence said out loud in a living room is somebody correcting a cartoon beginner on a screen. Answer with one word: yes or no.",
      },
      {
        role: "user",
        content:
          `The beginner is learning this job: ${task}.\n` +
          `What he is doing wrong right now: ${step.seen}\n` +
          `What doing it right looks like: ${step.fixed}\n` +
          `Somebody in the room just said: "${words}"\n` +
          "Is this person telling him he has this step wrong, or how to do it right? " +
          "Chat about other things, memories, the room, questions about something else or praise is no. Answer yes or no.",
      },
    ],
  };
}

/** The gateway's one word as a verdict, or undefined when it said something else. */
export function verdictOf(reply: unknown): boolean | undefined {
  const said = (reply as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]
    ?.message?.content;
  if (typeof said !== "string") return undefined;
  // Only the whole word counts: "Yesterday" is not a yes and "Not sure" is not a no.
  const word = said.trim().toLowerCase().replace(/[.!]$/, "");
  return word === "yes" ? true : word === "no" ? false : undefined;
}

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
  // A tap is the step's own answer. A family's job gets its taps from the writer, and its word
  // lists may not catch them, so a whole tap always counts.
  if (step.taps.some((tap) => plain(tap) === text)) return true;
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
