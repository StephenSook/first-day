import { useState, type ReactNode } from "react";
import { garden } from "../jobs/garden";
import { pictureFile } from "./assets";
import { Stage } from "./Stage";
import { wordsFor, type Note } from "./useVisit";

type Props = { notes: Note[]; teacher?: string; children?: ReactNode };

/** The job done properly from start to finish, with the person's words over it, and the card. */
export function Film({ notes, teacher, children }: Props) {
  const [at, setAt] = useState(0);
  const [showing, setShowing] = useState(0);
  const over = at >= garden.steps.length;
  const step = garden.steps[Math.min(at, garden.steps.length - 1)];
  const words = wordsFor(notes, Math.min(at, garden.steps.length - 1));

  return (
    <>
      <div className="row-scene">
        <Stage
          key={showing}
          clip={`${step.key}-right`}
          ahead={at + 1 < garden.steps.length ? `${garden.steps[at + 1].key}-right` : undefined}
          words={step.fixed}
          onEnd={() => setAt((now) => now + 1)}
        >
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
        <Card notes={notes} teacher={teacher} />
      </div>
      {children}
    </>
  );
}

function Card({ notes, teacher }: { notes: Note[]; teacher?: string }) {
  return (
    <section className="card" aria-label="The card">
      <h2>{garden.title}</h2>
      {teacher && <p className="by">as told by {teacher}</p>}
      <ol>
        {garden.steps.map(({ key, fixed }, i) => {
          const words = wordsFor(notes, i);
          return (
            <li key={key}>
              <img
                src={pictureFile(garden, `${key}-right`)}
                alt={fixed}
                width={1344}
                height={768}
              />
              <p className={words ? "hand" : "hand aside"}>{words ?? "He worked this one out."}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
