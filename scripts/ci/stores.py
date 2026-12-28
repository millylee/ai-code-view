# Adapted from Yopo. Copyright (c) 2026, Milly. See scripts/ci/LICENSE.
# SPDX-License-Identifier: BSD-2-Clause
"""Distribution APIs for updates to AI Code View's existing store items only."""
import base64
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sys
import time
from urllib.parse import quote, urlencode, urlsplit

from github_release import (CHANNELS, GECKO, REPO, active_tag, api, check, gh,
                            release_for_store)

CHROME_ID = "diemcoeopjkfebcjlppfabjncmjefelm"
CHROME_PUBLISHER = "835a9d3b-73c7-4861-a521-67eab288c20f"
EDGE_PRODUCT = "43e92b2b-b6c9-46d9-98dd-af7a3801a2c9"
EDGE_ORIGIN = "kchlpiplbhflmfclcjgkdkcbnplmlojl"
CHROME = "chromewebstore.googleapis.com"
EDGE = "api.addons.microsoftedge.microsoft.com"
FIREFOX = "addons.mozilla.org"
AMO = "/api/v5/addons"
EDGE_PATH = f"/v1/products/{EDGE_PRODUCT}/submissions"
PROVIDERS = {"chrome": CHROME, "edge": EDGE, "firefox": FIREFOX}


class RequestError(RuntimeError):
    def __init__(self, code):
        self.code = code
        super().__init__(f"Store returned HTTP {code}. Check the provider's dashboard.")


class EdgeRejected(RuntimeError):
    """An operation explicitly failed, so no submission is pending."""


def required(key):
    result = os.getenv(key, "").strip()
    check(result, f"Missing {key}. Configure the channel's GitHub environment, then retry only this channel.")
    return result


def request(host, method, path, headers, content=None, content_type="application/json", allowed=(200,)):
    # Never follow redirects carrying store credentials. Do not log response bodies.
    check(host in {*PROVIDERS.values(), "oauth2.googleapis.com"}, "Untrusted endpoint")
    check(path.startswith("/") and not path.startswith("//"), "Invalid path")
    data = json.dumps(content).encode() if isinstance(content, dict) else content
    connection = http.client.HTTPSConnection(host, timeout=45)
    try:
        check(all(not re.search(r"[\r\n]", value) for value in headers.values()), "Invalid store header")
        connection.request(method, path, body=data, headers={
            "User-Agent": "AI-Code-View-release/1", "Accept": "application/json",
            "Content-Type": content_type, **headers})
        response = connection.getresponse()
        if response.status not in allowed:
            raise RequestError(response.status)
        # Only POST starts an operation. Edge also returns 202 while polling
        # a known operation, sometimes with no Location or response body.
        if response.status == 202 and host == EDGE and method == "POST":
            location = response.getheader("Location", "")
            return {"op": identifier(urlsplit(location).path.rstrip("/").rsplit("/", 1)[-1])}
        raw = response.read(4_194_305)
        check(len(raw) <= 4_194_304, "Store response too large")
        return json.loads(raw) if raw.strip() else {}
    finally:
        connection.close()


def identifier(value):
    check(isinstance(value, str) and re.fullmatch(r"[0-9a-zA-Z_-]{1,72}", value),
          "Missing or invalid store operation identifier")
    return value


def poll(fetch, done, delay=8, attempts=45):
    for i in range(attempts):
        if i:
            time.sleep(delay)
        result = fetch()
        if done(result):
            return result
    raise RuntimeError("Operation is still pending. Check its status before retrying.")


def notes(rel, browser):
    instructions = (
        f"AI Code View {rel.version}. Open https://github.com/microsoft/vscode in a wide "
        "desktop window and reload. Hover over Read next to the green Code button to see the menu. "
        "Choose a service to open the repository. The URL includes the repository owner and name. "
        "Click the extension icon to configure sites and shortcuts. Preferences use storage.sync."
    )
    if browser == "Edge":
        return instructions + f" Edge extension ID: {EDGE_ORIGIN}."
    return instructions + (
        " To reproduce the Firefox build, extract the source ZIP including .gitignore. "
        "Use Windows x64, Node.js 24.16.0 and pnpm 10.11.1. In the source root run "
        "pnpm install --frozen-lockfile and then pnpm build:firefox. Compare .output/firefox-mv3/ "
        "to the contents of the submitted ZIP. See BUILD.md in the source archive."
    )


