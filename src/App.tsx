import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import { api } from "../convex/_generated/api";
import { ERASED } from "../convex/text";
import type { Job } from "../jobs/types";
import { pictureFile, usePlayable, voiceFile, type Line } from "./assets";
import { glide } from "./calm";
import { Choose } from "./Choose";
import { Teach } from "./Teach";
import { forgetJobs, useJob } from "./useJob";
import { CopyLink } from "./CopyLink";
import { Film } from "./Film";
import { fly, land } from "./fly";
import { Icon } from "./Icon";
import { filmLink, forget, joinLink, keepJob, loadKeys, newKeys, type Keys } from "./keys";
import { Notebook } from "./Notebook";
import { comeBack } from "./scene";
import { EraseAll } from "./EraseAll";
import { reportError } from "./report";
import { SecondScreen } from "./SecondScreen";
import { Stage } from "./Stage";
import { Tell } from "./Tell";
import { TextFilm } from "./TextFilm";
import { useEars } from "./useEars";
import { useVisit, type How, type Visit } from "./useVisit";
import { useVoice } from "./voice";
import { landsOn, sameWords, tidy } from "../convex/listen";

/** Things he says on every step. His lines for one step are in the job. */
const SAYS = {
  write: "Right, let me write that down.",
  look: "Let me have another look.",
  which: "Got that. So which bit do I change?",
};

/** He stands still this long while he writes. */
const WRITING = 1300;

/** Its own file, so the Hedra ledger only loads for somebody who opens the page. */
const MadePage = lazy(() => import("./Made").then(({ MadePage }) => ({ default: MadePage })));

export function App() {
  if (location.pathname.startsWith("/made")) {
    return (
      <Suspense fallback={<main className="made" aria-busy="true" />}>
        <MadePage />
      </Suspense>
    );
  }
  return location.pathname.startsWith("/film") ? <FilmPage /> : <VisitPage />;
}

function VisitPage() {
  const [{ keys, job, resumed, joined }, setHeld] = useState(loadKeys);
  const carry = useMutation(api.work.carry);
  // The visit on screen now. Only it can start over: a late answer from a visit already left
  // (after Start again or erasing) must not throw away the new one. Set at the moment of starting
  // over, so two answers arriving together start over once.
  const onScreen = useRef(keys.token);
  return (
    <Visiting
      key={keys.token}
      keys={keys}
      picked={job}
      resumed={resumed}
      joined={joined}
      onPick={(job) => {
        keepJob(keys, job);
        setHeld((held) => ({ ...held, job }));
      }}
      onStartAgain={(from, gone) => {
        // Erased keys are no use to any tab, so the browser stops keeping them.
        if (gone) {
          forget(from);
          forgetJobs();
        }
        if (from !== onScreen.current) return;
        // After an erase this tab starts over by itself, so another tab's saved visit stays
        // saved for this browser until somebody here picks a job.
        const fresh = newKeys(gone);
        onScreen.current = fresh.token;
        // A job of their own goes with them to the new visit, unless they erased it. Only the
        // screen that started the visit hands it on, not one that joined through the link.
        if (!gone && !joined) carry({ from, to: fresh.token }).catch(reportError);
        setHeld({ keys: fresh, resumed: false, joined: false });
      }}
    />
  );
}

type VisitingProps = {
  keys: Keys;
  picked?: string;
  resumed: boolean;
  joined: boolean;
  onPick: (job: string) => void;
  /** Starts a new visit, if `from` is still the visit on screen. */
  /** `gone` says the visit was erased, so this screen starts over by itself. */
  onStartAgain: (from: string, gone?: boolean) => void;
};

function Visiting({ keys, picked, resumed, joined, onPick, onStartAgain }: VisitingProps) {
  const visit = useVisit(keys, resumed, picked);
  const job = usePlayable(useJob(visit.now && visit.now.job));
  // Keys with no visit behind them may be keys of an erased visit (erased on another screen, or
  // after a long time). Such a screen would wait for ever, or take a first answer the server then
  // refuses, so it starts a new visit instead. Kept keys wait for the answer before showing anything.
  const gone = useQuery(api.visits.erased, visit.missing ? keys : "skip");
  useEffect(() => {
    if (visit.missing && gone) onStartAgain(keys.token, true);
  }, [visit.missing, gone, keys.token, onStartAgain]);
  if (visit.now === undefined || (visit.missing && (gone || (resumed && gone === undefined))))
    return <main className="world" aria-busy="true" />;
  // An early link can arrive before the first write. Keep listening for the other screen's job.
  if (visit.now === null && joined)
    return (
      <main className="world">
        <header>
          <p className="mark">First Day</p>
          <h1>Waiting for the other screen to start.</h1>
          <nav>
            <button className="quiet" onClick={() => onStartAgain(keys.token)}>
              <Icon name="again" />
              <span>Start again</span>
            </button>
          </nav>
        </header>
      </main>
    );
  if (visit.now === null || job === null)
    return <Front token={keys.token} onPick={onPick} onAnother={() => onStartAgain(keys.token)} />;
  if (!job) return <main className="world" aria-busy="true" />;
  // Two tabs can pick different jobs for one visit. The visit keeps the first, and this screen
  // starts over from it, so no clip from the other job is left playing.
  return (
    <Moment
      key={visit.now.job}
      job={job}
      keys={keys}
      {...visit}
      now={visit.now}
      joined={joined}
      onStartAgain={() => onStartAgain(keys.token)}
      onGone={() => onStartAgain(keys.token, true)}
    />
  );
}

