#!/usr/bin/env python3
"""Build the installable Loopify ZIP with manifest.json at the archive root."""

import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = (
    "background.js",
    "deck.js",
    "editor.js",
    "shortcuts.js",
    "mixer.html",
    "mixer.js",
    "popup.html",
    "popup.js",
    "practice.html",
    "practice.js",
    "styles.css",
    "icons/wordmark.png",
)
DOCS = {"LICENSE": "LICENSE", "docs/QUICK-START.md": "QUICK-START.md"}


def package(destination: Path) -> None:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    if manifest["manifest_version"] != 3 or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", manifest["version"]):
        raise ValueError("Expected a Manifest V3 extension with a numeric version")
    required = {
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        *manifest["action"]["default_icon"].values(),
        *manifest["icons"].values(),
    }
    payload = {name: name for name in (*RUNTIME, *required, "manifest.json")} | DOCS
    for source in payload:
        if not (ROOT / source).is_file():
            raise FileNotFoundError(source)
    destination.parent.mkdir(parents=True, exist_ok=True)
    pending = destination.with_suffix(".tmp")
    try:
        with ZipFile(pending, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
            for source, name in sorted(payload.items(), key=lambda item: item[1]):
                entry = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, (ROOT / source).read_bytes(), compress_type=ZIP_DEFLATED)
        with ZipFile(pending) as archive:
            if archive.testzip() is not None or set(archive.namelist()) != set(payload.values()):
                raise ValueError("Archive payload failed verification")
        pending.replace(destination)
    finally:
        pending.unlink(missing_ok=True)
    print(f"{hashlib.sha256(destination.read_bytes()).hexdigest()}  {destination.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Destination ZIP path")
    package(parser.parse_args().output)
