import { garden } from "../convex/jobs/garden";
import type { Note } from "./useVisit";

/** What he has been told so far, in the person's own words. */
export function Notebook({ notes, step }: { notes: Note[]; step: number }) {
  return (
    <section className="notebook" aria-label="His notebook">
      <h2>{garden.title}</h2>
      <ol>
        {garden.steps.map(({ key }, i) => {
          const said = notes.filter((n) => n.step === i);
          return (
            <li key={key} aria-current={i === step ? "step" : undefined}>
              {said.map((note, n) => (
                <p key={n} className={note.acted ? "hand" : "hand aside"}>
                  {note.words}
                </p>
              ))}
              {!said.length && i < step && <p className="hand aside">worked it out</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
