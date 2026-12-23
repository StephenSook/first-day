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
  const form = useRef<HTMLFormElement>(null);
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

  // On a phone his notebook is a sheet along the bottom, and on a short phone it sat over the short
  // answers. Each new question lifts the ways to answer it above the sheet, but never so far that
  // his words leave the top of the screen: on the smallest phones the first answers show and the
  // rest are a short scroll away. The room kept above the sheet is the form's scroll-margin-bottom,
  // which only the phone layout sets. While the picked job is still growing into the scene, it waits.
  useEffect(() => {
    const el = form.current;
    if (!ready || !el) return;
    const room = parseFloat(getComputedStyle(el).scrollMarginBottom) || 0;
    if (room === 0) return;
    const world = el.closest(".world");
    const lift = () => {
      if (world?.hasAttribute("data-arriving")) return false;
      const need = el.getBoundingClientRect().bottom + room - innerHeight;
      const words = document.querySelector(".says")?.getBoundingClientRect().top ?? need;
      // Above the top already (the page was scrolled, or the phone turned): back to his words.
      const by = words < 0 ? words : Math.max(0, Math.min(need, words));
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (by !== 0) scrollBy({ top: by, behavior: still ? "auto" : "smooth" });
      return true;
    };
    if (lift() || !world) return;
    const watch = new MutationObserver(() => lift() && watch.disconnect());
    watch.observe(world, { attributes: true, attributeFilter: ["data-arriving"] });
    return () => watch.disconnect();
  }, [ready, taps]);

  return (
    <form
      ref={form}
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
