import { useAction, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import type { Keys } from "./keys";

export function TextFilm({ keys }: { keys: Keys }) {
  const status = useQuery(api.texting.photonSeats.status, {});
  const ask = useAction(api.texting.photonSeats.optIn);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{ line: string; code: string; minutes: number }>();
  const [error, setError] = useState<string>();

  if (!status?.on) return null;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Text it to my iPhone
      </button>
    );
  if (reply)
    return (
      <div className="text-film" role="status">
        Text {reply.code} to {reply.line} within {reply.minutes}{" "}
        {reply.minutes === 1 ? "minute" : "minutes"}. The film comes right back.{" "}
        <a href={`sms:${reply.line}?&body=${encodeURIComponent(reply.code)}`}>Open Messages</a>
      </div>
    );
  return (
    <form
      className="text-film"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const number = String(new FormData(event.currentTarget).get("number") ?? "");
        setBusy(true);
        setError(undefined);
        try {
          setReply(await ask({ ...keys, number }));
        } catch (err) {
          setError(
            err instanceof ConvexError && typeof err.data === "string"
              ? err.data
              : "Please try again later.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="number">Your iPhone number</label>
      <p id="number-hint">Outside the US, start with + and the country code.</p>
      <div className="line">
        <input
          id="number"
          name="number"
          type="tel"
          autoComplete="tel"
          aria-describedby="number-hint"
          required
          autoFocus
          disabled={busy}
        />
        <button type="submit" disabled={busy}>
          Get the number
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
