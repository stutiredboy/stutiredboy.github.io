"""Export a frozen production KV counter to a one-time D1 import file."""

import argparse
import json
import os
import re
import subprocess
from datetime import date
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def kv_client(account, namespace):
    auth = subprocess.run(
        ["wrangler", "auth", "token", "--json"],
        check=True,
        capture_output=True,
        text=True,
    )
    token = json.loads(auth.stdout)["token"]
    base = f"https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/namespaces/{namespace}"

    def call(path, payload=None):
        request = Request(
            base + path,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=25) as response:
                data = json.load(response)
        except HTTPError as error:
            raise SystemExit(f"KV export request failed with HTTP {error.code}") from None
        if not data["success"]:
            raise SystemExit(f"KV export failed with API codes {[error['code'] for error in data['errors']]}")
        return data

    return call


def list_keys(call, prefix):
    params = {"prefix": prefix, "limit": 1000}
    while True:
        data = call("/keys?" + urlencode(params))
        for item in data["result"]:
            yield item["name"]
        cursor = data.get("result_info", {}).get("cursor")
        if not cursor:
            return
        params["cursor"] = cursor


def load_counts(call, keys):
    counts = {}
    for index in range(0, len(keys), 100):
        values = call("/bulk/get", {"keys": keys[index:index + 100]})["result"]["values"]
        for key in keys[index:index + 100]:
            value = values.get(key)
            if not isinstance(value, str) or not re.fullmatch(r"[0-9]+", value):
                raise SystemExit(f"Missing or invalid legacy count for {key}")
            counts[key] = int(value)
    return counts


def import_sql(day, counters, visitors):
    unimported = "NOT EXISTS (SELECT 1 FROM legacy_counts_import WHERE id = 1)"
    yield "CREATE TABLE IF NOT EXISTS legacy_counts_import (id INTEGER PRIMARY KEY, utc_day TEXT NOT NULL);"
    for visitor in sorted(visitors):
        yield (
            f"INSERT INTO daily_visitors (day, visitor_hash) SELECT '{day}', '{visitor}' "
            f"WHERE {unimported} ON CONFLICT (day, visitor_hash) DO NOTHING;"
        )
    for key, count in sorted(counters.items()):
        if not key.startswith("pv:"):
            continue
        yield (
            f"INSERT INTO article_views (slug, pv) SELECT '{key[3:]}', {count} "
            f"WHERE {unimported} ON CONFLICT (slug) DO UPDATE SET pv = excluded.pv;"
        )
    yield (
        f"UPDATE site_stats SET pv = {counters['site:pv']}, uv = {counters['site:uv'] + len(visitors)} "
        f"WHERE id = 1 AND {unimported};"
    )
    yield f"INSERT INTO legacy_counts_import (id, utc_day) VALUES (1, '{day}') ON CONFLICT DO NOTHING;"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--account", required=True)
    parser.add_argument("--namespace", required=True)
    parser.add_argument("--utc-day", type=date.fromisoformat, required=True)
    parser.add_argument("--manifest", type=Path, required=True, help="published-slugs.json from the Pelican build")
    parser.add_argument("--output", type=Path, required=True, help="new private SQL file outside the repository")
    args = parser.parse_args()

    if not all(re.fullmatch(r"[0-9a-f]{32}", x) for x in (args.account, args.namespace)):
        parser.error("account and namespace must be Cloudflare identifiers")
    slugs = json.loads(args.manifest.read_text())
    if not isinstance(slugs, list) or not slugs or not all(isinstance(slug, str) and slug for slug in slugs):
        parser.error("manifest contains an invalid published article slug")

    day = args.utc_day.strftime("%Y%m%d")
    call = kv_client(args.account, args.namespace)
    known_keys = {f"pv:{slug}" for slug in slugs if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", slug)}
    article_keys = sorted(known_keys.intersection(list_keys(call, "pv:")))
    counters = load_counts(call, ["site:pv", "site:uv", *article_keys])
    prefix = f"uv_today:{day}:"
    visitors = {key[len(prefix):] for key in list_keys(call, prefix)}
    if not all(re.fullmatch(r"[0-9a-f]{64}", value) for value in visitors):
        raise SystemExit("Unexpected key layout in the active visitor set")

    with os.fdopen(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as output:
        output.write("\n".join(import_sql(day, counters, visitors)) + "\n")
    print(f"UTC day {day}: migrated site PV {counters['site:pv']}, archived UV {counters['site:uv']}, "
          f"{len(visitors)} current-day UV hashes and {len(article_keys)} article counters.")


if __name__ == "__main__":
    main()
