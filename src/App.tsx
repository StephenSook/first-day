import { useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import { api } from "../convex/_generated/api";
import { garden } from "../jobs/garden";
import { pictureFile, voiceFile, type Line } from "./assets";
import { CopyLink } from "./CopyLink";
import { Film } from "./Film";
import { Icon } from "./Icon";
import { filmLink, joinLink, loadKeys, newKeys, type Keys } from "./keys";
import { Notebook } from "./Notebook";
import { SecondScreen } from "./SecondScreen";
import { Stage } from "./Stage";
import { Tell } from "./Tell";
import { useEars } from "./useEars";
import { useVisit, type How, type Visit } from "./useVisit";
import { useVoice } from "./voice";
import { landsOn, sameWords } from "../convex/listen";

/** Things he says on every step. His lines for one step are in the job. */
const SAYS = {
  write: "Right, let me write that down.",
  look: "Let me have another look.",
  which: "Got that. So which bit do I change?",
};

/** He stands still this long while he writes. */
const WRITING = 1300;

export function App() {
  return location.pathname.startsWith("/film") ? <FilmPage /> : <VisitPage />;
}

function VisitPage() {
  const [{ keys, resumed, joined }, setHeld] = useState(loadKeys);
  return (
    <Garden
      key={keys.token}
      keys={keys}
      resumed={resumed}
      joined={joined}
      onStartAgain={() => setHeld({ keys: newKeys(), resumed: false, joined: false })}
    />
  );
}

type GardenProps = { keys: Keys; resumed: boolean; joined: boolean; onStartAgain: () => void };

function Garden({ keys, resumed, joined, onStartAgain }: GardenProps) {
  const visit = useVisit(keys, resumed);
  if (!visit.now) return <main className="world" aria-busy="true" />;
  return (
    <Moment keys={keys} {...visit} now={visit.now} joined={joined} onStartAgain={onStartAgain} />
  );
}

type MomentProps = Omit<ReturnType<typeof useVisit>, "now"> & {
  now: Visit;
  keys: Keys;
  joined: boolean;
  onStartAgain: () => void;
};

function Moment({ now, keys, joined, onStartAgain, ...visit }: MomentProps) {
  const { step, phase, asides, notes, teacher } = now;
  const { tell, letHim, next, open, sign, erase } = visit;
  const [trouble, setTrouble] = useState<string>();
  const [pairing, setPairing] = useState(false);
  const [late, setLate] = useState<string>();
  /** What is in the box, and the step it is about. */
  const [draft, setDraft] = useState({ step: 0, words: "" });
  const words = draft.step === step ? draft.words : "";
  const setWords = (words: string) => setDraft({ step, words });
  /** The step the sentence being spoken began on, while he was waiting for an answer. */
  const began = useRef<number | "busy">(undefined);

  const job = garden.steps[step];
  // The film opens on this picture, so it is ready before the last step ends.
  if (step === garden.steps.length - 1)
    preload(pictureFile(garden, `${garden.steps[0].key}-wrong`), { as: "image" });
  const right = phase === "right";
  const clip = `${job.key}-${right ? "right" : "wrong"}`;
  const after = garden.steps[step + 1];
  const ahead = right ? after && `${after.key}-wrong` : `${job.key}-right`;
  const wrote = notes.some((n) => n.step === step && n.acted);

  const line: Line = right
    ? late === clip
      ? `${job.key}-learned`
      : wrote
        ? "write"
        : "look"
    : asides
      ? "which"
      : `${job.key}-doing`;
  const says =
    line in SAYS
      ? SAYS[line as keyof typeof SAYS]
      : line.endsWith("-learned")
        ? job.learned
        : job.doing;
  const voice = useVoice(voiceFile(garden, line), joined);

  const run = (work: Promise<unknown>, undo?: () => void) => {
    setTrouble(undefined);
    work.catch(() => {
      setTrouble("That didn't reach him. Try once more.");
      undo?.();
    });
  };
  const say = (words: string, how: How) => {
    setWords("");
    // Words that don't arrive go back in the box, unless something new is there by then.
    run(tell(step, asides, words, how), () =>
      setDraft((now) => (now.step === step && now.words ? now : { step, words })),
    );
  };

  const ears = useEars(keys, garden, {
    onWords: (heard) => {
      began.current ??= phase === "wrong" ? step : "busy";
      if (began.current === step && phase === "wrong") setWords(heard);
    },
    onSentence: (heard) => {
      const about = began.current ?? step;
      began.current = undefined;
      // A sentence from the step before is too late, and he never answers himself.
      if (phase !== "wrong" || about !== step) return;
      if (sameWords(says, heard)) return setWords("");
      // He doesn't write down people chatting to each other. It waits in the box.
      if (landsOn(job, heard)) say(heard, "spoken");
      else setWords(heard);
    },
    onProblem: setTrouble,
  });
  const stop = ears.stop;
  useEffect(() => {
    if (phase === "done") stop();
  });

  const kept = useQuery(api.visits.film, phase === "done" ? { filmKey: keys.filmKey } : "skip");

  return (
    <div className="world" data-phase={phase}>
      <header>
        <p className="mark">First Day</p>
        <h1>He's new. Tell him what he gets wrong.</h1>
        <nav>
          {ears.state !== "off" && (
            <button className="quiet hears" onClick={ears.stop}>
              <Icon name="mic" />
              <span>Stop listening</span>
            </button>
          )}
          <button className="quiet" aria-pressed={!voice.quiet} onClick={voice.toggle}>
            <Icon name={voice.quiet ? "quiet" : "loud"} />
            <span>{voice.quiet ? "Sound off" : "Sound on"}</span>
          </button>
          <button
            className="quiet"
            onClick={() => {
              run(open());
              setPairing(true);
            }}
          >
            <Icon name="screens" />
            <span>Two screens</span>
          </button>
          {(step > 0 || notes.length > 0) && (
            <button className="quiet" onClick={onStartAgain}>
              <Icon name="again" />
              <span>Start again</span>
            </button>
          )}
        </nav>
      </header>
      <main>
        {phase === "done" ? (
          <Film notes={notes} teacher={teacher}>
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
                <CopyLink link={filmLink(keys.filmKey)} share={garden.title} ready={!!kept}>
                  Send the film
                </CopyLink>
                <button type="button" onClick={() => print()}>
                  Print the card
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => run(erase().then(onStartAgain))}
                >
                  Erase all of it
                </button>
              </div>
            </div>
          </Film>
        ) : (
          <>
            <div className="row-scene">
              <Stage
                clip={clip}
                ahead={ahead}
                pause={right ? WRITING : 0}
                again={asides}
                words={right ? job.fixed : job.seen}
                onLate={() => setLate(clip)}
                onEnd={() => right && setTimeout(() => run(next(step)), 900)}
              >
                <p className="says" aria-live="polite">
                  <span key={says}>{says}</span>
                </p>
              </Stage>
              <Notebook notes={notes} step={step} />
            </div>
            <Tell
              taps={job.taps}
              words={words}
              setWords={setWords}
              ready={!right}
              ears={{
                ...ears,
                start: () => {
                  began.current = undefined;
                  ears.start();
                },
              }}
              onTell={say}
              onLetHim={() => {
                setWords("");
                run(letHim(step));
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
        Only people you send a link to can see a visit. It is erased about 30 days after the last
        change, or straight away if you ask.
      </p>
      <p>The drawing was made with Hedra and his voice with AssemblyAI. Both are AI.</p>
    </section>
  );
}

function FilmPage() {
  const [filmKey] = useState(() => location.hash.slice(1));
  const film = useQuery(api.visits.film, { filmKey });
  if (film === undefined) return <main className="world" aria-busy="true" />;
  return (
    <div className="world">
      <header>
        <p className="mark">First Day</p>
        <h1>{film ? garden.title : "This film isn't here any more."}</h1>
        <nav>
          <a className="quiet" href="/">
            {film ? "Teach him yourself" : "Go and meet him"}
          </a>
        </nav>
      </header>
      <main>
        {film && (
          <Film notes={film.notes} teacher={film.teacher}>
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
