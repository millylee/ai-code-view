"""Local fixtures only. Never use a real GitHub token or contact a store."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import artifacts as build
import github_release as release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.rel = build.Release("1.0.4")
        self.head = "a" * 40
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.enterContext(patch("builtins.print"))
        self.gh = self.enterContext(patch.object(release, "gh"))
        self.api = self.enterContext(patch.object(release, "api"))

    def fixtures(self):
        for channel in build.CHANNELS:
            manifest = {"version": self.rel.version, "manifest_version": 3, "permissions": ["storage"]}
            if channel == "firefox":
                manifest["browser_specific_settings"] = {"gecko": {"id": build.GECKO}}
            with ZipFile(self.root / self.rel.archive(channel), "w") as z:
                z.writestr("manifest.json", json.dumps(manifest))
                for name in ["LICENSE.txt", "THIRD-PARTY-NOTICES.txt", "options.html", "background.js",
                             "content-scripts/content.js"]:
                    z.writestr(name, "fixture")
        with ZipFile(self.root / self.rel.archive("sources"), "w") as z:
            z.writestr("package.json", json.dumps({"version": self.rel.version}))
            for name in ["BUILD.md", ".gitignore", "LICENSE", "pnpm-lock.yaml", "wxt.config.ts",
                         "tests/extension.test.mjs", "docs/store/capture.mjs"]:
                z.writestr(name, "fixture")
        for name, data in build.metadata(self.root, self.rel, self.head).items():
            (self.root / name).write_bytes(data)
        assets = [{"name": name, "digest": "sha256:" + build.sha(self.root / name), "state": "uploaded"}
                  for name in release.release_files(self.rel)]
        self.api.return_value = {"tag_name": self.rel.tag, "draft": False, "prerelease": False, "assets": assets}
        return assets

    def test_version(self):
        for value in ["1.0", "01.0.4", "1.0.4-beta", "1.0.4.0", "1.0.4\n", "../1.0.4"]:
            with self.assertRaises(ValueError):
                build.Release(value)

    def test_protected_tag_must_match_package_and_main_and_live_commit(self):
        env = dict(GITHUB_REPOSITORY=release.REPO, GITHUB_REF_TYPE="tag", GITHUB_REF_PROTECTED="true",
                   GITHUB_REF_NAME=self.rel.tag, GITHUB_SHA=self.head)
        fake_os = SimpleNamespace(environ=env, getenv=env.get)
        with (patch.object(release, "os", fake_os), patch.object(build, "os", fake_os),
              patch.object(Path, "read_bytes", return_value=b'{"version":"1.0.4"}'),
              patch.object(release, "subprocess") as git):
            git.check_output.return_value = self.head
            git.run.return_value.returncode = 0
            self.api.return_value = {"object": {"type": "commit", "sha": self.head}}
            self.assertEqual(release.active_tag(), (self.rel, self.head))
            for key, bad in [("GITHUB_REF_TYPE", "branch"), ("GITHUB_REF_PROTECTED", "false"),
                             ("GITHUB_REF_NAME", "v1.0.5"), ("GITHUB_REPOSITORY", "other/repo")]:
                with patch.dict(env, {key: bad}), self.assertRaises(ValueError):
                    release.active_tag()
            git.run.return_value.returncode = 1
            with self.assertRaisesRegex(ValueError, "main"):
                release.active_tag()
            git.run.return_value.returncode = 0
            self.api.return_value["object"]["sha"] = "b" * 40
            with self.assertRaisesRegex(ValueError, "moved"):
                release.active_tag()

    def test_retry_selects_only_original_store_files(self):
        self.fixtures()
        for channel in build.CHANNELS:
            files = release.release_for_store(self.rel, self.head, channel, self.root)
            expected = [channel, "sources"] if channel == "firefox" else [channel]
            self.assertEqual(files, [self.root / self.rel.archive(c) for c in expected])
        self.assertTrue(all(c.args[:2] == ("release", "download") for c in self.gh.call_args_list))

    def test_retry_refuses_obsolete_release_or_changed_files(self):
        assets = self.fixtures()
        self.api.return_value["tag_name"] = "v1.0.5"
        with self.assertRaisesRegex(ValueError, "latest"):
            release.release_for_store(self.rel, self.head, "edge", self.root)
        self.gh.assert_not_called()
        self.api.return_value["tag_name"] = self.rel.tag
        with self.assertRaisesRegex(ValueError, "report.json"):
            release.release_for_store(self.rel, "b" * 40, "edge", self.root)
        assets[0]["digest"] = "sha256:bad"
        with self.assertRaisesRegex(ValueError, "assets"):
            release.release_for_store(self.rel, self.head, "chrome", self.root)

    def test_first_release_checks_uploaded_digests_before_publishing(self):
        assets = self.fixtures()
        draft = dict(isDraft=True, isPrerelease=False, assets=assets)
        self.gh.side_effect = [b"[[]]", b"", json.dumps(draft), b""]
        release.publish(self.rel, self.head, self.root)
        self.assertEqual([c.args[1] for c in self.gh.call_args_list[1:]], ["create", "view", "edit"])
        assets.pop()
        self.gh.side_effect = [b"[[]]", b"", json.dumps(draft)]
        with self.assertRaisesRegex(ValueError, "assets"):
            release.publish(self.rel, self.head, self.root)

    def test_no_replacement_of_existing_release(self):
        self.fixtures()
        self.gh.return_value = json.dumps([[self.api.return_value]])
        with patch.object(release, "download_release") as download:
            release.publish(self.rel, self.head, self.root)
            download.assert_called_once()
        self.gh.assert_called_once()

    def test_reject_tampering_and_path_traversal(self):
        self.fixtures()
        source = self.root / self.rel.archive("sources")
        with ZipFile(source, "a") as z:
            z.writestr("../outside.txt", "fixture")
        with self.assertRaisesRegex(ValueError, "report.json"):
            build.verify(self.root, self.rel, self.head)
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            build.validate_archive(source, self.rel, "sources")
        with self.assertRaisesRegex(ValueError, "Chromium"):
            build.validate_archive(self.root / self.rel.archive("firefox"), self.rel, "edge")


if __name__ == "__main__":
    unittest.main()
