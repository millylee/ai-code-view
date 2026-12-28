"""Validate WXT output and rebuild the Firefox review archive without credentials."""
# Portions Copyright (c) 2026, Milly. BSD-2-Clause, see scripts/ci/LICENSE.

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile


CHANNELS = ("chrome", "edge", "firefox")
GECKO = "ai-code-view@milly.me"
DIST = Path(".output/ci")


def check(condition, message):
    if not condition:
        raise ValueError(message)


@dataclass(frozen=True)
class Release:
    version: str

    def __post_init__(self):
        check(re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", self.version),
              "Expected a stable X.Y.Z version")

    @property
    def tag(self):
        return "v" + self.version

    def archive(self, target):
        return f"ai-code-view-{self.version}-{target}.zip"

    @property
    def archives(self):
        return [self.archive(target) for target in (*CHANNELS, "sources")]


def checkout_release():
    rel = Release(json.loads(Path("package.json").read_bytes())["version"])
    if os.getenv("GITHUB_REF_TYPE") == "tag":
        check(os.environ["GITHUB_REF_NAME"] == rel.tag, "Tag must equal v + package.json version")
    return rel


def validate_archive(path, rel, target):
    with ZipFile(path) as z:
        names = z.namelist()
        check(len(set(n.casefold() for n in names)) == len(names), "Duplicate archive path")
        for entry in z.infolist():
            name = entry.filename
            p = PurePosixPath(name)
            check(not p.is_absolute() and ".." not in p.parts and ":" not in name and "\\" not in name
                  and (entry.external_attr >> 16) & 0o170000 != 0o120000, "Unsafe archive path")
            check(not {"node_modules", ".git", ".wxt", ".output", "__pycache__"}.intersection(p.parts)
                  and not p.name.startswith(".env") and p.suffix.lower() not in {".pem", ".key", ".pfx", ".pyc"},
                  "Unexpected build or credential file")
        check(z.testzip() is None, "ZIP checksum failure")
        if target == "sources":
            check(not any(n.startswith(("scripts/ci/", ".github/")) for n in names), "Unexpected CI files")
            check({"BUILD.md", ".gitignore", "LICENSE", "package.json", "pnpm-lock.yaml", "wxt.config.ts",
                   "tests/extension.test.mjs", "docs/store/capture.mjs"}.issubset(names)
                  and json.loads(z.read("package.json"))["version"] == rel.version, "Wrong Firefox sources")
            return
        check({"manifest.json", "LICENSE.txt", "THIRD-PARTY-NOTICES.txt", "options.html", "background.js",
               "content-scripts/content.js"}.issubset(names), "Missing extension files")
        m = json.loads(z.read("manifest.json"))
        check(m["manifest_version"] == 3 and m["version"] == rel.version, "Wrong extension version")
        check(m["permissions"] == ["storage"] and not set(m).intersection(
            {"key", "update_url", "host_permissions", "optional_permissions", "optional_host_permissions"}),
            "Unexpected permissions or signing configuration")
        if target == "firefox":
            check(m["browser_specific_settings"]["gecko"]["id"] == GECKO, "Wrong Gecko ID")
        else:
            check("browser_specific_settings" not in m, "Expected Chromium build")


def compare_files(path, built):
    with ZipFile(path) as z:
        files = {p.relative_to(built).as_posix() for p in built.rglob("*") if p.is_file()}
        check(files == {e.filename for e in z.infolist() if not e.is_dir()}, "ZIP file list differs from build")
        for name in files:
            check(z.read(name) == (built / name).read_bytes(), f"Build differs at {name}")
        print(f"Matched all {len(files)} files in {path.name}")


def rebuild_firefox(directory, rel):
    pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
    check(pnpm, "pnpm required")
    with tempfile.TemporaryDirectory(prefix="amo-", dir=os.getenv("RUNNER_TEMP")) as temp:
        with ZipFile(directory / rel.archive("sources")) as z:
            z.extractall(temp)
        subprocess.run([pnpm, "install", "--frozen-lockfile"], cwd=temp, check=True)
        subprocess.run([pnpm, "build:firefox"], cwd=temp, check=True)
        compare_files(directory / rel.archive("firefox"), Path(temp) / ".output/firefox-mv3")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def metadata(directory, rel, head):
    hashes = {name: sha(directory / name) for name in rel.archives}
    report = json.dumps({"tag": rel.tag, "version": rel.version, "commit": head, "sha256": hashes}, indent=2) + "\n"
    hashes["report.json"] = hashlib.sha256(report.encode()).hexdigest()
    sums = "".join(f"{digest}  {name}\n" for name, digest in hashes.items())
    return {"report.json": report.encode(), "SHA256SUMS": sums.encode()}


def verify(directory, rel, head):
    for name, content in metadata(directory, rel, head).items():
        check((directory / name).read_bytes() == content, f"Wrong commit, version or checksum in {name}")
    for target in (*CHANNELS, "sources"):
        validate_archive(directory / rel.archive(target), rel, target)


def collect():
    rel = checkout_release()
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    DIST.mkdir()
    for name in rel.archives:
        shutil.copyfile(DIST.parent / name, DIST / name)
    for name, content in metadata(DIST, rel, head).items():
        (DIST / name).write_bytes(content)
    verify(DIST, rel, head)
    for channel in CHANNELS:
        compare_files(DIST / rel.archive(channel), DIST.parent / f"{channel}-mv3")
    rebuild_firefox(DIST, rel)


if __name__ == "__main__":
    collect()
