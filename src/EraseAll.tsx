import { useEffect, useRef, useState } from "react";

/** Erasing can't be undone, so it asks once. "Keep it" is the safe answer and takes the focus. */
export function EraseAll({ onErase }: { onErase: () => void }) {
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const erase = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (asked.current) erase.current?.focus();
    if (asking) asked.current = true;
  }, [asking]);

  if (!asking)
    return (
      <button ref={erase} type="button" className="quiet" onClick={() => setAsking(true)}>
        Erase all of it
      </button>
    );
  return (
    <>
      <button type="button" className="quiet" onClick={onErase}>
        Yes, erase it
      </button>
      <button ref={keep} type="button" className="quiet" onClick={() => setAsking(false)}>
        Keep it
      </button>
    </>
  );
}
