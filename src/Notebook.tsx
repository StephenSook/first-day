import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Job } from "../jobs/types";
import type { Note } from "./useVisit";

type Props = {
  job: Job;
  notes: Note[];
  step: number;
  /** He is writing a note down now, so on a phone the notebook opens by itself. */
  writing: boolean;
};

/**
 * On a phone the sheet opens by itself only if this much room is left under the picture, so it
 * never covers him while he does it right. With less, it stays shut and its stamps show the step.
 */
export const ROOM = 160;

/** What he has been told so far, in the person's own words. */
export function Notebook({ job, notes, step, writing }: Props) {
  const list = useId();
  const sheet = useRef<HTMLElement>(null);
  const pull = useRef<HTMLButtonElement>(null);
  // On a phone the notebook is a sheet at the bottom of the screen. Somebody can open or close it
  // themselves; at the next step it goes back to opening only while he writes.
  const [pulled, setPulled] = useState<{ step: number; open: boolean }>();
  // The room under the picture, measured as he starts writing. Only a sheet has to fit in it.
  const [room, setRoom] = useState<number>();
  useLayoutEffect(() => {
    const at = sheet.current;
    if (!writing || !at || getComputedStyle(at).position !== "fixed") {
      setRoom(undefined);
      return;
    }
    const stage = document.querySelector(".world > main .stage")?.getBoundingClientRect();
    const picture =
      stage && document.querySelector(".world > main .stage .picture")?.getBoundingClientRect();
    // The page is coming back up to him (App.tsx), so this is where he will be.
    const back = stage && stage.top < 0 ? -stage.top : 0;
    setRoom(Math.floor(innerHeight - Math.max(0, (picture?.bottom ?? 0) + back)));
  }, [writing, step]);
  const byHand = pulled?.step === step;
  const fits = room === undefined || room >= ROOM;
  const open = byHand ? pulled.open : writing && fits;
  // Learned: he was told and did it, or he worked it out and moved on.
  const done = job.steps.map((_, i) => i < step || notes.some((n) => n.step === i && n.acted));
  const learned = done.filter(Boolean).length;

  // The line he is writing on is the one in view, however short the sheet is.
  useLayoutEffect(() => {
    const at = sheet.current;
    if (!open || !at || getComputedStyle(at).position !== "fixed") return;
    const line = at.querySelector<HTMLElement>(`li:nth-child(${step + 1})`);
    if (line) at.scrollTop = Math.max(0, line.offsetTop + line.offsetHeight - at.clientHeight);
  }, [open, step, notes.length]);

  return (
    <section
      ref={sheet}
      className="notebook"
      aria-label="His notebook"
      data-open={open ? "" : undefined}
      style={
        open && !byHand && room !== undefined
          ? ({ "--room": `${room}px` } as CSSProperties)
          : undefined
      }
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          !open ||
          getComputedStyle(event.currentTarget).position !== "fixed"
        )
          return;
        setPulled({ step, open: false });
        pull.current?.focus();
      }}
    >
      <div className="top">
        <h2>{job.title}</h2>
        <button
          ref={pull}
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
