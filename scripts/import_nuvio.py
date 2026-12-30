"""Import declarative metadata only. Never download or execute scraper scripts."""
import argparse
import json
import re
import subprocess
from pathlib import Path

TARGET = Path(__file__).resolve().parents[1] / "src/backend/providers/core/nuvio.json"


def load_manifest(url):
    if not re.fullmatch(r"https://raw\.githubusercontent\.com/[\w-]+/[\w.-]+/(?:[\w.-]+/)+manifest\.json", url):
        raise ValueError("Expected a raw GitHub manifest.json URL")
    response = subprocess.run(
        ["curl", "-q", "-fsS", "--max-time", "15", "--max-filesize", "1048576",
         "--write-out", "\n%{http_code}", url],
        capture_output=True, check=True,
    )
    body, status = response.stdout.rsplit(b"\n", 1)
    if status != b"200":
        raise ValueError("Manifest did not return HTTP 200")
    entries = json.loads(body)["scrapers"]
    if not isinstance(entries, list) or not 0 < len(entries) <= 1000:
        raise ValueError("Invalid scraper list")
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", help="Local repository name, e.g. yoru")
    parser.add_argument("url", nargs="?", help="Omit to refresh an existing repository")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9-]{1,48}", args.name):
        parser.error("Expected a lowercase repository name")
    repos = json.loads(TARGET.read_text())
    existing = next((repo for repo in repos if repo["name"] == args.name), None)
    url = args.url or (existing and existing["manifest"])
    if not url:
        parser.error("New repositories need a manifest URL")
    entries = load_manifest(url)
    known = {"4khdhub", "hdhub4u", "moviesmod", "moviesdrive", "uhdmovies", "movies4u", "dahmermovies"}
    scrapers = []
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("id") not in known:
            continue
        types = entry.get("supportedTypes")
        if not isinstance(types, list) or not isinstance(entry.get("enabled"), bool):
            raise ValueError("Expected supportedTypes and enabled on each local adapter")
        scrapers.append({"id": entry["id"], "enabled": entry["enabled"],
                         "supportedTypes": [kind for kind in ("movie", "tv") if kind in types]})
    if not scrapers:
        raise ValueError("No matching adapters. Existing snapshot preserved.")
    snapshot = {"name": args.name, "manifest": url, "scrapers": scrapers}
    if existing:
        existing.update(snapshot)
    else:
        repos.append(snapshot)
    TARGET.write_text(json.dumps(repos, indent=2) + "\n")
    print(f"{args.name}: imported {len(scrapers)} of {len(entries)} entries. Review the snapshot before deploying.")


if __name__ == "__main__":
    main()
