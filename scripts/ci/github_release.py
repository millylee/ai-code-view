"""Publish and retrieve verified release files without executing archive contents."""
# Portions Copyright (c) 2026, Milly. BSD-2-Clause, see scripts/ci/LICENSE.

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from artifacts import CHANNELS, DIST, GECKO, check, checkout_release, sha, verify

REPO = "millylee/ai-code-view"


def gh(*args, data=None):
    result = subprocess.run(["gh", *args], input=data, capture_output=True, timeout=180)
    if result.returncode:
        raise RuntimeError(f"GitHub {args[0]} request failed (exit {result.returncode}). Check workflow permissions.")
    return result.stdout


def api(path, body=None):
    args = ["api", f"repos/{REPO}/{path}"]
    if body is not None:
        args += ["--method", "POST", "--input", "-"]
    return json.loads(gh(*args, data=json.dumps(body).encode() if body is not None else None))


def active_tag():
    env = os.environ
    check(env["GITHUB_REPOSITORY"] == REPO and env["GITHUB_REF_TYPE"] == "tag"
          and env.get("GITHUB_REF_PROTECTED") == "true", "Requires a protected tag in the release repository")
    rel = checkout_release()
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    check(env["GITHUB_SHA"] == head, "Checkout does not match event commit")
    check(subprocess.run(["git", "merge-base", "--is-ancestor", head, "origin/main"]).returncode == 0,
          "Release commit must belong to main")
    obj = api("git/ref/tags/" + rel.tag)["object"]
    if obj["type"] == "tag":
        obj = api("git/tags/" + obj["sha"])["object"]
    check(obj["type"] == "commit" and obj["sha"] == head, "Tag was moved")
    return rel, head


def release_files(rel):
    return [*rel.archives, "report.json", "SHA256SUMS"]


def verify_assets(assets, directory, rel):
    uploaded = {a["name"]: a["digest"] for a in assets if a["state"] == "uploaded"}
    check(uploaded == {name: "sha256:" + sha(directory / name) for name in release_files(rel)},
          "GitHub Release assets are incomplete or differ from the verified files")


def download_release(rel, head, directory):
    remote = api("releases/latest")
    check(remote["tag_name"] == rel.tag and not remote["prerelease"] and not remote["draft"],
          "Only the latest published stable release can be submitted")
    directory.mkdir(exist_ok=True)
    args = ["release", "download", rel.tag, "--repo", REPO, "--dir", str(directory)]
    for name in release_files(rel):
        args.extend(["--pattern", name])
    gh(*args)
    verify_assets(remote["assets"], directory, rel)
    verify(directory, rel, head)


def release_for_store(rel, head, channel, directory):
    check(channel in CHANNELS, "Unknown store")
    download_release(rel, head, directory)
    targets = [channel, "sources"] if channel == "firefox" else [channel]
    return [directory / rel.archive(target) for target in targets]


def publish(rel, head, directory):
    pages = json.loads(gh("api", "--paginate", "--slurp", f"repos/{REPO}/releases?per_page=100"))
    for entry in (r for page in pages for r in page):
        tag = entry["tag_name"]
        if tag == rel.tag:
            # Re-running a workflow may change ZIP timestamps. Never replace published files.
            check(not entry["draft"], "Existing draft requires inspection before retrying")
            with TemporaryDirectory() as tmp:
                download_release(rel, head, Path(tmp))
            print("Verified existing Release. No assets overwritten.")
            return
        if not entry["draft"] and not entry["prerelease"]:
            previous = tuple(map(int, tag.removeprefix("v").split(".")))
            check(tuple(map(int, rel.version.split("."))) > previous, "Refusing to publish an older version")

    verify(directory, rel, head)
    gh("release", "create", rel.tag, "--repo", REPO, "--draft", "--verify-tag",
       "--title", "AI Code View " + rel.version, "--generate-notes",
       *(str(directory / name) for name in release_files(rel)))
    draft = json.loads(gh("release", "view", rel.tag, "--repo", REPO, "--json", "assets,isDraft,isPrerelease"))
    check(draft["isDraft"] and not draft["isPrerelease"], "Unexpected draft state")
    verify_assets(draft["assets"], directory, rel)
    gh("release", "edit", rel.tag, "--repo", REPO, "--draft=false", "--latest")
    verify_assets(api("releases/tags/" + rel.tag)["assets"], directory, rel)
    print(f"Published https://github.com/{REPO}/releases/tag/{rel.tag}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-tag", action="store_true")
    args = parser.parse_args()
    rel, head = active_tag()
    if args.check_tag:
        print(f"Verified {rel.tag} at {head}")
        return
    check(os.environ["GITHUB_EVENT_NAME"] == "push", "Only tag pushes create releases")
    publish(rel, head, DIST)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        sys.exit(str(exc))
