import { useAction, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import type { Keys } from "./keys";

export function TextFilm({ keys }: { keys: Keys }) {
  const status = useQuery(api.photonSeats.status, {});
  const ask = useAction(api.photonSeats.optIn);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{ line: string; code: string }>();
  const [error, setError] = useState<string>();

  if (!status?.on) return null;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Text it to me
      </button>
    );
  if (reply)
    return (
      <div className="text-film" role="status">
        Text {reply.code} to {reply.line}. The film comes right back.{" "}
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
      <label htmlFor="number">Your phone number</label>
      <div className="line">
        <input
          id="number"
          name="number"
          type="tel"
          autoComplete="tel"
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
