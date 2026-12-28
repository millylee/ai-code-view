# Adapted from Yopo. Copyright (c) 2026, Milly. See scripts/ci/LICENSE.
# SPDX-License-Identifier: BSD-2-Clause
"""Offline tests. All network traffic, GitHub writes and credentials are mocked."""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import stores
from artifacts import Release


class TransportTests(unittest.TestCase):
    @patch("http.client.HTTPSConnection")
    def test_redirects_and_error_bodies_never_relayed(self, connect):
        response = connect.return_value.getresponse.return_value
        response.status = 302
        response.read.return_value = b"confidential response"
        with self.assertRaises(stores.RequestError) as exc:
            stores.request(stores.EDGE, "POST", stores.EDGE_PATH, {"Authorization": "ApiKey test"})
        self.assertNotIn("confidential", str(exc.exception))
        self.assertNotIn("ApiKey", str(exc.exception))
        connect.return_value.request.assert_called_once()
        response.read.assert_not_called()

    @patch("http.client.HTTPSConnection")
    def test_edge_location_only_supplies_operation_id(self, connect):
        response = connect.return_value.getresponse.return_value
        response.status = 202
        response.getheader.return_value = "https://other.invalid/operations/abc-123"
        result = stores.request(stores.EDGE, "POST", stores.EDGE_PATH, {}, allowed=(202,))
        self.assertEqual(result, {"op": "abc-123"})
        connect.assert_called_once_with(stores.EDGE, timeout=45)


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.rel = Release("1.0.4")
        self.chrome = {"itemId": stores.CHROME_ID, "publishedItemRevisionStatus": {
            "state": "PUBLISHED", "distributionChannels": [{"crxVersion": "1.0.3"}]}}
        self.addon = {"id": 42, "guid": stores.GECKO, "status": "public"}
        self.listing = {"count": 1, "results": [self.version("1.0.3", "public")]}
        self.head = "a" * 40
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.files = [Path(temp.name) / n for n in ("extension.zip", "source.zip")]
        for f in self.files:
            f.write_bytes(f.name.encode())
        env = dict(CWS_ACCESS_TOKEN="test", EDGE_CLIENT_ID="test",
                   EDGE_API_KEY="test", AMO_JWT_ISSUER="test", AMO_JWT_SECRET="test", GITHUB_RUN_ID="10")
        # Restoring the entire process environment on Windows can remove
        # intentionally empty Git configuration variables.
        self.env = env
        fake_os = SimpleNamespace(environ=env, getenv=env.get)
        self.start(patch.object(stores, 'os', fake_os))
        self.start(patch.object(stores, "active_tag", return_value=(self.rel, self.head)))
        self.release = self.start(patch.object(stores, "release_for_store", return_value=self.files))
        self.previous = self.start(patch.object(stores, "previous", return_value={}))
        self.api = self.start(patch.object(stores, "api"))
        self.send = self.start(patch.object(stores, "request"))
        self.start(patch("time.sleep"))
        self.start(patch("builtins.print"))

    @staticmethod
    def version(number, status):
        return {"id": 123, "version": number, "channel": "listed", "file": {"status": status}}

    def start(self, mock):
        self.addCleanup(mock.stop)
        return mock.start()

    def run_channel(self, channel):
        stores.submit(self.rel, self.head, channel, self.files)

    def states(self):
        return [c.args[1]["state"] for c in self.api.call_args_list]

    def paths(self):
        return [(c.args[1], c.args[2]) for c in self.send.call_args_list]

    def test_no_token_no_network(self):
        for ch, key in [("chrome", "CWS_CLIENT_ID"), ("edge", "EDGE_API_KEY"),
                        ("firefox", "AMO_JWT_SECRET")]:
            with patch.dict(self.env, {key: "", "CWS_ACCESS_TOKEN": ""}), self.assertRaisesRegex(ValueError, key):
                self.run_channel(ch)
            self.send.assert_not_called()
            self.api.assert_not_called()

    def test_chrome_poll_upload_then_submit(self):
        self.send.side_effect = [self.chrome, {"uploadState": "IN_PROGRESS"},
                                 {"lastAsyncUploadState": "IN_PROGRESS"},
                                 {**self.chrome, "lastAsyncUploadState": "SUCCEEDED"}, {"state": "PENDING_REVIEW"}]
        self.run_channel("chrome")
        self.assertEqual(self.states(), ["pending", "pending", "success"])
        url = "/v2/publishers/835a9d3b-73c7-4861-a521-67eab288c20f/items/diemcoeopjkfebcjlppfabjncmjefelm"
        self.assertEqual(self.paths()[1], ("POST", "/upload" + url + ":upload"))
        self.assertEqual(self.paths()[-1], ("POST", url + ":publish"))
        self.assertEqual(self.send.call_args.args[-1], {"publishType": "DEFAULT_PUBLISH", "skipReview": False})
        self.assertEqual(self.send.call_args.args[3], {"Authorization": "Bearer test"})

    def test_chrome_refresh_token(self):
        self.env.update(CWS_ACCESS_TOKEN="", CWS_CLIENT_ID="test", CWS_CLIENT_SECRET="secret",
                        CWS_REFRESH_TOKEN="test&token")
        self.send.side_effect = [{"access_token": "temporary"}, self.chrome,
                                 {"uploadState": "SUCCEEDED", "crxVersion": self.rel.version},
                                 self.chrome, {"state": "PUBLISHED"}]
        self.run_channel("chrome")
        self.assertEqual(self.paths()[0], ("POST", "/token"))
        self.assertIn(b"refresh_token=test%26token", self.send.call_args_list[0].args[4])
        self.assertEqual(self.send.call_args.args[3], {"Authorization": "Bearer temporary"})

    def test_chrome_wrong_publisher(self):
        self.env.update(CWS_PUBLISHER_ID="other")
        with self.assertRaisesRegex(ValueError, "publisher"):
            self.run_channel("chrome")
        self.send.assert_not_called()

    def test_chrome_invalid_upload_never_publishes(self):
        for state in ({"uploadState": "FAILED"}, {"uploadState": "SUCCEEDED", "crxVersion": "1.0.5"},
                      {"uploadState": "SUCCEEDED"}):
            self.send.side_effect = [self.chrome, state]
            with self.assertRaises(ValueError):
                self.run_channel("chrome")
        self.assertFalse(any(p.endswith(":publish") for _, p in self.paths()))

    def test_chrome_existing_review_does_not_upload(self):
        self.send.return_value = {**self.chrome, "submittedItemRevisionStatus": {
            "state": "PENDING_REVIEW", "distributionChannels": [{"crxVersion": "1.0.4"}]}}
        self.run_channel("chrome")
        self.assertEqual(self.states(), ["success"])
        self.assertEqual(len(self.paths()), 1)

    def test_chrome_new_review_during_upload_blocks_submission(self):
        self.send.side_effect = [self.chrome, {"uploadState": "IN_PROGRESS"}, {
            **self.chrome, "lastAsyncUploadState": "SUCCEEDED", "submittedItemRevisionStatus": {
                "state": "PENDING_REVIEW", "distributionChannels": [{"crxVersion": "1.0.5"}]}}]
        with self.assertRaisesRegex(ValueError, "review"):
            self.run_channel("chrome")
        self.assertFalse(any(p.endswith(":publish") for _, p in self.paths()))
        self.assertEqual(self.states(), ["pending"])

    def test_chrome_staged_pending_unknown_or_newer_block_upload(self):
        for state in ("STAGED", "PENDING_REVIEW", "UNKNOWN", "PUBLISHED"):
            self.send.return_value = {**self.chrome, "submittedItemRevisionStatus": {
                "state": state, "distributionChannels": [{"crxVersion": "1.0.5"}]}}
            with self.assertRaises(ValueError):
                self.run_channel("chrome")
        self.assertTrue(all(method == "GET" for method, _ in self.paths()))
        self.api.assert_not_called()

    def test_edge_separate_operation_ids(self):
        self.send.side_effect = [{"op":"zip-id"}, {"status":"InProgress"}, {"status":"Succeeded"},
                                 {"op":"submit-id"}, {"status":"Succeeded"}]
        self.run_channel("edge")
        self.assertEqual(self.states(), ["pending", "pending", "pending", "success"])
        self.assertEqual(self.paths()[-1], ("GET", stores.EDGE_PATH + "/operations/submit-id"))
        self.assertIn("43e92b2b-b6c9-46d9-98dd-af7a3801a2c9", self.paths()[0][1])
        self.assertEqual(self.send.call_args.args[3], {"Authorization": "ApiKey test", "X-ClientID": "test"})
        self.assertNotIn(stores.EDGE_ORIGIN, self.paths()[0][1])
        self.assertIn(stores.EDGE_ORIGIN, self.send.call_args_list[-2].args[4]["notes"])
        self.assertLess(len(stores.notes(self.rel, "Edge")), 2000)

    def test_edge_timeout_only_polls_on_retry(self):
        self.previous.return_value = {"state":"pending", "description":"Edge operation previous"}
        self.send.return_value = {"status":"Succeeded"}
        self.run_channel("edge")
        self.assertEqual(self.paths(), [("GET", stores.EDGE_PATH + "/operations/previous")])
        self.assertEqual(self.states(), ["success"])

    def test_edge_failed_upload_stops(self):
        self.send.side_effect = [{"op":"zip-id"}, {"status":"Failed"}]
        with self.assertRaises(stores.EdgeRejected):
            self.run_channel("edge")
        self.assertEqual(self.states(), ["pending", "failure"])
        self.assertEqual(len(self.paths()), 2)

    def test_firefox_listed_version_includes_source(self):
        self.send.side_effect = [self.addon, self.listing, {"uuid": "example-uuid"}, {"processed": False},
                                 {"processed": True, "valid": True, "channel": "listed", "submitted": False},
                                 self.listing, self.version("1.0.4", "unreviewed")]
        self.run_channel("firefox")
        self.assertEqual(self.states(), ["pending", "success"])
        self.assertIn(b"listed", self.send.call_args_list[2].args[4])
        self.assertIn("filter=all_without_unlisted", self.paths()[1][1])
        self.assertTrue(self.paths()[3][1].endswith("?full_check=true&addon=42"))
        self.assertEqual(self.paths()[-1], ("POST", "/api/v5/addons/addon/ai-code-view%40milly.me/versions/"))
        data = self.send.call_args.args[4]
        self.assertIn(b'name="source"; filename="source.zip"', data)
        self.assertIn(b"example-uuid", data)
        self.assertIn(b"pnpm build:firefox", data)
        self.assertIn(b"BUILD.md", data)
        self.assertNotIn(b"Yopo", data)

    def test_amo_unknown_listing_does_not_create_item(self):
        self.send.side_effect = stores.RequestError(404)
        with self.assertRaises(stores.RequestError):
            self.run_channel("firefox")
        self.assertEqual(self.paths(), [("GET", "/api/v5/addons/addon/ai-code-view%40milly.me/")])

    def test_amo_pending_same_version_already_submitted(self):
        self.send.side_effect = [{**self.addon, "status": "nominated"},
                                 {"count": 1, "results": [self.version("1.0.4", "unreviewed")]}]
        self.run_channel("firefox")
        self.assertEqual(self.states(), ["success"])
        self.assertTrue(all(method == "GET" for method, _ in self.paths()))

    def test_amo_block_conflicts_including_on_later_pages(self):
        for version, status in [("1.0.3", "unreviewed"), ("1.0.4", "disabled"), ("1.0.5", "public")]:
            self.send.side_effect = [self.addon, {**self.listing, "next": "https://untrusted.invalid", "count": 2},
                                     {"count": 2, "results": [self.version(version, status)]}]
            with self.assertRaises(ValueError):
                self.run_channel("firefox")
            self.assertTrue(self.paths()[-1][1].endswith("&page=2"))
        self.assertTrue(all(method == "GET" for method, _ in self.paths()))

    def test_firefox_validation_blocks_publish(self):
        self.send.side_effect = [self.addon, self.listing, {"uuid": "test"}, {"processed": True, "valid": False}]
        with self.assertRaisesRegex(ValueError, "validation"):
            self.run_channel("firefox")
        self.assertEqual(self.states(), [])
        self.assertEqual(len(self.paths()), 4)

    def test_duplicate_and_unknown_outcome_never_resubmit(self):
        for channel in stores.CHANNELS:
            self.previous.return_value = {"state":"success"}
            self.run_channel(channel)
            self.previous.return_value = {"state":"pending"}
            with self.assertRaisesRegex(ValueError, "Uncertain"):
                self.run_channel(channel)
        self.send.assert_not_called()

    def test_network_failure_not_treated_as_a_rejection(self):
        self.send.side_effect = [self.chrome, {"uploadState": "SUCCEEDED", "crxVersion": "1.0.4"},
                                 self.chrome, TimeoutError()]
        with self.assertRaises(TimeoutError):
            self.run_channel("chrome")
        self.assertEqual(self.states(), ["pending", "pending"])

    def test_ambiguous_upload_never_retried(self):
        self.send.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            self.run_channel("edge")
        self.assertEqual(self.states(), ["pending"])
        self.previous.return_value = self.api.call_args.args[1]
        with self.assertRaisesRegex(ValueError, "Uncertain"):
            self.run_channel("edge")
        self.send.assert_called_once()

    def test_known_rejection_allows_retry_but_poll_error_keeps_pending(self):
        self.send.side_effect = stores.RequestError(401)
        with self.assertRaises(stores.RequestError):
            self.run_channel("edge")
        self.assertEqual(self.states(), ["pending", "failure"])
        self.api.reset_mock()
        self.previous.return_value = {"state": "pending", "description": "Edge operation previous"}
        with self.assertRaises(stores.RequestError):
            self.run_channel("edge")
        self.api.assert_not_called()

    def test_manual_retry_only_runs_selected_channel(self):
        self.env.update(STORE_CHANNEL="firefox", GITHUB_EVENT_NAME="workflow_dispatch", RETRY_STORE="chrome")
        with self.assertRaisesRegex(ValueError, "trigger"):
            stores.main()
        self.release.assert_not_called()
        self.send.assert_not_called()
        self.env.update(RETRY_STORE="firefox")
        self.previous.return_value = {"state": "success"}
        stores.main()
        self.release.assert_called_once_with(self.rel, self.head, "firefox", Path("verified-release"))
        self.send.assert_not_called()

    def test_edge_location_does_not_redirect_credentials(self):
        self.assertRaises(ValueError, stores.identifier, "https://other.invalid/")
        self.assertRaises(ValueError, stores.identifier, "../other")


if __name__ == "__main__":
    unittest.main()
