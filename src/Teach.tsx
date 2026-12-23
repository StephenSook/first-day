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
 */
export function Teach({ token, onPick, onAnother }: Props) {
  const open = useQuery(api.made.open);
  const status = useQuery(api.made.status, { token });
  const start = useMutation(api.made.start);
  const job = useJob(status?.status === "ready" ? status.slug : null);
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [trouble, setTrouble] = useState<string>();
  if (status === undefined || open === undefined) return null;
  if (!status && !open) return null;

  if (!status)
    return (
      <section className="teach">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (sending || !words.trim()) return;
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
              onChange={(event) => setWords(event.target.value)}
            />
            <button type="submit" disabled={sending}>
              Teach him
            </button>
          </div>
          <p role="status">
            {trouble ?? "AI writes his steps and draws them. It takes a few minutes."}
          </p>
        </form>
      </section>
    );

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
