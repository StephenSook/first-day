import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";
import { Choice } from "./Choose";
import { useJob } from "./useJob";

type Props = {
  token: string;
  onPick: (job: string) => void;
  /** New keys, so the family can ask for a different job. */
  onAnother: () => void;
};

/**
 * Their own job, when it is not one of his. They type it, AI writes his five steps and draws
 * them, and he practises while they watch the count go up. Then it is a card like the others.
 * The box holds its place while the backend says whether it takes a job, and stays, closed, when
 * it does not: nothing under it moves as the page loads, and the job a family read about is
 * still there to see.
 */
export function Teach({ token, onPick, onAnother }: Props) {
  const now = useMinute();
  const status = useQuery(api.work.status, { token });
  // Only the empty box asks about the door; it asks again each minute, so it opens on time.
  const door = useQuery(api.work.doorAt, status ? "skip" : { now });
  const open = door?.open;
  const start = useMutation(api.work.start);
  const job = useJob(status?.status === "ready" ? status.slug : null);
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [trouble, setTrouble] = useState<string>();
  if (!status) {
    const shut = open === false;
    return (
      <section className="teach">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            // Until the backend has said it takes a job, nothing is sent.
            if (sending || !words.trim() || !open) return;
            setSending(true);
            setTrouble(undefined);
            try {
              await start({ token, words });
            } catch (error) {
              setTrouble(
                error instanceof ConvexError && typeof error.data === "string"
                  ? error.data
                  : "He can't learn a new job today.",
              );
            } finally {
              setSending(false);
            }
          }}
        >
          <label htmlFor="their-job">Their job isn't here? Type it.</label>
          <div className="line" data-typed={words.trim() ? "" : undefined}>
            <input
              id="their-job"
              value={words}
              maxLength={60}
              autoComplete="off"
              placeholder="fixing bikes"
              disabled={shut}
              onChange={(event) => setWords(event.target.value)}
            />
            <button type="submit" disabled={sending || shut}>
              Teach him
            </button>
          </div>
          <p role="status">
            {trouble ??
              (shut
                ? shutFor(door?.again ?? null, now)
                : "AI writes his steps and draws them. It takes a few minutes.")}
          </p>
        </form>
      </section>
    );
  }

  if (status.status === "failed")
    return (
      <section className="teach">
        <p className="said" role="status">
          {status.reason === "not a job"
            ? "He can't learn that one. Try a job done with the hands."
            : "He couldn't learn it today."}
        </p>
        <button type="button" className="quiet" onClick={onAnother}>
          Try another job
        </button>
      </section>
    );

  if (status.status === "ready" && job)
    return (
      <section className="teach">
        <ul className="jobs mine">
          <Choice item={job} i={0} onPick={onPick} />
        </ul>
      </section>
    );

  // Writing, making, or ready while the job itself loads.
  const done = status.status === "writing" ? 0 : status.done;
  const total = status.total || 21;
  return (
    <section className="teach" aria-busy="true">
      <p className="said">{status.title ?? "He's reading up on it."}</p>
      <progress max={total} value={done} aria-label="Drawings made" />
      <p role="status">
        {status.status === "writing"
          ? "Writing his five steps."
          : `He's practising: ${done} of ${total} done.`}
      </p>
    </section>
  );
}

const MINUTE = 60 * 1000;

/** The page's clock, rounded down to the minute, moving on at each new minute. */
function useMinute() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / MINUTE) * MINUTE);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(
        () => {
          setNow(Math.floor(Date.now() / MINUTE) * MINUTE);
          next();
        },
        MINUTE - (Date.now() % MINUTE) + 50,
      );
    };
    next();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

/** Says the door is shut and, when the day's number is all that shuts it, when it opens. */
function shutFor(again: number | null, now: number) {
  const shut = "He can't learn a new job right now.";
  if (again === null) return shut;
  const time = new Date(again).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const when = new Date(again).toDateString();
  if (when === new Date(now).toDateString()) return `${shut} Try again after ${time}.`;
  if (when === tomorrow.toDateString()) return `${shut} Try again tomorrow after ${time}.`;
  return shut;
}