type FrontProps = { token: string; onPick: (job: string) => void; onAnother: () => void };

/** The first screen. Picking a job starts the visit. */
function Front({ token, onPick, onAnother }: FrontProps) {
  return (
    <div className="world front">
      <header>
        <p className="mark">First Day</p>
        <h1>He's new. Tell him what he gets wrong.</h1>
      </header>
      <main>
        <Choose onPick={onPick} />
        <Teach token={token} onPick={onPick} onAnother={onAnother} />
        <About />
      </main>
    </div>
  );
}

type MomentProps = Omit<ReturnType<typeof useVisit>, "now"> & {
  job: Job;
  now: Visit;
  keys: Keys;
  joined: boolean;
  onStartAgain: () => void;
  /** The server refused this visit's keys because it was erased. */
  onGone: () => void;
};

function Moment({ job, now, keys, joined, onStartAgain, onGone, ...visit }: MomentProps) {
  const { step, phase, asides, notes, teacher } = now;
  const { tell, hear, letHim, next, open, sign, erase } = visit;
  const [trouble, setTrouble] = useState<string>();
  const [pairing, setPairing] = useState(false);
  const [late, setLate] = useState<string>();
  /** What is in the box, the step it is about, and whether somebody typed it. */
  const [draft, setDraft] = useState({ step: 0, words: "", typed: false });
  const words = draft.step === step ? draft.words : "";
  const setWords = (words: string, typed = false) => setDraft({ step, words, typed });
  /** Typed words stay as they are: the microphone leaves the box alone until they are sent. */
  const typing = draft.step === step && draft.typed && tidy(draft.words) !== "";
  /** The step the sentence being spoken began on, while he was waiting for an answer. */
  const began = useRef<number | "busy">(undefined);

  const current = job.steps[step];
  // The film opens on this picture, so it is ready before the last step ends.
  if (step === job.steps.length - 1)
    preload(pictureFile(job, `${job.steps[0].key}-wrong`), { as: "image" });
  const right = phase === "right";
  const clip = `${current.key}-${right ? "right" : "wrong"}`;
  const after = job.steps[step + 1];
  const ahead = right ? after && `${after.key}-wrong` : `${current.key}-right`;
  const wrote = notes.some((n) => n.step === step && n.acted);

  const line: Line = right
    ? late === clip
      ? `${current.key}-learned`
      : wrote
        ? "write"
        : "look"
    : asides
      ? "which"
      : `${current.key}-doing`;
  const says =
    line in SAYS
      ? SAYS[line as keyof typeof SAYS]
      : line.endsWith("-learned")
        ? current.learned
        : current.doing;
  // The film has no voice. His last line would otherwise play again over its first picture.
  const voice = useVoice(phase === "done" ? undefined : voiceFile(job, line), joined);

  /** Words on their way into the notebook, from where they were said. */
  const flight = useRef<{ words: string; step: number; from: DOMRect }>(undefined);
  useEffect(() => {
    const going = flight.current;
    flight.current = undefined;
    const to =
      going && document.querySelector(`.notebook li:nth-child(${going.step + 1}) > p:last-child`);
    // Only onto the line with these words: a note from the other screen is not theirs to land on.
    const theirs = to?.textContent === going?.words;
    // On a phone the notebook is a sheet that slides up as he writes. That is the motion there.
    const sheet = to && getComputedStyle(to.closest(".notebook")!).position === "fixed";
    if (going && to && theirs && !sheet) fly(going.words, going.from, to);
  }, [notes.length]);
  // Words still in the air when the visit ends go with it.
  useEffect(() => land, []);

  const run = (work: Promise<unknown>, undo?: () => void) => {
    setTrouble(undefined);
    work.catch((error: unknown) => {
      // This visit was erased, here or on another screen, and the server refuses its keys. The
      // screen starts a new visit instead, the same as Start again.
      if (error instanceof ConvexError && error.data === ERASED) return onGone();
      setTrouble("That didn't reach him. Try once more.");
      undo?.();
    });
  };
  // The step answered from this screen, so the page can come back up to him (below).
  const answered = useRef<number>(undefined);
  /** True while he thinks over a sentence his word lists missed. */
  const [thinking, setThinking] = useState(false);
  /** Where the words were said, on the page, so a scroll on the way does not move it. */
  const aim = (words: string, from?: Element | null) => {
    const at = (from ?? document.getElementById("words"))?.getBoundingClientRect();
    if (!at) return;
    const page = new DOMRect(at.left + scrollX, at.top + scrollY, at.width, at.height);
    flight.current = { words: tidy(words), step, from: page };
  };
  const say = (words: string, how: How, from?: Element | null) => {
    aim(words, from);
    setWords("");
    // Words that don't arrive go back in the box, unless something new is there by then.
    const back = () => {
      flight.current = undefined;
      answered.current = undefined;
      setDraft((now) =>
        now.step === step && now.words ? now : { step, words, typed: how === "typed" },
      );
    };
    answered.current = step;
    // His word lists catch most corrections at once, and after "which bit?" he takes anything.
    if (asides > 0 || landsOn(current, words)) return run(tell(step, asides, words, how), back);
    // The rest he thinks over with AssemblyAI's LLM Gateway. Only words he acts on put him right;
    // a sentence he only writes down leaves the page alone.
    setThinking(true);
    run(
      hear(step, asides, words, how)
        .then((became) => {
          // Null: another screen answered first, so these words were never written down.
          if (became === null) back();
          else if (became !== "acted") answered.current = undefined;
        })
        .finally(() => setThinking(false)),
      back,
    );
  };
  /** A sentence the microphone heard. It waits in the box while he decides if it corrects him. */
  const overhear = (words: string) => {
    aim(words);
    answered.current = step;
    const quiet = () => {
      flight.current = undefined;
      answered.current = undefined;
    };
    run(
      hear(step, asides, words, "spoken", true).then((became) => {
        if (became !== "acted") quiet();
        if (became === "acted" || became === "asked")
          setDraft((now) =>
            now.step === step && now.words === words ? { ...now, words: "" } : now,
          );
      }),
      quiet,
    );
  };

  const ears = useEars(keys, job, {
    onWords: (heard) => {
      began.current ??= phase === "wrong" ? step : "busy";
      if (!typing && began.current === step && phase === "wrong") setWords(heard);
    },
    onSentence: (heard) => {
      const about = began.current ?? step;
      began.current = undefined;
      // A sentence from the step before is too late, and he never answers himself. Words somebody
      // typed meanwhile are theirs to send, so a spoken sentence doesn't replace them.
      if (typing || phase !== "wrong" || about !== step) return;
      if (sameWords(says, heard)) return setWords("");
      // He doesn't write down people chatting to each other: unless it corrects him, it stays
      // in the box.
      setWords(heard);
      overhear(heard);
    },
    onProblem: setTrouble,
    onErased: onGone,
  });
  const stop = ears.stop;
  useEffect(() => {
    if (phase === "done") stop();
  });
  // The film is the end of the visit. Answering the last step can leave the page scrolled down,
  // so it comes back up to show the film from the start.
  useEffect(() => {
    if (phase !== "done" || !scrollY) return;
    scrollTo({ top: 0, behavior: glide() });
  }, [phase]);
  // Doing it right is the moment to see. The answers sit under the picture, so answering from here
  // can leave him partly out of sight; the page comes back up to him. An answer from the other
  // screen leaves this page where its reader put it. His notebook measures the room left under
  // him from where he will be (Notebook.tsx).
  useEffect(() => {
    if (phase !== "right" || answered.current !== step) return;
    answered.current = undefined;
    if (comeBack())
      document
        .querySelector(".world > main .stage")
        ?.scrollIntoView({ block: "start", behavior: glide() });
  }, [phase, step]);

  const kept = useQuery(api.visits.film, phase === "done" ? { filmKey: keys.filmKey } : "skip");

  return (
    <div className="world" data-phase={phase} data-job={job.slug}>
      <header>
        <p className="mark">First Day</p>
        <h1>He's new. Tell him what he gets wrong.</h1>
        <nav>
          {/* The words say what a press does; the picture shows how it is now. */}
          <button className="quiet" onClick={voice.toggle}>
            <Icon name={voice.quiet ? "quiet" : "loud"} />
            <span>{voice.quiet ? "Turn sound on" : "Turn sound off"}</span>
          </button>
          <button className="quiet" onClick={() => run(open().then(() => setPairing(true)))}>
            <Icon name="screens" />
            <span>Two screens</span>
          </button>
          {/* From the first step, so a job picked by mistake can be changed at once. */}
          <button className="quiet" onClick={() => onStartAgain()}>
            <Icon name="again" />
            <span>Start again</span>
          </button>
        </nav>
      </header>
      <main>
        {phase === "done" ? (
          <Film job={job} notes={notes} teacher={teacher}>
            <div className="keep">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  run(sign(String(new FormData(event.currentTarget).get("teacher") ?? "")));
                }}
              >
                <label htmlFor="teacher">Who taught him?</label>
                <div className="line">
                  <input
                    id="teacher"
                    name="teacher"
                    defaultValue={teacher}
                    maxLength={40}
                    autoComplete="off"
                  />
                  <button type="submit" className="plain">
                    Put it on the card
                  </button>
                </div>
              </form>
              <div className="taps">
                <CopyLink link={filmLink(keys.filmKey)} share={job.title} ready={!!kept}>
                  Send the film
                </CopyLink>
                <TextFilm keys={keys} ready={!!kept} />
                <button type="button" onClick={() => print()}>
                  Print the card
                </button>
                <EraseAll
                  // Starts over as an erased visit does, so another tab's saved visit stays saved.
                  onErase={() => run(erase().then(onGone))}
                />
              </div>
            </div>
          </Film>
        ) : (
          <>
            <div className="row-scene">
              <Stage
                job={job}
                clip={clip}
                ahead={ahead}
                pause={right ? WRITING : 0}
                again={asides}
                words={right ? current.fixed : current.seen}
                onLate={() => setLate(clip)}
                onEnd={() => right && setTimeout(() => run(next(step)), 900)}
              >
                <p
                  className="says"
                  aria-live="polite"
                  data-line={line.endsWith("-learned") ? "learned" : undefined}
                >
                  <span key={says}>{says}</span>
                </p>
              </Stage>
              <Notebook
                job={job}
                notes={notes}
                step={step}
                writing={right}
                listening={ears.state !== "off"}
                onStopListening={ears.stop}
              />
            </div>
            <Tell
              taps={current.taps}
              words={words}
              setWords={(words) => setWords(words, true)}
              ready={!right && !thinking}
              ears={{
                ...ears,
                start: () => {
                  began.current = undefined;
                  ears.start();
                },
              }}
              // With the microphone on, the box can hold typed words too. They are sent as typed.
              onTell={(words, how, from) =>
                say(words, how === "spoken" && typing ? "typed" : how, from)
              }
              onLetHim={() => {
                setWords("");
                answered.current = step;
                run(letHim(step), () => (answered.current = undefined));
              }}
            />
          </>
        )}
        {trouble && (
          <p className="trouble" role="alert">
            {trouble}
          </p>
        )}
        <About />
        {pairing && <SecondScreen link={joinLink(keys)} onClose={() => setPairing(false)} />}
      </main>
    </div>
  );
}

