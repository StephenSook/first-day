import { useId, useState } from "react";
import type { Job } from "../jobs/types";
import type { Note } from "./useVisit";

type Props = {
  job: Job;
  notes: Note[];
  step: number;
  /** He is writing a note down now, so on a phone the notebook opens by itself. */
  writing: boolean;
};

/** What he has been told so far, in the person's own words. */
export function Notebook({ job, notes, step, writing }: Props) {
  const list = useId();
  // On a phone the notebook is a sheet at the bottom of the screen. Somebody can open or close it
  // themselves; at the next step it goes back to opening only while he writes.
  const [pulled, setPulled] = useState<{ step: number; open: boolean }>();
  const open = pulled?.step === step ? pulled.open : writing;
  // Learned: he was told and did it, or he worked it out and moved on.
  const done = job.steps.map((_, i) => i < step || notes.some((n) => n.step === i && n.acted));
  const learned = done.filter(Boolean).length;

  return (
    <section className="notebook" aria-label="His notebook" data-open={open ? "" : undefined}>
      <div className="top">
        <h2>{job.title}</h2>
        <button
          type="button"
          className="pull"
          aria-expanded={open}
          aria-controls={list}
          onClick={() => setPulled({ step, open: !open })}
        >
          <span className="stamps" aria-hidden="true">
            {done.map((yes, i) => (
              <i key={i} data-done={yes ? "" : undefined} />
            ))}
          </span>
          <span className="unseen">
            {open ? "Close" : "Open"} his notebook. {learned} of {job.steps.length} learned.
          </span>
        </button>
      </div>
      <ol id={list}>
        {job.steps.map(({ key }, i) => {
          const said = notes.filter((n) => n.step === i);
          return (
            <li
              key={key}
              aria-current={i === step ? "step" : undefined}
              data-done={done[i] ? "" : undefined}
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
