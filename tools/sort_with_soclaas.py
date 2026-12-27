"""Mass sorting for Merch Inventory, run on a laptop.

1. In the app: Items -> Sort with AI -> Export. You get merch-sort-batch-....json.
2. Run:   python tools/sort_with_soclaas.py merch-sort-batch-....json
3. In the app: Sort with AI -> Import the merch-sort-results-....json this writes, then review.

Signed in to the cloud in the app? Skip the files:  python tools/sort_with_soclaas.py --cloud
(cloud details in tools/.env, see cloud.py). Results show up in the app after its next sync.

It sends each photo to a vision model on an OpenAI-style API (by default the NUS SoC
gateway, SoClaaS, model qwen3-vl:32b) and asks for every item in the photo: where it is,
what it is, which series and character. Photos with several items are cut into separate
items when the results are imported.

Getting things upright (needs Pillow, `pip install pillow`; without it only step 2 runs):
  1. the whole photo is checked once and turned the right way up,
  2. the items are found on the upright photo,
  3. each item is cut out and checked again on its own, since items in one shot can lie
     in different directions (figures in bags, things knocked over).

The key is read from the SOCLAAS_API_KEY environment variable, or from a .env file given
with --env. It is never written anywhere. Standard library only; Python 3.9+.
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

DEFAULT_BASE = "https://soclaas-api.comp.nus.edu.sg/v1"
DEFAULT_MODEL = "qwen3-vl:32b"

PROMPT = """You sort a collector's anime and game merchandise (谷子).
The photo shows one or more items laid out together. Find EVERY separate item.
Ignore the table, the floor, hands and packaging scraps that are not items.
Also ignore size references placed next to the goods: an ID or student card and an earphone case are not items.

For each item give:
- "bbox_2d": [x1, y1, x2, y2] around the whole item, on a 0-1000 scale of the image width and height.
- "type": exactly one of these types: {types}.
  If none fits, write "NEW: <short name>" (for example "NEW: Pin badge set").
- "series": the anime, game or franchise. Prefer a name from this list when it is the same series: {series}.
- "character": the character shown. Prefer a name from this list when it is the same character: {characters}.
- "pokemon": the Pokémon's English name if a Pokémon is shown, otherwise "".
- "name": a short label for the item, e.g. "Mio birthday badge".
- "confidence": 0 to 1, how sure you are about series and character together.
Read any printed text (logos, names, Japanese or Chinese) as clues. Use "" when you do not know; do not guess wildly.

Reply with a JSON array only, no other text:
[{{"bbox_2d":[...],"type":"...","series":"...","character":"...","pokemon":"","name":"...","confidence":0.8}}]"""

# Asking "which way is up?" about one picture gets poor answers. Showing the same picture turned four ways and asking
# which one is upright works much better, and asking twice and only acting when both answers agree avoids most mistakes.
TURN_WHOLE = """These four pictures are the SAME photo of a collector's goods, turned four different ways.
In which picture are most of the items upright: faces and heads at the top, feet and bases at the bottom, printed text readable?
Reply with the picture's number only: 1, 2, 3 or 4."""

TURN_ONE = """These four pictures show the SAME collectible item (a figure, plush, badge or similar, maybe inside a clear bag),
each turned a different way. In which picture does the item stand upright, the way it is displayed on a shelf:
head and face at the top, feet or base at the bottom?
Reply with the picture's number only: 1, 2, 3 or 4."""

try:
    from PIL import Image  # optional: only for turning photos and cutting items out for the second check
except ImportError:
    Image = None


def to_img(data_url):
    import base64, io
    return Image.open(io.BytesIO(base64.b64decode(data_url.split(",", 1)[1]))).convert("RGB")


def to_url(img, max_side=1280):
    import base64, io
    img = img.copy()
    img.thumbnail((max_side, max_side))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=88)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def turned(img, turn):
    """Turn clockwise by 0/90/180/270 degrees (Pillow turns the other way, hence the minus)."""
    return img.rotate(-turn, expand=True) if turn % 360 else img


