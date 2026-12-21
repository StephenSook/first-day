#!/usr/bin/env python3
"""Makes the garden pictures and clips with Hedra. Run by hand, on one machine. The app never calls it.

  python3 scripts/make_clips.py wrong   # the pictures, then five clips of him getting it wrong
  python3 scripts/make_clips.py right   # five clips of him putting it right

Each clip starts on the picture the one before it ended on, so ten clips play as one scene.
Nothing is paid for twice: every job is in scripts/out/ledger.json before it is sent, with the
idempotency key it is sent with, and a run stops before it would pass CAP.

The clips in public/clips came from this on 2026-12-21 for $2.84. One picture (4-water-right) was
made a second time with the prompt below. ffmpeg then removed the sound and made them smaller.
"""

import json, os, pathlib, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

API = "https://api.hedra.com/v3"
CAP = 4.90  # dollars, for everything in the ledger together
IMG, VID = "nano-banana-3", "minimax-h3-max-turbo"
STYLE = ("Hand-drawn 2D animated film still for adults, clean ink lines, flat warm colours, plain background. "
         "One adult man about 30 with short brown hair, a green apron, a white shirt and brown boots, whole body in view. "
         "One small garden bed, one yellow sunflower plant, one stone gnome beside the bed. Fixed wide camera, daylight. "
         "No text, no letters, no logos, no other people. ")
KEEP = "Same man, same clothes, same garden, same camera and same drawing style as the reference pictures. "
START = "He stands beside the empty garden bed holding a shovel and smiles. The sunflower waits in a clay pot on the grass."
# step: (what the wrong picture shows, wrong movement, what the right picture shows, right movement)
STEPS = {
    "1-dig": ("He holds the shovel upside down: the metal blade is up in the air and he pokes the soil with the wooden handle.",
              "He turns the shovel upside down and pokes the soil with the wooden handle. Then he stops and looks at the viewer.",
              "The shovel is the right way up, its metal blade in the soil, and there is one round hole in the garden bed.",
              "He looks at the shovel, turns it the right way up and digs one round hole with the metal blade."),
    "2-plant": ("The sunflower is planted upside down in the hole: the yellow flower is buried and the bare roots stick straight up in the air.",
                "He takes the sunflower from its pot, turns it over and plants it upside down, roots in the air. Then he stops and looks at the viewer.",
                "The sunflower stands the right way up in the hole, roots down in the hole and yellow flower at the top.",
                "He pulls the plant out, turns it over and sets it in the hole with the roots down and the flower up."),
    "3-soil": ("A huge heap of soil covers the whole sunflower. Only the tip of one yellow petal shows at the top of the heap.",
               "He shovels far too much soil until the whole sunflower is buried under a big heap. Then he stops and looks at the viewer.",
               "The soil is flat and level around the bottom of the stem, and the whole sunflower stands clear above it.",
               "He brushes the heap of soil away until the soil is flat and the whole sunflower stands clear."),
    "4-water": ("He waters the stone gnome with a big metal watering can. Water pours on the gnome's head. The sunflower is dry and droops.",
                "He picks up a watering can and pours the water over the stone gnome, not the drooping plant. Then he stops and looks at the viewer.",
                "He waters the soil at the bottom of the upright sunflower with the metal watering can. The stone gnome stands in its usual place on the grass at the right front corner of the bed, and it is dry.",
                "He moves the watering can away from the gnome and pours the water on the soil under the sunflower."),
    "5-sun": ("A large brown cardboard box sits upside down over the sunflower and hides it completely. Bright sun is in the sky.",
              "He puts a large cardboard box over the sunflower and hides it from the sun. Then he stops and looks at the viewer.",
              "The cardboard box lies on the grass far from the bed. The tall sunflower stands in bright sun and the man smiles with open arms.",
              "He lifts the cardboard box off and puts it aside. The sunflower stands in the bright sun and he smiles."),
}
MOVE = "Fixed camera. Hand-drawn 2D animation. Slow, clear, large movements. Nobody speaks. No text. "


class Stop(Exception):
    pass


def key():
    found = os.environ.get("HEDRA_API_KEY", "").strip()
    if not found:
        raise Stop("HEDRA_API_KEY is not set.")
    return found


class Hedra:
    def __init__(self, k):
        self.k = k

    def call(self, method, path, body=None):
        req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None,
                                     headers={"Authorization": "Key " + self.k, "Content-Type": "application/json",
                                              "User-Agent": "first-day-clips"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise Stop(f"{method} {path}: HTTP {e.code} {e.read()[:400].decode(errors='replace')}") from None

    def download(self, url):  # the key never goes to the storage host
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "first-day-clips"}), timeout=120) as r:
            return r.read()


