"""Conservative headline overlap, not factual verification.

Only compares already fetched source headlines. Different hosts do not prove
independence, identical headlines can repeat the same false claim, and different
wording or languages may describe the same event.
"""
from __future__ import annotations

import re
import unicodedata
from urllib.parse import urlsplit

MAX_PER_SOURCE = 120
MAX_MATCHES = 3


def _host(url: str) -> str:
    try:
        parsed = urlsplit(url or "")
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            return ""
        host = parsed.hostname.lower().rstrip(".")
        return host[4:] if host.startswith("www.") else host
    except ValueError:
        return ""


def _headline(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "").casefold()
    text = text.translate(str.maketrans({"ي": "ی", "ك": "ک", "ـ": "", "\u200c": " "}))
    # Keep punctuation and numbers: removing them can turn different claims
    # (e.g. 5% vs 5, or a question vs a statement) into an apparent match.
    return " ".join(text.split())


def _related_host(a: str, b: str) -> bool:
    return a == b or a.endswith("." + b) or b.endswith("." + a)


class HeadlineIndex:
    def __init__(self) -> None:
        self.entries: dict[str, list[tuple[str, str]]] = {}
        self.truncated = False

    def add_feed(self, feed: dict, items: list[dict]) -> None:
        host = _host(feed.get("url", ""))
        if not host:
            return
        if len(items) > MAX_PER_SOURCE:
            self.truncated = True
        for item in items[:MAX_PER_SOURCE]:
            headline = _headline((item.get("title") or "")[:400])
            if len(headline) < 30 or len(re.findall(r"\w+", headline)) < 5:
                continue
            article_host = _host(item.get("link") or "")
            if not article_host:
                continue
            pair = (host, article_host)
            entries = self.entries.setdefault(headline, [])
            if pair not in entries:
                entries.append(pair)

    def compare(self, feed_url: str, item: dict) -> list[str]:
        host = _host(feed_url)
        article_host = _host(item.get("link") or "")
        if not host or not article_host:
            return []
        headline = _headline((item.get("title") or "")[:400])
        result: list[str] = []
        for other_host, other_article_host in self.entries.get(headline, []):
            # Different domains are not proof of editorial independence. Exclude
            # obvious mirrors/syndication when the article host is the same.
            if _related_host(host, other_host) or _related_host(article_host, other_article_host):
                continue
            if other_host not in result:
                result.append(other_host)
            if len(result) >= MAX_MATCHES:
                break
        return result
