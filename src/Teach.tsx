import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useState } from "react";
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
  const open = useQuery(api.work.open);
  const status = useQuery(api.work.status, { token });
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
                ? "He can't learn a new job right now."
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
