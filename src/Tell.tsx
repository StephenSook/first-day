import { useEffect, useRef, useState } from "react";
import { MAX_WORDS } from "../convex/listen";
import { Icon } from "./Icon";
import type { How } from "./useVisit";

type Props = {
  taps: string[];
  words: string;
  setWords: (words: string) => void;
  /** False while he is busy putting it right. */
  ready: boolean;
  ears: { state: "off" | "opening" | "on"; start: () => void; stop: () => void };
  /** `from` is what they used to say it, so the words can be seen going into his notebook. */
  onTell: (words: string, how: How, from?: Element | null) => void;
  onLetHim: () => void;
};

/** One question and three ways to answer it: say it, type it or tap it. */
export function Tell({ taps, words, setWords, ready, ears, onTell, onLetHim }: Props) {
  const box = useRef<HTMLInputElement>(null);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState(false);
  const off = ears.state === "off";

  // On a computer the cursor waits in the box. On a phone that would throw the keyboard up.
  useEffect(() => {
    if (!ready || !matchMedia("(pointer: fine)").matches) return;
    // Somebody using another button keeps their place.
    const at = document.activeElement;
    if (at && at !== document.body && !box.current?.form?.contains(at)) return;
    box.current?.focus({ preventScroll: true });
  }, [ready, taps]);

  return (
    <form
      className="tell"
      data-busy={!ready}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && words.trim()) onTell(words, off ? "typed" : "spoken", box.current);
      }}
    >
      <label htmlFor="words">What did he get wrong?</label>
      <div className="line" data-typed={words.trim() ? "" : undefined}>
        <button
          type="button"
          className="talk"
          data-ears={ears.state}
          aria-pressed={!off}
          onClick={() => {
            if (!off) ears.stop();
            else if (asked) ears.start();
            else setAsking(true);
          }}
        >
          <Icon name="mic" />
          {ears.state === "on" ? "Listening" : ears.state === "opening" ? "One second" : "Talk"}
        </button>
        <input
          id="words"
          ref={box}
          value={words}
          onChange={(event) => setWords(event.target.value)}
          placeholder={ears.state === "on" ? "Just say it" : ""}
          maxLength={MAX_WORDS}
          // Words typed while he is busy would be lost when the next step starts.
          readOnly={!ready}
          autoComplete="off"
          enterKeyHint="send"
        />
        <button type="submit" disabled={!ready}>
          Tell him
        </button>
      </div>
      <div className="taps">
        {taps.map((tap) => (
          <button
            type="button"
            key={tap}
            disabled={!ready}
            onClick={(event) => onTell(tap, "tapped", event.currentTarget)}
          >
            {tap}
          </button>
        ))}
        <button type="button" className="quiet" disabled={!ready} onClick={onLetHim}>
          Let him work it out
        </button>
      </div>
      {asking && (
        <BeforeHeListens
          onClose={(yes) => {
            setAsking(false);
            if (!yes) return;
            setAsked(true);
            ears.start();
          }}
        />
      )}
    </form>
  );
}

function BeforeHeListens({ onClose }: { onClose: (yes: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="paper"
      aria-labelledby="ask"
      onClose={() => onClose(dialog.current?.returnValue === "yes")}
    >
      <h2 id="ask">Is everyone happy to be heard?</h2>
      <p>
        The sound goes to AssemblyAI, which turns it into words, and its LLM Gateway works out which
        words are meant for him. First Day keeps what he writes in the notebook. It doesn't keep the
        sound.
      </p>
      <div className="row">
        <button type="button" className="yes" onClick={() => dialog.current?.close("yes")}>
          Yes, start listening
        </button>
        <button type="button" className="quiet" onClick={() => dialog.current?.close("no")}>
          Not now
        </button>
      </div>
    </dialog>
  );
}
