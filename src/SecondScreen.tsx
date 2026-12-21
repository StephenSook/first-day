import { useEffect, useRef } from "react";
import { renderSVG } from "uqr";
import { CopyLink } from "./CopyLink";

/** A code to scan, so a phone and a big screen can share one visit. */
export function SecondScreen({ link, onClose }: { link: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="paper" aria-labelledby="second" onClose={onClose}>
      <h2 id="second">Use two screens</h2>
      <p>Scan this with a phone. Both screens show the same moment, and either one can answer.</p>
      <img
        src={`data:image/svg+xml,${encodeURIComponent(renderSVG(link, { border: 2 }))}`}
        alt=""
      />
      <div className="row">
        <CopyLink link={link}>Copy the link</CopyLink>
        <form method="dialog">
          <button className="quiet">Close</button>
        </form>
      </div>
    </dialog>
  );
}
