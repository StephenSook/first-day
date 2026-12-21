#!/usr/bin/env python3
"""Makes each job's pictures and clips with Hedra. Run by hand, on one machine. The app never calls it.

  python3 scripts/make_clips.py balance            # the wallet; makes nothing
  python3 scripts/make_clips.py <job> stills       # the eleven pictures only, to look at before any clip
  python3 scripts/make_clips.py <job> wrong        # the pictures, then five clips of him getting it wrong
  python3 scripts/make_clips.py <job> right        # five clips of him putting it right
  python3 scripts/make_clips.py <job> redo <name>  # keep a bad picture in the ledger as <name>-old-N, so
                                                   # the next run makes it again (its cost still counts)

<job> is garden, bread or fence. Each clip starts on the picture the one before it ended on, so ten
clips play as one scene. Nothing is paid for twice: every job is in scripts/out/ledger.json before it
is sent, with the idempotency key it is sent with, and a run stops before it would pass CAP. The ledger
holds every job ever sent, the garden's included, so CAP is the total for all of them.

The garden clips in public/clips came from this on 2026-12-21 for $2.84; bread and fence followed the same day. One picture (4-water-right) was
made a second time with the prompt below, and so was the fence's last clip (clip-5-finish-right).
ffmpeg then removed the sound and made them smaller.
The bread and fence jobs start from the garden's first picture, so he is the same man in every job.
"""

import json, os, pathlib, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

API = "https://api.hedra.com/v3"
CAP = 11.00  # dollars, for everything in the ledger together (Stephen raised it from $4.90 on 2026-12-21)
IMG, VID = "nano-banana-3", "minimax-h3-max-turbo"
LOOK = "Hand-drawn 2D animated film still for adults, clean ink lines, flat warm colours, plain background. "
MAN = "One adult man about 30 with short brown hair, a green apron, a white shirt and brown boots, whole body in view. "
RULES = "No text, no letters, no logos, no other people. "
MOVE = "Fixed camera. Hand-drawn 2D animation. Slow, clear, large movements. Nobody speaks. No text. "