def four_ways(img):
    """The picture turned 0, 90, 180 and 270 degrees clockwise, numbered 1-4 in a 2x2 grid."""
    from PIL import ImageDraw, ImageFont
    img = img.copy()
    img.thumbnail((360, 360))
    grid = Image.new("RGB", (800, 840), "white")
    d = ImageDraw.Draw(grid)
    try:
        font = ImageFont.truetype("arial.ttf", 28)
    except OSError:
        font = None
    for k, t in enumerate((0, 90, 180, 270)):
        cell = turned(img, t)
        x, y = (k % 2) * 400, (k // 2) * 420
        grid.paste(cell, (x + 20 + (360 - cell.width) // 2, y + 50 + (360 - cell.height) // 2))
        d.text((x + 10, y + 8), str(k + 1), fill="black", font=font)
    return grid


def which_way_up(base, key, model, prompt, img):
    """Degrees to turn clockwise. Asked twice; anything but two matching answers means leave it as it is."""
    url = to_url(four_ways(img), 800)
    picks = []
    for _ in range(2):
        text = re.sub(r"<think>.*?</think>", "", ask(base, key, model, prompt, url, timeout=240, max_tokens=6000), flags=re.S)
        m = re.search(r"\b([1-4])\b", text)
        picks.append(int(m.group(1)) if m else None)
    return (picks[0] - 1) * 90 if picks[0] and picks[0] == picks[1] else 0


def load_env(path):
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def ask(base, key, model, prompt, photo, timeout=180, max_tokens=1500):
    body = {
        "model": model,
        "temperature": 0.1,
        "max_tokens": max_tokens,
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": photo}},
        ]}],
    }
    req = urllib.request.Request(
        base.rstrip("/") + "/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)["choices"][0]["message"].get("content") or ""


def parse(text):
    """Pull the JSON array out of the reply, even when wrapped in ``` fences or extra words."""
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)
    start, end = text.find("["), text.rfind("]")
    if start < 0 or end < start:
        raise ValueError("no JSON array in reply")
    data = json.loads(text[start:end + 1])
    return data if isinstance(data, list) else [data]