function About() {
  return (
    <section className="about">
      <h2>For visits that have gone quiet</h2>
      <ol>
        <li>Sit next to somebody who knows how it's done.</li>
        <li>Let him get it wrong, and wait.</li>
        <li>What they tell him goes in his notebook, in their own words.</li>
      </ol>
      <p>
        Only this browser and people you send a link to can see a visit. It is erased about 30 days
        after the last change. At the end of a visit you can erase it at once.
      </p>
      <p>
        The drawings were made with Hedra and his voice with AssemblyAI. Both are AI. A job you type
        in goes to AssemblyAI's LLM Gateway to write his steps and to Hedra to draw them, and is
        erased with the visit. What you say or type to him can go to the LLM Gateway too, to tell a
        correction from chat. <a href="/made">How he was made</a>
      </p>
    </section>
  );
}

function FilmPage() {
  const [filmKey] = useState(() => location.hash.slice(1));
  const film = useQuery(api.visits.film, { filmKey });
  const job = usePlayable(useJob(film && film.job));
  if (job === undefined) return <main className="world" aria-busy="true" />;
  return (
    <div className="world" data-job={job?.slug}>
      <header>
        <p className="mark">First Day</p>
        <h1>{job ? job.title : "This film isn't here any more."}</h1>
        <nav>
          <a className="quiet" href="/">
            {film ? "Teach him yourself" : "Go and meet him"}
          </a>
        </nav>
      </header>
      <main>
        {film && job && (
          <Film job={job} notes={film.notes} teacher={film.teacher}>
            <div className="keep">
              <div className="taps">
                <button type="button" onClick={() => print()}>
                  Print the card
                </button>
              </div>
            </div>
          </Film>
        )}
      </main>
    </div>
  );
}
