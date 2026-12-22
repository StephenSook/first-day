import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Job } from "../jobs/types";
import { Icon } from "./Icon";
import { comeBack } from "./scene";
import type { Note } from "./useVisit";

type Props = {
  job: Job;
  notes: Note[];
  step: number;
  /** He is writing a note down now, so on a phone the notebook opens by itself. */
  writing: boolean;
  /** The microphone is on. On a phone the strip then has a way to stop it that is always in view. */
  listening: boolean;
  onStopListening: () => void;
};

/**
 * On a phone the sheet opens by itself only if this much room is left under the picture, so it
 * never covers him while he does it right. With less, it stays shut and its stamps show the step.
 */
export const ROOM = 160;

/** What he has been told so far, in the person's own words. */
export function Notebook({ job, notes, step, writing, listening, onStopListening }: Props) {
  const list = useId();
  const sheet = useRef<HTMLElement>(null);
  const pull = useRef<HTMLButtonElement>(null);
  // On a phone the notebook is a sheet at the bottom of the screen. Somebody can open or close it
  // themselves; at the next step it goes back to opening only while he writes.
  const [pulled, setPulled] = useState<{ step: number; open: boolean }>();
  // The room under the picture, measured as he starts writing and again if the screen turns. Only
  // a sheet has to fit in it.
  const [room, setRoom] = useState<number>();
  useLayoutEffect(() => {
    const measure = () => {
      const at = sheet.current;
      if (!writing || !at || getComputedStyle(at).position !== "fixed") return setRoom(undefined);
      const picture = document.querySelector(".world > main .stage .picture");
      // An answer from this screen brings the page back up to him (App.tsx), so measure from where
      // he will be. Without that scroll the sheet is only shorter than it could be.
      const bottom = (picture?.getBoundingClientRect().bottom ?? 0) + comeBack();
      setRoom(Math.floor(innerHeight - Math.max(0, bottom)));
    };
    measure();
    if (!writing) return;
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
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
  }, [open, step, notes.length, room]);

  // Escape closes the sheet wherever the keyboard is, unless a dialog is open. Whether it is a
  // sheet is checked at the key press, since the window can change size while it is open.
  useEffect(() => {
    const at = sheet.current;
    if (!open || !at) return;
    const shut = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (getComputedStyle(at).position !== "fixed") return;
      const inside = at.contains(document.activeElement);
      setPulled({ step, open: false });
      if (inside) pull.current?.focus();
    };
    document.addEventListener("keydown", shut);
    return () => document.removeEventListener("keydown", shut);
  }, [open, step]);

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
    >
      <div className="top">
        <h2>{job.title}</h2>
        {listening && (
          <button
            type="button"
            className="quiet stop"
            onClick={() => {
              onStopListening();
              // The button goes once it stops, so the keyboard stays on the notebook's handle.
              pull.current?.focus();
            }}
          >
            <Icon name="mic" />
            <span>Stop listening</span>
          </button>
        )}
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
          {/* One piece of text: iOS VoiceOver drops the spaces between separate pieces. */}
          <span className="unseen">
            {`${open ? "Close" : "Open"} his notebook. ${learned} of ${job.steps.length} learned.`}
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
