"""Install the local models and demo clip listed in assets.json."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("DUBAHEAD_DATA", HERE / "data")).expanduser().resolve()


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(name, url, sha256):
    destination = DATA / name
    if destination.is_file() and digest(destination) == sha256:
        print("Verified", name, flush=True)
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    print("Downloading", name, flush=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        partial = Path(folder) / "download"
        subprocess.run([
            "curl", "--disable", "--fail", "--location", "--silent", "--show-error",
            "--proto", "=https", "--retry", "3", "--connect-timeout", "30",
            "--output", str(partial), url
        ], check=True)
        if digest(partial) != sha256:
            raise SystemExit(f"SHA-256 mismatch for {name}. Check the upstream file before retrying.")
        partial.replace(destination)


def install_translation():
    models = DATA / "models"
    with zipfile.ZipFile(models / "hi.zip") as archive:
        for name in ("en_hi/metadata.json", "en_hi/README.md", "en_hi/sentencepiece.model",
                     "en_hi/model/model.bin", "en_hi/model/shared_vocabulary.txt"):
            dest = models / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(name) as src, dest.open("wb") as out:
                shutil.copyfileobj(src, out)


if __name__ == "__main__":
    if not shutil.which("curl"):
        raise SystemExit("Install curl and add it to PATH before running setup.")
    assets = json.loads((HERE / "assets.json").read_text(encoding="utf-8"))
    for name, spec in assets.items():
        download(name, **spec)
    install_translation()
    print("Ready. Run python app.py --open")