def chrome_token():
    access = os.getenv("CWS_ACCESS_TOKEN", "").strip()
    if access:
        return access
    fields = dict(client_id=required("CWS_CLIENT_ID"), client_secret=required("CWS_CLIENT_SECRET"),
                  refresh_token=required("CWS_REFRESH_TOKEN"), grant_type="refresh_token")
    res = request("oauth2.googleapis.com", "POST", "/token", {}, urlencode(fields).encode(),
                  "application/x-www-form-urlencoded")
    check(res.get("access_token"), "Chrome OAuth did not issue a token")
    return res["access_token"]


def write_store(record, message, *args, **kwargs):
    # A lost response is ambiguous. Persist the intent before changing a shared
    # store draft or submitting it. Only an explicit rejection permits a retry.
    record("pending", message)
    try:
        return request(*args, **kwargs)
    except RequestError as exc:
        if exc.code in (400, 401, 403, 404, 413, 422):
            record("failure", f"Store rejected the request (HTTP {exc.code}).")
        raise


def version_key(version):
    check(re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,5}){0,3}", version), "Unexpected store version")
    parts = tuple(map(int, version.split(".")))
    return parts + (0,) * (4 - len(parts))


def chrome_status(current, version):
    check(current.get("itemId") == CHROME_ID and not current.get("takenDown"),
          "Chrome item not available for updates")
    for key in ("submittedItemRevisionStatus", "publishedItemRevisionStatus"):
        info = current.get(key)
        if key == "submittedItemRevisionStatus" and info is None:
            continue
        state = info.get("state") if info else None
        check(state in ("PUBLISHED", "PENDING_REVIEW", "REJECTED", "CANCELLED"),
              "Check the Chrome listing or staged submission before proceeding")
        versions = [s["crxVersion"] for s in info.get("distributionChannels", [])]
        if state in ("PUBLISHED", "PENDING_REVIEW") and version in versions:
            return "already " + state
        check(state != "PENDING_REVIEW", "Resolve the existing Chrome review first")
        check(versions and all(version_key(v) < version_key(version) for v in versions),
              "This Chrome version is not newer or its predecessor could not be verified")
    check(current.get("lastAsyncUploadState") in (None, "NOT_FOUND", "SUCCEEDED", "FAILED"),
          "Previous Chrome upload in progress or unknown")


def chrome(rel, files, record):
    publisher = os.getenv("CWS_PUBLISHER_ID", "").strip() or CHROME_PUBLISHER
    check(publisher == CHROME_PUBLISHER, "Unexpected Chrome publisher")
    headers = {"Authorization": "Bearer " + chrome_token()}
    item = f"/v2/publishers/{publisher}/items/{CHROME_ID}"

    def status():
        return request(CHROME, "GET", item + ":fetchStatus", headers)

    accepted = chrome_status(status(), rel.version)
    if accepted:
        return accepted
    upload = write_store(record, "Chrome upload requested", CHROME, "POST", "/upload" + item + ":upload",
                         headers, files[0].read_bytes(), "application/zip")
    state = upload.get("uploadState")
    async_upload = state in ("IN_PROGRESS", "UPLOAD_IN_PROGRESS")
    if async_upload:
        # Async responses omit crxVersion. The package was verified before upload.
        latest = poll(status, lambda r: r.get("lastAsyncUploadState") in ("SUCCEEDED", "FAILED"))
        state = latest["lastAsyncUploadState"]
    if state == "FAILED":
        record("failure", "Chrome upload failed")
    expected = upload.get("crxVersion", rel.version if async_upload else None)
    check(state == "SUCCEEDED" and expected == rel.version,
          "Chrome did not confirm the expected ZIP")
    accepted = chrome_status(latest if async_upload else status(), rel.version)
    if accepted:
        return accepted
    result = write_store(record, "Chrome publish requested", CHROME, "POST", item + ":publish", headers,
                         {"publishType": "DEFAULT_PUBLISH", "skipReview": False})
    check(result.get("state") in ("PENDING_REVIEW", "PUBLISHED"), "Check Chrome submission state")
    return result["state"]


