import type { CSSProperties } from "react";
import { JOBS } from "../jobs";
import type { Job } from "../jobs/types";
import { pictureFile, usePlayable } from "./assets";
import { remember } from "./entrance";

/** The jobs he can be taught, each as its first picture. One tap starts that visit. */
export function Choose({ onPick }: { onPick: (job: string) => void }) {
  return (
    <ul className="jobs">
      {JOBS.map((job, i) => (
        <Choice key={job.slug} item={job} i={i} onPick={onPick} />
      ))}
    </ul>
  );
}

export function Choice({
  item,
  i,
  onPick,
}: {
  item: Job;
  i: number;
  onPick: (job: string) => void;
}) {
  const job = usePlayable(item);
  if (!job) return null;
  return (
    // The cards land one after another.
    <li style={{ "--i": i } as CSSProperties}>
      <button
        type="button"
        onClick={(event) => {
          const card = event.currentTarget.querySelector("img");
          if (card) remember(card.getBoundingClientRect());
          onPick(job.slug);
        }}
      >
        <img src={pictureFile(job, "start")} alt="" width={1344} height={768} />
        <span>{job.title}</span>
      </button>
    </li>
  );
}
