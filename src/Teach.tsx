import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { Choice } from "./Choose";
import { useJob } from "./useJob";

type Props = { token: string; onPick: (job: string) => void };

/**
 * Their own job, when it is not one of his. They type it, AI writes his five steps and draws
 * them, and he practises while they watch the count go up. Then it is a card like the others.
 * The box holds its place while the backend says whether it takes a job, and stays, closed, when
 * it does not: nothing under it moves as the page loads, and the job a family read about is
 * still there to see. A job the writer turned down can be named again in the same box, on the
 * same visit: the backend gives the new one the old one's place.
 */
export function Teach({ token, onPick }: Props) {
  const [now, setNow] = useState(minuteNow);
  const status = useQuery(api.work.status, { token });
  // The turned-down job they chose to replace. A new one that fails is a new slug, so it is
  // offered again in its own turn.
  const [replacing, setReplacing] = useState<string>();
  const asking = !status || (status.status === "failed" && replacing === status.slug);
  // Only the empty box asks about the door, with the page's own minute. A job named again keeps
  // its old place in the day, so the backend alone decides that one.
  const asked = useQuery(api.work.doorAt, status ? "skip" : { now });
  const start = useMutation(api.work.start);
  const job = useJob(status?.status === "ready" ? status.slug : null);
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [trouble, setTrouble] = useState<string>();
  // The last answer stays on screen while a newer one loads, so the box never flickers open. A new
  // answer clears an older refusal: what the door says now wins.
  const [door, setDoor] = useState(asked);
  if (
    asked &&
    (asked.open !== door?.open || asked.again !== door?.again || asked.next !== door?.next)
  ) {
    setDoor(asked);
    setTrouble(undefined);
  }
  const open = door?.open;
  // Ask again when time alone can change the answer, and at midnight while it names a day.
  const next = door?.next ?? null;
  useEffect(() => {
    if (next === null) return;
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const at = door?.again === null ? next : Math.min(next, midnight.getTime());
    // A timer waits at most about 24.8 days, so a longer wait is taken in steps. Once the time has
    // come, never ask at a minute before it, even when this clock runs ahead of the server's.
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = at - Date.now();
      if (left > LONGEST_WAIT) timer = setTimeout(wait, LONGEST_WAIT);
      else
        timer = setTimeout(
          () => setNow(Math.max(minuteNow(), Math.ceil(at / MINUTE) * MINUTE)),
          Math.max(0, left) + 1000,
        );
    };
    wait();
    return () => clearTimeout(timer);
  }, [next, now, door?.again]);
  // The button they pressed is gone, so the box takes the focus.
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (replacing) box.current?.focus();
  }, [replacing]);
  if (asking) {
    const shut = !status && open === false;
    return (
      <section className="teach">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            // Until the backend has said it takes a job, nothing is sent.
            if (sending || !words.trim() || (!status && !open)) return;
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
              ref={box}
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
            {shut
              ? shutFor(door?.again ?? null, now)
              : (trouble ?? "AI writes his steps and draws them. It takes a few minutes.")}
          </p>
        </form>
      </section>
    );
  }

  if (status.status === "failed")
    return (
      <section className="teach">
        <p className="said" role="status">
          {status.reason !== "not a job"
            ? "He couldn't learn it today."
            : status.retry
              ? "He can't learn that one. Try a job done with the hands."
              : "He can't learn that one."}
        </p>
        {/* Only the backend knows whether the visit can name another job in this one's place. */}
        {status.retry && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setWords("");
              setTrouble(undefined);
              setReplacing(status.slug);
            }}
          >
            Try another job
          </button>
        )}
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
/** The longest single timer wait, less the second added to the last one; past 2 ** 31 - 1 ms a
 * browser fires at once. */
const LONGEST_WAIT = 2 ** 31 - 1 - 1000;

/** The page's clock, rounded down to the minute. */
const minuteNow = () => Math.floor(Date.now() / MINUTE) * MINUTE;

/** Says the door is shut and, when the day's number is all that shuts it, when it opens. */
function shutFor(again: number | null, now: number) {
  const shut = "He can't learn a new job right now.";
  if (again === null) return shut;
  const then = new Date(again);
  // A clock change between now and then would make the time read wrong without its zone.
  const zone = then.getTimezoneOffset() !== new Date(now).getTimezoneOffset();
  const time = then.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    ...(zone ? { timeZoneName: "short" } : {}),
  });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (then.toDateString() === new Date(now).toDateString())
    return `${shut} Try again after ${time}.`;
  if (then.toDateString() === tomorrow.toDateString())
    return `${shut} Try again tomorrow after ${time}.`;
  const day = then.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  return `${shut} Try again ${day}, after ${time}.`;
}
