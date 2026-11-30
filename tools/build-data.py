"""Trim the posewear catalogues into the compact data files the app ships.

Source of truth: https://posewear.pages.dev/assets/{poses,depths}.<hash>.json
Re-run: python tools/build-data.py   (downloads the two manifests, writes data/*.json)
"""
import json
import pathlib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SRC = {
    "pose": "https://posewear.pages.dev/assets/poses.2383bf449f.json",
    "depth": "https://posewear.pages.dev/assets/depths.3dbb4fd419.json",
}
UA = {"User-Agent": "Mozilla/5.0 posefit-build"}


def get(url):
    return json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=UA)).read())


def main():
    DATA.mkdir(exist_ok=True)
    poses = get(SRC["pose"])
    depths = get(SRC["depth"])["items"]
    out = {}
    for kind, items in (("pose", poses), ("depth", depths)):
        rows = []
        for it in items:
            angles = []
            for idx, a in enumerate(it.get("angles") or []):
                # pose line art: full image lives under o/ (.png), depth maps under d/img
                full = a.get("o") or a.get("i")
                if not full:
                    continue
                angles.append({"zh": a["zh"], "en": a["en"], "t": a["t"], "full": full, "ai": idx})
            if not angles:
                continue
            rows.append({
                "id": it["id"], "no": it.get("no"), "line": it.get("line", ""),
                "lineEn": it.get("lineEn", ""), "cat": it.get("cat", ""),
                "zh": it.get("zh", ""), "en": it.get("en", ""),
                "a": 1 if it.get("a") else 0, "angles": angles,
            })
        out[kind] = rows
    (DATA / "poses.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("pose", len(out["pose"]), "depth", len(out["depth"]),
          "bytes", (DATA / "poses.json").stat().st_size)


if __name__ == "__main__":
    main()