def edge_poll(headers, base, op):
    path = f"{base}/operations/{identifier(op)}"

    def finished(result):
        check(isinstance(result, dict) and result.get("id", op) == op, "Unexpected Edge operation")
        status = result.get("status")
        check(status in (None, "InProgress", "Succeeded", "Failed"), "Unknown Edge operation state")
        return status in ("Succeeded", "Failed")

    result = poll(lambda: request(EDGE, "GET", path, headers, allowed=(200, 202)), finished)
    if result["status"] == "Failed":
        raise EdgeRejected("Edge operation failed. Review its ID in Partner Center.")
    check(not result.get("errorCode") and not result.get("errors"), "Contradictory Edge operation result")


def edge(rel, files, record, pending_id=None, upload_id=None):
    headers = {"Authorization": "ApiKey " + required("EDGE_API_KEY"),
               "X-ClientID": required("EDGE_CLIENT_ID")}
    if not pending_id:
        package = EDGE_PATH + "/draft/package"
        if upload_id:
            edge_poll(headers, package, upload_id)
            # An upload result identifies a historical operation. The publish
            # API targets the mutable current draft, with no version precondition.
            raise RuntimeError(f"Edge upload succeeded. Verify the current {rel.version} draft and submit "
                               "it in Partner Center. No publish request was sent on this retry.")
        data = files[0].read_bytes()
        upload = write_store(record, "Edge upload requested", EDGE, "POST", package, headers,
                             data, "application/zip", (202,))
        upload_id = identifier(upload["op"])
        print("Edge upload:", upload_id)
        record("pending", "Edge upload operation " + upload_id)
        edge_poll(headers, package, upload_id)
        # The release may have changed while the uploaded ZIP was processed.
        latest = api("releases/latest")
        check(latest["tag_name"] == rel.tag and not latest["draft"] and not latest["prerelease"]
              and any(a["name"] == files[0].name and a["state"] == "uploaded"
                      and a["digest"] == "sha256:" + hashlib.sha256(data).hexdigest() for a in latest["assets"]),
              "Latest release or Edge ZIP changed. Check the draft before publishing.")
        published = write_store(record, "Edge publish requested", EDGE, "POST", EDGE_PATH, headers,
                                {"notes": notes(rel, "Edge")}, allowed=(202,))
        pending_id = identifier(published["op"])
        record("pending", "Edge operation " + pending_id)
    print("Edge publish:", identifier(pending_id))
    edge_poll(headers, EDGE_PATH, pending_id)
    return "accepted " + pending_id


def amo_token():
    # Mozilla API v5 uses short-lived HS256 tokens, not the password for the account.
    def encode(value):
        return base64.urlsafe_b64encode(value).rstrip(b"=")
    now = int(time.time())
    payload = {"iss": required("AMO_JWT_ISSUER"), "jti": secrets.token_hex(16),
               "iat": now, "exp": now + 120}
    data = encode(b'{"alg":"HS256","typ":"JWT"}') + b"." + encode(json.dumps(payload).encode())
    signature = hmac.digest(required("AMO_JWT_SECRET").encode(), data, hashlib.sha256)
    return (data + b"." + encode(signature)).decode("ascii")


def multipart(fields):
    boundary = "AICodeView" + secrets.token_hex(20)
    chunks = []
    for name, value in fields.items():
        header = f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"'
        if isinstance(value, Path):
            header += f'; filename="{value.name}"\r\nContent-Type: application/zip'
            body = value.read_bytes()
        else:
            body = value.encode("utf8")
        chunks.extend([header.encode() + b"\r\n\r\n", body, b"\r\n"])
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), "multipart/form-data; boundary=" + boundary


def amo_headers():
    return {"Authorization": "JWT " + amo_token()}


def amo_existing(versions, version):
    # The default version list omits entries awaiting review. Use the author's
    # view and construct page URLs ourselves, never forwarding JWTs to "next".
    page = 1
    seen = 0
    while True:
        path = f"{versions}?filter=all_without_unlisted&page_size=50&page={page}"
        data = request(FIREFOX, "GET", path, amo_headers())
        for item in data["results"]:
            check(item["channel"] == "listed", "Unexpected AMO channel")
            status = item["file"]["status"]
            if item["version"] == version:
                check(status in ("public", "unreviewed") and not item.get("is_disabled"),
                      "AMO version exists but is disabled or in an unknown state")
                return True
            check(status in ("public", "disabled"), "Resolve the existing AMO review first")
            if status == "public":
                check(version_key(item["version"]) < version_key(version), "This AMO version is not newer")
        seen += len(data["results"])
        if not data.get("next"):
            check(seen == data["count"] and seen > 0, "Cannot verify the existing AMO listing")
            return False
        check(data["results"] and seen < data["count"], "Invalid AMO pagination")
        page += 1