def money(d):
    """Find the dollar figure in an estimate or balance reply; stop if the shape is not the one we expect."""
    for k in ("estimated_cost", "cost", "amount", "price", "total", "balance", "available"):
        v = d.get(k)
        if isinstance(v, dict):
            return money(v)
        if v is not None:
            if str(d.get("currency", "USD")).upper() != "USD":
                raise Stop(f"Price is not in dollars: {d}")
            return float(v)
    raise Stop(f"Cannot read a price in: {json.dumps(d)[:400]}")


class Run:
    def __init__(self, api, out, wait=5):
        self.api, self.out, self.wait = api, pathlib.Path(out), wait
        self.out.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()  # clips run side by side; the ledger and the cap are shared
        self.path = self.out / "ledger.json"
        self.led = json.loads(self.path.read_text()) if self.path.exists() else {}

    def save(self):
        with self.lock:
            t = self.path.with_suffix(".tmp"); t.write_text(json.dumps(self.led, indent=1)); t.replace(self.path)

    def spent(self):  # every submitted job counts at the higher of its estimate and its charge
        return sum(max(j["estimate"], j.get("cost") or 0) for j in self.led.values())

    def job(self, name, model, inp, ext):
        j = self.led.get(name)
        if not j:
            est = money(self.api.call("POST", f"/models/{model}/estimate", {"input": inp}))
            with self.lock:  # check and reserve in one step, so side-by-side jobs cannot pass the cap together
                if self.spent() + est > CAP:
                    raise Stop(f"CAP: spent ${self.spent():.2f}, {name} costs ${est:.2f}, cap ${CAP:.2f}. Nothing sent.")
                # Written before the submit, so a lost reply is retried with the same idempotency key, never as a new job.
                j = self.led[name] = {"model": model, "estimate": est, "input": inp, "idem": f"first-day-{name}-{int(time.time())}"}
                self.save()
        if not j.get("job_id"):
            j["job_id"] = self.api.call("POST", f"/models/{j['model']}", {"input": j["input"], "idempotency_key": j["idem"]})["job_id"]
            j["sent"] = time.time(); self.save()
        if not j.get("asset_id"):
            end = time.time() + 1500
            while True:
                r = self.api.call("GET", f"/jobs/{j['job_id']}")
                if r["status"] in ("COMPLETED", "FAILED"):
                    break
                if time.time() > end:
                    raise Stop(f"{name}: still running as {j['job_id']}. Run the same stage again; it resumes.")
                time.sleep(self.wait)
            o = (r.get("outputs") or [{}])[0]
            j["cost"] = float(r["cost"]) if r.get("cost") is not None else None
            if r["status"] == "FAILED" or o.get("status") != "COMPLETED":
                j["error"] = r.get("error") or o.get("error"); self.save()
                raise Stop(f"{name}: failed: {j['error']}")
            (self.out / f"{name}.{ext}").write_bytes(self.api.download(o["url"]))
            j["seconds"] = round(time.time() - j["sent"]); j["asset_id"] = o["asset_id"]; self.save()
            print(f"  {name}: ${j['cost'] if j['cost'] is not None else j['estimate']} in {j['seconds']} s", flush=True)
        return {"source": "asset", "asset_id": j["asset_id"]}

    def still(self, name, text, refs):
        inp = {"prompt": STYLE + (KEEP if refs else "") + text, "aspect_ratio": "16:9", "resolution": "1K"}
        if refs:
            inp["images"] = refs
        return self.job(name, IMG, inp, "png")

    def stills(self):
        first = prev = self.still("0-start", START, [])
        pics = {"0-start": first}
        for s, (wrong, _, right, _) in STEPS.items():
            for kind, text in (("wrong", wrong), ("right", right)):
                n = f"{s}-{kind}"
                prev = pics[n] = self.still(n, text, [prev] if prev is first else [first, prev])
        return pics

    def clips(self, kind):
        pics, last, jobs = self.stills(), "0-start", []
        for s, (_, wmove, _, rmove) in STEPS.items():
            a, b = (last, f"{s}-wrong") if kind == "wrong" else (f"{s}-wrong", f"{s}-right")
            jobs.append((f"clip-{s}-{kind}", VID, {"prompt": MOVE + (wmove if kind == "wrong" else rmove), "resolution": "768p",
                     "duration_ms": 5000, "start_image": pics[a], "end_image": pics[b]}, "mp4"))
            last = f"{s}-right"
        with ThreadPoolExecutor(5) as pool:  # the pictures all exist by now, so the clips do not wait for each other
            for f in [pool.submit(self.job, *j) for j in jobs]:
                f.result()


if __name__ == "__main__":
    stage = sys.argv[1] if len(sys.argv) == 2 else ""
    if stage not in ("wrong", "right"):
        sys.exit(__doc__)
    try:
        run = Run(Hedra(key()), pathlib.Path(__file__).resolve().parent / "out")
        run.clips(stage)
        print(f"spent so far: ${run.spent():.2f} of ${CAP}")
    except Stop as problem:
        sys.exit(f"Stopped: {problem}")