# Each job: the scene for every picture, what the references keep, the first picture, and per step
# (what the wrong picture shows, the wrong movement, what the right picture shows, the right movement).
JOBS = {
    "garden": {
        "prefix": "",  # the garden's ledger names came first and have no prefix
        "scene": LOOK + MAN + "One small garden bed, one yellow sunflower plant, one stone gnome beside the bed. "
                 "Fixed wide camera, daylight. " + RULES,
        "keep": "Same man, same clothes, same garden, same camera and same drawing style as the reference pictures. ",
        "start": "He stands beside the empty garden bed holding a shovel and smiles. The sunflower waits in a clay pot on the grass.",
        "steps": {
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
        },
    },
    "bread": {
        "prefix": "bread/",
        "scene": LOOK + MAN + "A small home kitchen seen from the front: one wooden table in the middle, a tall white fridge on the left, "
                 "a white oven on the right, one window with a wide windowsill and sunlight behind the table. "
                 "Fixed wide camera, daylight. " + RULES,
        "keep": "Same man, same clothes, same kitchen, same camera and same drawing style as the reference pictures. ",
        "start": "He stands behind the table and smiles. On the table: one big empty mixing bowl, one paper bag of flour, one loaf tin "
                 "and a folded tea towel. A kitchen chair with a red cushion stands beside the table. The fridge and the oven are shut.",
        "steps": {
            "1-flour": ("He holds the open paper bag of flour upside down over his own head. A white cloud of flour covers his hair, face and shoulders. The mixing bowl on the table is still empty.",
                        "He lifts the bag of flour high and pours it over his own head, not into the bowl. Then he stops and looks at the viewer.",
                        "His hair and shoulders are clean. He pours flour from the paper bag into the big mixing bowl, and the bowl is half full of white flour.",
                        "He shakes the flour out of his hair, then pours the flour from the bag into the mixing bowl."),
            "2-knead": ("A round ball of pale dough sits on the table beside the bowl, untouched. He kneads the red cushion from the chair on the table with both fists instead.",
                        "He tips a ball of dough out of the bowl, then grabs the red cushion from the chair and kneads the cushion instead of the dough. Then he stops and looks at the viewer.",
                        "He kneads the ball of pale dough on the floured table with both hands. The red cushion is back on the chair.",
                        "He puts the red cushion back on the chair and kneads the dough with both hands, pressing and folding it."),
            "3-rise": ("The fridge door is wide open and frost covers its shelves. He puts the mixing bowl with the dough in it onto a cold shelf inside the fridge.",
                       "He puts the dough in the bowl, opens the fridge and puts the bowl on a cold shelf inside. Then he stops and looks at the viewer.",
                       "The fridge door is shut. The mixing bowl sits on the sunny windowsill under the tea towel, and the dough has risen into a big puffy dome above the rim.",
                       "He takes the bowl out of the fridge, shuts the door, sets the bowl on the sunny windowsill and covers it with the tea towel. The dough slowly rises."),
            "4-oven": ("The loaf tin, full of risen dough, sits on top of the shut oven, not inside it. He stands beside the oven with his arms folded, pleased.",
                       "He puts the risen dough in the loaf tin, sets the tin on top of the shut oven and folds his arms to wait. Then he stops and looks at the viewer.",
                       "Nothing is on top of the oven. The oven door is shut, and through its glass window the loaf tin sits on the middle shelf inside. He wears one thick oven glove.",
                       "He lifts the tin off the top of the oven, opens the oven door, slides the tin onto the shelf inside and shuts the door."),
            "5-slice": ("A golden-brown baked loaf sits on a wooden board on the table. He saws at it with a small soup spoon. The loaf is squashed flat in the middle and crumbs are everywhere.",
                        "He puts the baked loaf on a wooden board and tries to cut it with a small soup spoon, squashing it. Then he stops and looks at the viewer.",
                        "The golden loaf on the board is whole and round again. Three neat slices of bread lie beside it, a long bread knife rests on the board, and he smiles with open arms.",
                        "He puts the spoon down, cuts three neat slices with a long bread knife, lays the knife on the board and smiles."),
        },
    },
    "fence": {
        "prefix": "fence/",
        "scene": LOOK + MAN + "A small back yard: one short wooden picket fence of eight bare wooden boards across the middle, "
                 "green grass in front of it, one small tree on the left. Fixed wide camera. " + RULES,
        "keep": "Same man, same clothes, same yard, same fence, same camera and same drawing style as the reference pictures. ",
        "start": "Sunny daylight. He stands in front of the bare fence and smiles. On the grass: one open tin of bright blue paint, "
                 "one wide paintbrush, and a white mug of coffee on an upturned bucket.",
        "steps": {
            "1-dip": ("Sunny daylight. He dips the paintbrush into the white mug of coffee, not the blue paint. Brown coffee drips from the brush. The tin of blue paint sits untouched on the grass.",
                      "He picks up the brush and dips it into his mug of coffee instead of the paint tin. Then he stops and looks at the viewer.",
                      "Sunny daylight. He dips the brush into the open tin of bright blue paint and the bristles are blue. The coffee mug stands on the bucket.",
                      "He puts the mug down, shakes the coffee off the brush and dips it into the tin of blue paint."),
            "2-paint": ("Sunny daylight. A long bright blue stripe is painted across the green grass in front of the fence. All eight fence boards are still bare wood. He bends down with the blue brush at the grass.",
                        "He bends down and paints a long blue stripe across the grass, not the fence. Then he stops and looks at the viewer.",
                        "Sunny daylight. The grass is all green again. He paints the first fence board bright blue with a long upward stroke. One board is blue and seven are bare wood.",
                        "He looks at the grass, stands up and paints the first board of the fence blue with long upward strokes."),
            "3-rain": ("Dark grey clouds and heavy rain. He keeps painting the second fence board in the rain, and blue paint runs down the wet boards in streaks.",
                       "Dark clouds roll in and heavy rain falls, but he keeps painting while the blue paint runs down in streaks. Then he stops and looks at the viewer.",
                       "The rain has stopped and the sun is out. Two fence boards are smooth bright blue and six are bare wood. He stands back holding the brush.",
                       "He stops painting and waits as the rain stops and the sun comes out, then he smooths the two blue boards."),
            "4-wet": ("Sunny daylight. He leans on the two wet blue boards with both hands and forearms to rest. His hands, his white sleeves and the front of his apron are now striped bright blue.",
                      "He leans on the wet blue boards with both hands and arms to rest, then steps back, sees the blue stripes on his sleeves and looks at the viewer.",
                      "Sunny daylight. He stands one step away from the fence with his hands behind his back and does not touch it. His sleeves are clean white. Two boards are smooth bright blue.",
                      "He wipes his hands clean, steps away from the wet boards and waits with his hands behind his back."),
            "5-finish": ("Sunny daylight. The lid is on the paint tin and he gives a big thumbs up, but only two fence boards are blue and the other six are still bare wood.",
                         "He presses the lid onto the paint tin and gives a big thumbs up, though most of the fence is still bare wood. Then he stops and looks at the viewer.",
                         "Sunny daylight. All eight fence boards are bright blue. The lid is on the tin and he smiles with open arms.",
                         "He picks up the blue paint tin from the grass, dips the brush in it and paints the bare boards blue one by one, left to right. He does not touch the mug or the bucket. Then he puts the brush down and smiles with open arms."),
        },
    },
}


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
                j = self.led[name] = {"model": model, "estimate": est, "input": inp,
                                      "idem": f"first-day-{name.replace('/', '-')}-{int(time.time())}"}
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
            file = self.out / f"{name}.{ext}"
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(self.api.download(o["url"]))
            j["seconds"] = round(time.time() - j["sent"]); j["asset_id"] = o["asset_id"]; self.save()
            print(f"  {name}: ${j['cost'] if j['cost'] is not None else j['estimate']} in {j['seconds']} s", flush=True)
        return {"source": "asset", "asset_id": j["asset_id"]}

    def still(self, job, name, text, refs, keep):
        inp = {"prompt": job["scene"] + (keep if refs else "") + text, "aspect_ratio": "16:9", "resolution": "1K"}
        if refs:
            inp["images"] = refs
        return self.job(job["prefix"] + name, IMG, inp, "png")

    def stills(self, slug):
        job = JOBS[slug]
        if slug == "garden":
            first = self.still(job, "0-start", job["start"], [], "")
        else:  # the garden's first picture is the reference for the man, so he looks the same in every job
            man = self.still(JOBS["garden"], "0-start", JOBS["garden"]["start"], [], "")
            first = self.still(job, "0-start", job["start"], [man],
                               "The same man, in the same clothes and the same drawing style as the reference picture, now in a new place. ")
        prev, pics = first, {"0-start": first}
        for s, (wrong, _, right, _) in job["steps"].items():
            for kind, text in (("wrong", wrong), ("right", right)):
                n = f"{s}-{kind}"
                prev = pics[n] = self.still(job, n, text, [prev] if prev is first else [first, prev], job["keep"])
        return pics

    def clips(self, slug, kind):
        job = JOBS[slug]
        pics, last, jobs = self.stills(slug), "0-start", []
        for s, (_, wmove, _, rmove) in job["steps"].items():
            a, b = (last, f"{s}-wrong") if kind == "wrong" else (f"{s}-wrong", f"{s}-right")
            jobs.append((f"{job['prefix']}clip-{s}-{kind}", VID, {"prompt": MOVE + (wmove if kind == "wrong" else rmove),
                         "resolution": "768p", "duration_ms": 5000, "start_image": pics[a], "end_image": pics[b]}, "mp4"))
            last = f"{s}-right"
        with ThreadPoolExecutor(5) as pool:  # the pictures all exist by now, so the clips do not wait for each other
            for f in [pool.submit(self.job, *j) for j in jobs]:
                f.result()

    def redo(self, slug, name):
        full = JOBS[slug]["prefix"] + name
        with self.lock:
            if full not in self.led:
                raise Stop(f"{full} is not in the ledger.")
            n = 1
            while f"{full}-old-{n}" in self.led:
                n += 1
            self.led[f"{full}-old-{n}"] = self.led.pop(full); self.save()
        print(f"{full} kept as {full}-old-{n}; the next run makes it again.")


if __name__ == "__main__":
    args = sys.argv[1:]
    ok = (args == ["balance"] or (len(args) == 2 and args[0] in JOBS and args[1] in ("stills", "wrong", "right"))
          or (len(args) == 3 and args[0] in JOBS and args[1] == "redo"))
    if not ok:
        sys.exit(__doc__)
    try:
        run = Run(Hedra(key()), pathlib.Path(__file__).resolve().parent / "out")
        if args == ["balance"]:
            print("wallet:", json.dumps(run.api.call("GET", "/balance"))[:300])
        elif args[1] == "redo":
            run.redo(args[0], args[2])
        elif args[1] == "stills":
            run.stills(args[0])
        else:
            run.clips(args[0], args[1])
        print(f"spent so far: ${run.spent():.2f} of ${CAP:.2f}")
    except Stop as problem:
        sys.exit(f"Stopped: {problem}")
