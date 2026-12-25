"""The words on the screen: frontend/i18n/zh.json and en.json, read by js/i18n.js."""

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

FRONTEND = Path(__file__).resolve().parent.parent / "frontend"


def read(language: str) -> dict[str, str]:
    def no_repeats(pairs: list[tuple[str, str]]) -> dict[str, str]:
        # JSON itself allows a key twice and quietly drops the first one
        keys = [key for key, _ in pairs]
        assert sorted(set(keys)) == sorted(keys), {k for k in keys if keys.count(k) > 1}
        return dict(pairs)

    text = (FRONTEND / "i18n" / f"{language}.json").read_text(encoding="utf-8")
    texts: dict[str, str] = json.loads(text, object_pairs_hook=no_repeats)
    return texts


def values_to_fill_in(text: str) -> set[str]:
    return set(re.findall(r"\{\w+\}", text))


def test_both_languages_have_every_text() -> None:
    zh, en = read("zh"), read("en")
    assert zh.keys() ^ en.keys() == set()
    for key in zh:
        # e.g. "{n} minutes" needs its {n} in Chinese too
        assert values_to_fill_in(zh[key]) == values_to_fill_in(en[key]), key


def test_every_text_the_pages_ask_for_exists() -> None:
    texts = read("zh")
    asked = {
        (file.name, key)
        for file in (FRONTEND / "js").rglob("*.js")
        # t('pay.now'), and both in t(cash ? 'pay.place_cash' : 'pay.now')
        for call in re.findall(r"\bt\(([^()`]*)", file.read_text(encoding="utf-8"))
        # Not t('reports.vs_' + range), which is only part of a name
        for key in re.findall(r"'([a-z]\w*(?:\.\w+)+)'(?!\s*\+)", call)
    }
    assert len(asked) > 300  # the search itself still works
    assert {(file, key) for file, key in asked if key not in texts} == set()


@pytest.mark.parametrize(
    "path", ["/i18n/zh.json", "/i18n/en.json", "/js/mock/data.json"]
)
def test_the_browser_gets_them(client: TestClient, path: str) -> None:
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    # Never an old file next to new code
    assert response.headers["cache-control"] == "no-cache"
