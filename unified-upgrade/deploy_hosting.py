#!/usr/bin/env python3
"""
Deploy upgraded unified dist/ to Firebase Hosting via official Firebase Hosting REST API v1beta1.
Supports deploying to a preview channel first (--channel preview-dic2026) and promoting the exact
finalized version to live (--release-version <versionName> --channel live).
"""
import argparse
import base64
import gzip
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

SITE_ID = "creativos-t-shirt"
HOSTING_API = "https://firebasehosting.googleapis.com/v1beta1"

LIVE_HOSTING_CONFIG = {
    "headers": [
        {
            "glob": "**",
            "headers": {
                "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
                "Permissions-Policy": "camera=(self), geolocation=(), microphone=()",
                "Referrer-Policy": "strict-origin-when-cross-origin",
                "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Content-Security-Policy-Report-Only": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com; img-src 'self' data: blob: https:; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com wss://*.firebaseio.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
            },
        },
        {
            "glob": "/assets/**",
            "headers": {"Cache-Control": "public, max-age=31536000, immutable"},
        },
        {
            "glob": "/sw.js",
            "headers": {"Cache-Control": "no-cache, no-store, must-revalidate"},
        },
        {
            "glob": "/workbox-*.js",
            "headers": {"Cache-Control": "no-cache, no-store, must-revalidate"},
        },
        {
            "glob": "/registerSW.js",
            "headers": {"Cache-Control": "no-cache, no-store, must-revalidate"},
        },
        {
            "glob": "/index.html",
            "headers": {"Cache-Control": "no-cache, no-store, must-revalidate"},
        },
    ],
    "rewrites": [{"glob": "**", "path": "/index.html"}],
}


def get_access_token() -> str:
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT_") or os.environ.get("FIREBASE_SERVICE_ACCOUNT") or ""
    if not raw.strip():
        raise RuntimeError("Missing FIREBASE_SERVICE_ACCOUNT_ environment variable")
    sa = json.loads(raw)
    header = base64.urlsafe_b64encode(json.dumps({"alg": "RS256", "typ": "JWT"}).encode()).rstrip(b"=")
    now = int(time.time())
    claim = base64.urlsafe_b64encode(
        json.dumps(
            {
                "iss": sa["client_email"],
                "scope": "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/firebase",
                "aud": "https://oauth2.googleapis.com/token",
                "iat": now,
                "exp": now + 3600,
            }
        ).encode()
    ).rstrip(b"=")
    signing_input = header + b"." + claim
    with tempfile.NamedTemporaryFile("w", delete=False) as kf:
        kf.write(sa["private_key"])
        kpath = kf.name
    try:
        sig = subprocess.check_output(["openssl", "dgst", "-sha256", "-sign", kpath], input=signing_input)
    finally:
        os.unlink(kpath)
    jwt = (signing_input + b"." + base64.urlsafe_b64encode(sig).rstrip(b"=")).decode()
    data = urllib.parse.urlencode(
        {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt}
    ).encode()
    req = urllib.request.Request("https://oauth2.googleapis.com/token", data=data)
    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read())["access_token"]


def api_json(method: str, url: str, token: str, payload=None):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Authorization": f"Bearer {token}"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            body = resp.read()
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} {method} {url}: {err_body}")


def ensure_channel(token: str, channel_id: str, ttl: str = "604800s") -> dict:
    if channel_id == "live":
        return {"name": f"sites/{SITE_ID}/channels/live", "url": f"https://{SITE_ID}.web.app"}
    ch_url = f"{HOSTING_API}/sites/{SITE_ID}/channels/{channel_id}"
    try:
        return api_json("GET", ch_url, token)
    except RuntimeError as e:
        if "404" not in str(e):
            raise
    return api_json(
        "POST",
        f"{HOSTING_API}/sites/{SITE_ID}/channels?channelId={urllib.parse.quote(channel_id)}",
        token,
        {"ttl": ttl},
    )


def upload_dist_version(token: str, dist_dir: str) -> str:
    # 1. Create new Hosting version with exact live headers/rewrites config
    ver = api_json(
        "POST",
        f"{HOSTING_API}/sites/{SITE_ID}/versions",
        token,
        {"config": LIVE_HOSTING_CONFIG},
    )
    version_name = ver["name"]
    print(f"[+] Created Hosting version: {version_name}")

    # 2. Gzip every file in dist_dir (Firebase Hosting REST API hashes gzipped payload)
    file_hashes = {}
    gzip_by_hash = {}
    for root, _, files in os.walk(dist_dir):
        for fname in sorted(files):
            abs_path = os.path.join(root, fname)
            rel_path = "/" + os.path.relpath(abs_path, dist_dir).replace("\\", "/")
            raw = open(abs_path, "rb").read()
            gz = gzip.compress(raw, mtime=0)
            h = hashlib.sha256(gz).hexdigest()
            file_hashes[rel_path] = h
            gzip_by_hash[h] = gz

    print(f"[+] Prepared {len(file_hashes)} files for populateFiles")

    # 3. Populate files
    pop = api_json(
        "POST",
        f"{HOSTING_API}/{version_name}:populateFiles",
        token,
        {"files": file_hashes},
    )
    required = pop.get("uploadRequiredHashes", [])
    upload_url = pop.get("uploadUrl", "")
    print(f"[+] Upload required for {len(required)} / {len(file_hashes)} files")

    for idx, h in enumerate(required, 1):
        gz = gzip_by_hash[h]
        req = urllib.request.Request(
            f"{upload_url}/{h}",
            data=gz,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/octet-stream",
            },
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            if resp.status not in (200, 204):
                raise RuntimeError(f"Failed upload {h}: HTTP {resp.status}")
        if idx % 10 == 0 or idx == len(required):
            print(f"    uploaded {idx}/{len(required)}")

    # 4. Finalize version
    fin = api_json(
        "PATCH",
        f"{HOSTING_API}/{version_name}?updateMask=status",
        token,
        {"status": "FINALIZED"},
    )
    print(f"[✓] Finalized version: {version_name} (status={fin.get('status')}, files={fin.get('fileCount')})")
    return version_name


def release_version(token: str, version_name: str, channel_id: str, message: str) -> dict:
    ch = ensure_channel(token, channel_id)
    if channel_id == "live":
        rel_url = (
            f"{HOSTING_API}/sites/{SITE_ID}/releases"
            f"?versionName={urllib.parse.quote(version_name, safe='')}"
        )
    else:
        rel_url = (
            f"{HOSTING_API}/sites/{SITE_ID}/channels/{channel_id}/releases"
            f"?versionName={urllib.parse.quote(version_name, safe='')}"
        )
    rel = api_json("POST", rel_url, token, {"message": message})
    print(f"[✓] Released {version_name} to channel '{channel_id}'")
    print(f"[✓] URL: {ch.get('url')}")
    return {"release": rel, "channel": ch, "versionName": version_name}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", help="Path to dist directory to upload as a new version")
    ap.add_argument("--release-version", help="Existing finalized versionName to release")
    ap.add_argument("--channel", default="preview-dic2026")
    ap.add_argument("--message", default="Unified POS & T-Shirt upgrade (universal print + 4x6 thermal labels + MCP 2.1)")
    args = ap.parse_args()

    token = get_access_token()
    version_name = args.release_version
    if not version_name:
        if not args.dist:
            raise SystemExit("Provide --dist or --release-version")
        version_name = upload_dist_version(token, args.dist)
    out = release_version(token, version_name, args.channel, args.message)
    print("RESULT_JSON=" + json.dumps({"versionName": out["versionName"], "url": out["channel"].get("url")}))


if __name__ == "__main__":
    main()