def firefox(rel, files, record):
    path = f"{AMO}/addon/{quote(GECKO, safe='')}/"
    versions = path + "versions/"
    addon = request(FIREFOX, "GET", path, amo_headers())
    check(addon["guid"] == GECKO and isinstance(addon["id"], int)
          and addon["status"] in ("public", "nominated"), "Check the existing AMO listing")
    if amo_existing(versions, rel.version):
        return "already submitted"
    check(addon["status"] == "public", "Resolve the existing AMO review first")
    uploaded = request(FIREFOX, "POST", AMO + "/upload/", amo_headers(),
                       *multipart(dict(upload=files[0], channel="listed")), allowed=(200, 201, 202))
    upload = identifier(uploaded["uuid"])
    # Without addon=... AMO performs duplicate GUID checks for a NEW listing.
    validation = f"{AMO}/upload/{upload}/?full_check=true&addon={addon['id']}"
    result = poll(lambda: request(FIREFOX, "GET", validation, amo_headers()), lambda r: r.get("processed"))
    check(result.get("valid") is True and result.get("submitted") is False and result["channel"] == "listed",
          "AMO validation failed or this version was already submitted")
    if amo_existing(versions, rel.version):
        return "already submitted"
    form = multipart({"upload": upload, "source": files[1], "approval_notes": notes(rel, "Firefox")})
    result = write_store(record, "AMO publish requested", FIREFOX, "POST", versions, amo_headers(),
                         *form, allowed=(200, 201, 202))
    check(result.get("version") == rel.version and result.get("channel") == "listed"
          and result["file"]["status"] in ("public", "unreviewed"), "Check the new version in AMO")
    return "version " + identifier(str(result["id"]))


def previous(head, context):
    pages = json.loads(gh("api", "--paginate", "--slurp", f"repos/{REPO}/commits/{head}/statuses?per_page=100"))
    return next((s for p in pages for s in p if s["context"] == context), {})


def submit(rel, head, channel, files):
    # Persist state outside the runner so failed-job retries do not submit twice.
    check(channel in CHANNELS, "Unknown channel")
    context = f"ai-code-view/{rel.tag}/{channel}"
    prior = previous(head, context)
    if prior.get("state") == "success":
        print(f"{context} already accepted. Skipping submission.")
        return
    check(not prior or prior.get("state") in ("pending", "failure"), "Uncertain previous store state")
    pending_id = upload_id = None
    if prior.get("state") == "pending":
        op = re.fullmatch(r"Edge (upload )?operation ([A-Za-z0-9_-]+)", prior.get("description") or "")
        check(channel == "edge" and op, "Uncertain earlier request. Verify the store dashboard before retrying.")
        if op[1]:
            upload_id = op[2]
        else:
            pending_id = op[2]

    def record(state, message):
        api(f"statuses/{head}", {"state": state, "context": context, "description": message,
                                 "target_url": f"https://github.com/{REPO}/actions/runs/{os.environ['GITHUB_RUN_ID']}"})

    try:
        if channel == "edge":
            response = edge(rel, files, record, pending_id, upload_id)
        elif channel == "chrome":
            response = chrome(rel, files, record)
        else:
            response = firefox(rel, files, record)
    except EdgeRejected:
        record("failure", "Edge operation rejected. Safe to retry after correcting the issue.")
        raise
    record("success", "Submitted or already accepted: " + response)
    print(f"{context}: {response}. Check the store for review and public availability.")


def main():
    channel = required("STORE_CHANNEL")
    check(channel in CHANNELS, "Unknown channel")
    rel, head = active_tag()
    event = required("GITHUB_EVENT_NAME")
    check(event == "push" or (event == "workflow_dispatch" and os.getenv("RETRY_STORE") == channel),
          "Unexpected store trigger")
    files = release_for_store(rel, head, channel, Path("verified-release"))
    submit(rel, head, channel, files)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError) as e:
        # Redact unexpected JSON/parser errors and remote response data.
        sys.exit("Invalid provider response" if isinstance(e, (json.JSONDecodeError, UnicodeError)) else str(e))
    except Exception as e:
        sys.exit("Submission not confirmed: " + type(e).__name__ + ". Check the store dashboard.")
