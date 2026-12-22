import { useState, type CSSProperties, type ReactNode } from "react";
import type { Job } from "../jobs/types";
import { pictureFile } from "./assets";
import { calm, useCalm } from "./calm";
import { Stage } from "./Stage";
import { wordsFor, type Note } from "./useVisit";

type Props = { job: Job; notes: Note[]; teacher?: string; children?: ReactNode };

/** The job's name stands over the first picture this long before the film starts. Matches --t-title. */
export const TITLE = 1400;

/** The job done properly from start to finish, with the person's words over it, and the card. */
export function Film({ job, notes, teacher, children }: Props) {
  const [at, setAt] = useState(0);
  const [showing, setShowing] = useState(0);
  const { steps } = job;
  const over = at >= steps.length;
  const step = steps[Math.min(at, steps.length - 1)];
  const words = wordsFor(notes, Math.min(at, steps.length - 1));
  // The first showing opens on the job's name, unless somebody asked for less motion. Asking for
  // it while the name is up takes the name away at once.
  const [first] = useState(() => (calm.now() ? 0 : TITLE));
  const lead = useCalm() ? 0 : first;
  const titled = lead > 0 && showing === 0 && at === 0;
  // On a phone their words sit in the sky over him. A long line gets more sky for the whole film,
  // so it never covers him and the picture never jumps between steps.
  const longest = Math.max(0, ...steps.map((_, i) => wordsFor(notes, i)?.length ?? 0));
  const sky = longest > 96 ? "long" : longest > 48 ? "more" : undefined;

  return (
    <>
      <div className="row-scene" data-sky={sky}>
        <Stage
          key={showing}
          job={job}
          clip={`${step.key}-right`}
          ahead={at + 1 < steps.length ? `${steps[at + 1].key}-right` : undefined}
          words={step.fixed}
          pause={titled ? lead : 0}
          onEnd={() => setAt((now) => now + 1)}
        >
          {titled && (
            <p className="title-card" aria-hidden="true">
              {job.title}
            </p>
          )}
          {!over && (
            <p key={at} className="says film-words">
              <span className={words ? "hand" : undefined}>{words ?? step.learned}</span>
            </p>
          )}
          {over && (
            <button
              className="go"
              onClick={() => {
                setAt(0);
                setShowing((n) => n + 1);
              }}
            >
              Watch again
            </button>
          )}
        </Stage>
        <Card job={job} notes={notes} teacher={teacher} />
      </div>
      {children}
    </>
  );
}

function Card({ job, notes, teacher }: { job: Job; notes: Note[]; teacher?: string }) {
  return (
    <section className="card" aria-label="The card">
      <h2>{job.title}</h2>
      {teacher && <p className="by">as told by {teacher}</p>}
      <ol>
        {job.steps.map(({ key, fixed }, i) => {
          const words = wordsFor(notes, i);
          return (
            // The lines are stamped onto the card one after another.
            <li key={key} style={{ "--i": i } as CSSProperties}>
              <img src={pictureFile(job, `${key}-right`)} alt={fixed} width={1344} height={768} />
              <p className={words ? "hand" : "hand aside"}>{words ?? "He worked this one out."}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