def clean(obj, type_names):
    box = obj.get("bbox_2d") or obj.get("bbox") or [0, 0, 1000, 1000]
    try:
        x1, y1, x2, y2 = [min(1000.0, max(0.0, float(v))) for v in box[:4]]
    except (TypeError, ValueError):
        x1, y1, x2, y2 = 0, 0, 1000, 1000
    if x2 < x1: x1, x2 = x2, x1
    if y2 < y1: y1, y2 = y2, y1
    raw_type = str(obj.get("type") or "").strip()
    new_type = raw_type.upper().startswith("NEW:")
    type_name = raw_type[4:].strip() if new_type else raw_type
    # Match an existing type even if the model changed the capitals or dropped the bracket part.
    if not new_type and type_name not in type_names:
        low = {t.lower(): t for t in type_names}
        short = {t.split(" (")[0].lower(): t for t in type_names}
        type_name = low.get(type_name.lower()) or short.get(type_name.lower()) or type_name
        new_type = type_name not in type_names and bool(type_name)
    try:
        conf = max(0.0, min(1.0, float(obj.get("confidence", 0.5))))
    except (TypeError, ValueError):
        conf = 0.5
    s = lambda k: str(obj.get(k) or "").strip()
    return {
        "box": [round(x1 / 1000, 4), round(y1 / 1000, 4), round(x2 / 1000, 4), round(y2 / 1000, 4)],
        "name": s("name"), "series": s("series"), "character": s("character"), "pokemon": s("pokemon"),
        "type": type_name, "newType": new_type, "confidence": round(conf, 2), "turn": 0,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("batch", nargs="?", help="merch-sort-batch-....json exported from the app")
    ap.add_argument("--cloud", action="store_true", help="read unsorted photos from the app's cloud and send results back (needs tools/.env, see cloud.py)")
    ap.add_argument("--env", help=".env file holding SOCLAAS_API_KEY (and optionally SOCLAAS_BASE_URL)")
    ap.add_argument("--model", default=os.environ.get("SORT_MODEL", DEFAULT_MODEL))
    ap.add_argument("--workers", type=int, default=3, help="photos sent at the same time (default 3)")
    ap.add_argument("--out", help="where to write the results (default: next to the batch)")
    args = ap.parse_args()

    # Windows consoles can't always show 吧唧 / 立牌; never let printing crash a long run.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if args.env:
        load_env(args.env)
    key = os.environ.get("SOCLAAS_API_KEY")
    if not key:
        sys.exit("Set SOCLAAS_API_KEY, or pass --env path/to/.env")
    base = os.environ.get("SOCLAAS_BASE_URL", DEFAULT_BASE)

    if args.cloud:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import cloud as cloudlib
        cloud = cloudlib.Cloud()
        print("Fetching unsorted photos from the cloud ...")
        batch = cloudlib.make_batch(cloud)
        if not batch["items"]:
            print("Nothing to sort.")
            return
    elif args.batch:
        batch = json.load(open(args.batch, encoding="utf-8"))
        if batch.get("app") != "merch-inventory-sort-batch":
            sys.exit("That file is not a Merch Inventory sort batch.")
    else:
        sys.exit("Give a batch file, or use --cloud")
    types = batch.get("types", [])
    type_names = [t["name"] for t in types]
    listed = lambda xs: ", ".join(f'"{x}"' for x in xs[:150]) or "(none yet)"
    prompt = PROMPT.format(types=listed(type_names), series=listed(batch.get("series", [])), characters=listed(batch.get("characters", [])))
    items = batch.get("items", [])
    print(f"Sorting {len(items)} photo(s) with {args.model} ...")

    def one(it):
        for attempt in range(3):
            try:
                t0 = time.time()
                photo, whole = it["photo"], 0
                img = to_img(photo) if Image else None
                if img is not None:
                    # 1. the whole photo the right way up first
                    whole = which_way_up(base, key, args.model, TURN_WHOLE, img)
                    if whole:
                        img = turned(img, whole)
                        photo = to_url(img)
                # 2. find the items on the upright photo
                objs = [clean(o, type_names) for o in parse(ask(base, key, args.model, prompt, photo)) if isinstance(o, dict)]
                # 3. each item cut out and checked on its own
                if img is not None:
                    W, H = img.size
                    for o in objs:
                        x1, y1, x2, y2 = o["box"]
                        if (x2 - x1) * W < 16 or (y2 - y1) * H < 16:
                            continue
                        crop = img.crop((int(x1 * W), int(y1 * H), int(x2 * W), int(y2 * H)))
                        o["turn"] = which_way_up(base, key, args.model, TURN_ONE, crop)
                return {"id": it["id"], "turn": whole, "objects": objs, "seconds": round(time.time() - t0, 1)}
            except urllib.error.HTTPError as e:
                err = f"HTTP {e.code}"
                if e.code in (401, 403):
                    return {"id": it["id"], "objects": [], "error": err + " (check the key, or whether you need the NUS network/VPN)"}
            except Exception as e:  # noqa: BLE001 - keep going with the other photos
                err = f"{type(e).__name__}: {e}"
            time.sleep(2 * (attempt + 1))
        return {"id": it["id"], "objects": [], "error": err}

    results = []
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        for n, r in enumerate(pool.map(one, items), 1):
            results.append(r)
            what = (f"photo turned {r['turn']}°; " if r.get("turn") else "") + (r.get("error") or ", ".join(f'{o["type"] or "?"}: {o["character"] or o["name"] or "?"}' for o in r["objects"]) or "nothing found")
            print(f"  [{n}/{len(items)}] {len(r['objects'])} item(s) - {what}")

    found = sum(len(r["objects"]) for r in results)
    failed = sum(1 for r in results if r.get("error"))
    if args.cloud:
        n = cloudlib.push_results(cloud, results, args.model)
        print(f"Done: {found} item(s) found in {len(results)} photo(s){f', {failed} failed' if failed else ''}. Sent {n} result(s) to the cloud.")
        return

    out = args.out or re.sub(r"merch-sort-batch", "merch-sort-results", args.batch)
    if out == args.batch:
        out = os.path.splitext(args.batch)[0] + "-results.json"
    json.dump({"app": "merch-inventory-sort-results", "version": 1, "model": args.model,
               "sortedAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "results": results},
              open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    found = sum(len(r["objects"]) for r in results)
    failed = sum(1 for r in results if r.get("error"))
    print(f"Done: {found} item(s) found in {len(results)} photo(s){f', {failed} failed' if failed else ''}.")
    print(f"Import this file in the app: {out}")


if __name__ == "__main__":
    main()
