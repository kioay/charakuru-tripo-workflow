"""Restore the local workflow from the pinned official Charakuru ZIP."""
import argparse
import hashlib
import io
import json
import tempfile
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
PACKAGE = "charakuru-2.0.0-2026-12-06T10-31-10-566Z"
URL = f"https://github.com/nanocle/Charakuru/releases/download/v2.0.0/{PACKAGE}.zip"
SHA256 = "bfc440780d2ba1010171309bfbc43f7e2499c61e6bcd115a6d33e9c74cf9ba57"


def download():
    print("Downloading Charakuru 2.0.0 from nanocle/Charakuru ...", flush=True)
    with urlopen(URL, timeout=90) as response:
        return response.read()


def apply_changes(kit):
    changes = json.loads((ROOT / "changes.json").read_text(encoding="utf-8"))
    for name, change in changes.items():
        target = kit / name
        # Offsets count Unicode characters in the exact ZIP, including CRLF.
        text = target.read_bytes().decode("utf-8")
        for offset, removed, insert in reversed(change["edits"]):
            text = text[:offset] + insert + text[offset + removed:]
        data = text.encode("utf-8")
        if hashlib.sha256(data).hexdigest() != change["sha256"]:
            raise SystemExit(f"Patch verification failed: {name}")
        target.write_bytes(data)
    for name in ("server-studio.mjs", "scripts/studio-retry.mjs"):
        with (kit / name).open("xb") as target:
            target.write((ROOT / "additions" / name).read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?", help="Local official v2.0.0 ZIP")
    args = parser.parse_args()
    destination = ROOT / "Charakuru"
    if destination.exists():
        raise SystemExit("Charakuru already exists. Use a fresh checkout to install again.")
    data = args.archive.read_bytes() if args.archive else download()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise SystemExit("Wrong ZIP. Use the named release asset shown in README.md.")
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        with ZipFile(io.BytesIO(data)) as archive:
            archive.extractall(temp)
        kit = Path(temp) / PACKAGE
        apply_changes(kit)
        (kit / "start-mac.command").chmod(0o755)
        kit.rename(destination)
    print(f"Installed and verified: {destination}")


if __name__ == "__main__":
    main()
