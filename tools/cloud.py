"""Read unsorted photos from Merch Inventory's cloud, and write sorting results back.

Standard library only. Needs a .env file (default: tools/.env, never committed) with:
    MERCH_SUPABASE_URL=https://xxxx.supabase.co
    MERCH_SUPABASE_KEY=<publishable / anon key>
    MERCH_EMAIL=<the app account>
    MERCH_PASSWORD=<its password>

Commands:
    python tools/cloud.py pull [--out batch.json] [--photos DIR]
        Writes a sort batch in the same format as the app's Export (photos as data URLs).
        --photos also saves each photo as DIR/<item id>.jpg, handy for looking at them.
    python tools/cloud.py push results.json
        Puts each result on its item; the app turns them into suggestions on its next sync.

sort_with_soclaas.py --cloud does pull, sort and push in one go.
"""
import argparse
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ENV = os.path.join(HERE, ".env")


def load_env(path):
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


class Cloud:
    def __init__(self, env=DEFAULT_ENV):
        load_env(env)
        try:
            self.url = os.environ["MERCH_SUPABASE_URL"].rstrip("/")
            self.key = os.environ["MERCH_SUPABASE_KEY"]
            email, password = os.environ["MERCH_EMAIL"], os.environ["MERCH_PASSWORD"]
        except KeyError as e:
            sys.exit(f"Missing {e.args[0]} (put it in {env})")
        tok = self._req("POST", "/auth/v1/token?grant_type=password", {"email": email, "password": password}, auth=False)
        self.token = tok["access_token"]
        self.user = tok["user"]["id"]

    def _req(self, method, path, body=None, auth=True, raw=False):
        headers = {"apikey": self.key}
        if auth:
            headers["Authorization"] = f"Bearer {self.token}"
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                out = r.read()
        except urllib.error.HTTPError as e:
            sys.exit(f"Cloud error {e.code} on {path.split('?')[0]}: {e.read().decode(errors='replace')[:300]}")
        return out if raw else (json.loads(out) if out else None)

    def records(self, tbl):
        out, offset = [], 0
        while True:
            rows = self._req("GET", f"/rest/v1/records?tbl=eq.{tbl}&deleted=eq.false&select=id,data,updated_at&order=id&offset={offset}&limit=1000")
            out += rows
            if len(rows) < 1000:
                return out
            offset += 1000

    def photo(self, photo_id):
        return self._req("GET", f"/storage/v1/object/photos/{self.user}/{photo_id}", raw=True)

    def push(self, rows):
        for i in range(0, len(rows), 200):
            self._req("POST", "/rest/v1/rpc/push_records", {"rows": rows[i:i + 200]})


def unsorted(d):
    return not d.get("name") and not d.get("series") and not d.get("typeId") and d.get("photoId") \
        and not d.get("suggestion") and not d.get("sortResult")


def make_batch(cloud, photos_dir=None):
    items = [r["data"] | {"id": r["id"]} for r in cloud.records("items")]
    types = [r["data"] for r in cloud.records("types")]
    sorted_items = [d for d in items if d.get("name") or d.get("series") or d.get("typeId")]
    uniq = lambda xs: sorted({x.strip() for x in xs if x and x.strip()})
    todo = [d for d in items if unsorted(d)]
    out = []
    if photos_dir:
        os.makedirs(photos_dir, exist_ok=True)
    for n, d in enumerate(todo, 1):
        img = cloud.photo(d["photoId"])
        out.append({"id": d["id"], "photo": "data:image/jpeg;base64," + base64.b64encode(img).decode()})
        if photos_dir:
            open(os.path.join(photos_dir, d["id"] + ".jpg"), "wb").write(img)
        print(f"  downloaded {n}/{len(todo)}", end="\r")
    if todo:
        print()
    return {
        "app": "merch-inventory-sort-batch", "version": 1, "exportedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "types": [{"name": t["name"], "group": t.get("group", "")} for t in types],
        "series": uniq(d.get("series", "") for d in sorted_items),
        "characters": uniq(d.get("character", "") for d in sorted_items),
        "items": out,
    }


def push_results(cloud, results, model):
    """Writes each photo's result onto its item as sortResult; the app applies it on its next sync."""
    current = {r["id"]: r for r in cloud.records("items")}
    now = int(time.time() * 1000)
    rows = []
    for r in results:
        rec = current.get(r["id"])
        if not rec:
            continue
        data = rec["data"]
        data["sortResult"] = {"model": model, "turn": r.get("turn", 0), "objects": r.get("objects", []), "at": now, **({"error": r["error"]} if r.get("error") else {})}
        data["updatedAt"] = max(now, rec["updated_at"] + 1)
        rows.append({"tbl": "items", "id": r["id"], "data": data, "updated_at": data["updatedAt"], "deleted": False})
    cloud.push(rows)
    return len(rows)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env", default=DEFAULT_ENV)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pull")
    p.add_argument("--out", default="merch-sort-batch-cloud.json")
    p.add_argument("--photos")
    q = sub.add_parser("push")
    q.add_argument("results")
    args = ap.parse_args()
    cloud = Cloud(args.env)
    if args.cmd == "pull":
        batch = make_batch(cloud, args.photos)
        json.dump(batch, open(args.out, "w", encoding="utf-8"), ensure_ascii=False)
        print(f"{len(batch['items'])} unsorted photo(s) -> {args.out}")
    else:
        data = json.load(open(args.results, encoding="utf-8"))
        if data.get("app") != "merch-inventory-sort-results":
            sys.exit("That file is not a Merch Inventory sort results file.")
        n = push_results(cloud, data.get("results", []), data.get("model", "unknown model"))
        print(f"Sent {n} result(s). They show up in the app after its next sync.")


if __name__ == "__main__":
    main()
