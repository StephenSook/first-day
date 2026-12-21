import { JOBS } from "../jobs";
import { pictureFile } from "./assets";

/** The jobs he can be taught, each as its first picture. One tap starts that visit. */
export function Choose({ onPick }: { onPick: (job: string) => void }) {
  return (
    <ul className="jobs">
      {JOBS.map((job) => (
        <li key={job.slug}>
          <button type="button" onClick={() => onPick(job.slug)}>
            <img src={pictureFile(job, "start")} alt="" width={1344} height={768} />
            <span>{job.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
