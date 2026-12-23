import { useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "../convex/_generated/api";
import { JOBS } from "../jobs";
import { LEDGER, dollars, shotsFor, totals, type Entry } from "./ledger";

const cost = ({ cost, seconds }: Entry) => `${dollars(cost)}, ready in ${seconds} s`;
const scripted = JOBS.filter((job) => !job.media);

/** Where the pictures, clips and his voice came from, with what each Hedra job cost. */
export function MadePage() {
  const sum = totals(LEDGER);
  const asked = useQuery(api.work.tally);
  useEffect(() => {
    document.title = "How he was made · First Day";
  }, []);
  return (
    <div className="made">
      <header>
        <a className="mark" href="/">
          First Day
        </a>
      </header>
      <main>
        <h1>How he was made</h1>
        <p className="lead">
          A script made every picture and clip before anybody visits. The app never calls Hedra
          while you visit. Each cost below is what Hedra charged for that job.
        </p>
        {/* Always here, as the box to type a job is always on the first screen. The counts wait
            for the backend in their own place, so the numbers under them never move. */}
        <p className="lead">
          The one exception is a job a family types in on the first screen. Before that visit
          starts, AssemblyAI&apos;s LLM Gateway writes its five steps and Hedra draws them.{" "}
          <span style={asked ? undefined : { visibility: "hidden" }}>
            So far {asked?.jobs ?? 0} asked for, {asked?.made ?? 0} made,{" "}
            {dollars(asked?.dollars ?? 0)} charged by Hedra.
          </span>
        </p>
        <dl className="tiles">
          <div>
            <dt>Hedra jobs</dt>
            <dd>{sum.jobs}</dd>
          </div>
          <div>
            <dt>Charged by Hedra</dt>
            <dd>{dollars(sum.dollars)}</dd>
          </div>
          <div>
            <dt>
              Pictures, by <span className="model">{sum.pictureModels.join(" and ")}</span>
            </dt>
            <dd>{sum.pictures}</dd>
          </div>
          <div>
            <dt>
              Clips, by <span className="model">{sum.clipModels.join(" and ")}</span>
            </dt>
            <dd>{sum.clips}</dd>
          </div>
        </dl>
        <ul className="how">
          <li>
            {sum.madeAgain} came out wrong and were made again. Their first tries count in the
            totals too.
          </li>
          <li>
            Each clip starts on one picture and ends on the next, so the clips play as one scene.
          </li>
          <li>
            The calls: <code>POST /v3/models/{"{model}"}/estimate</code>, then{" "}
            <code>POST /v3/models/{"{model}"}</code>, then <code>GET /v3/jobs/{"{id}"}</code> until
            it is done. The script is <code>scripts/make_clips.py</code>.
          </li>
          <li>
            AssemblyAI text to speech read each of his lines ahead of time. A job a family types
            uses only the lines that fit every job. When you talk, AssemblyAI turns your words into
            text as you speak. First Day never stores sound.
          </li>
          <li>
            When his word lists miss a sentence, claude-haiku-4-5 on AssemblyAI&apos;s LLM Gateway
            says whether it corrects him. In 750 tests with sentences written by AI models, he acts
            on 418 of 420 corrections somebody sends, against 342 with the lists alone. For talk the
            microphone overhears, the gateway took none of 330 tests of chat for a correction, where
            the lists took 24. When it can&apos;t answer, the lists decide.
          </li>
        </ul>
        {scripted.map((job) => (
          <section key={job.slug} aria-labelledby={`made-${job.slug}`}>
            <h2 id={`made-${job.slug}`}>{job.title}</h2>
            <ul className="shots">
              {shotsFor(job, LEDGER).map((shot) => (
                <li key={shot.name}>
                  <figure>
                    {shot.clip ? (
                      <video
                        src={shot.clip}
                        poster={shot.picture}
                        preload="none"
                        controls
                        muted
                        playsInline
                        width={1344}
                        height={768}
                      />
                    ) : (
                      <img src={shot.picture} alt="" width={1344} height={768} loading="lazy" />
                    )}
                    <figcaption>
                      <span className="words">{shot.words}</span>
                      <span>Picture: {cost(shot.pictureMade)}</span>
                      {shot.clipMade && <span>Clip: {cost(shot.clipMade)}</span>}
                    </figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
    </div>
  );
}
