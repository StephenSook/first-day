import type { Job } from "../jobs/types";
import type { Note } from "./useVisit";

/** What he has been told so far, in the person's own words. */
export function Notebook({ job, notes, step }: { job: Job; notes: Note[]; step: number }) {
  return (
    <section className="notebook" aria-label="His notebook">
      <h2>{job.title}</h2>
      <ol>
        {job.steps.map(({ key }, i) => {
          const said = notes.filter((n) => n.step === i);
          // Learned: he was told and did it, or he worked it out and moved on.
          const done = i < step || said.some((n) => n.acted);
          return (
            <li
              key={key}
              aria-current={i === step ? "step" : undefined}
              data-done={done ? "" : undefined}
            >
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
