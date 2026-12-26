"""The assistant through the Claude API, with a small server on this computer standing in
for it: what is sent there, and what happens when it does not answer."""

import json
import threading
import time
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest
from fakeredis import FakeAsyncRedis
from fastapi.testclient import TestClient

from app.assistant.config import AssistantSettings, get_assistant_settings
from app.assistant.llm import ClaudeApi, LanguageModel, ModelError, get_model
from app.assistant.prompt import SYSTEM
from app.assistant.router import get_language_model
from app.core.counter import Counter


class FakeApi(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self) -> None:
        self.asked: list[dict[str, Any]] = []
        self.headers: list[dict[str, str]] = []
        self.words = ["Hel", "lo"]
        self.stop_reason = "end_turn"
        self.status = 200
        self.hangs = False
        super().__init__(("127.0.0.1", 0), Handler)


class Handler(BaseHTTPRequestHandler):
    server: FakeApi

    def log_message(self, format: str, *args: Any) -> None:
        pass

    def event(self, kind: str, **data: Any) -> None:
        text = f"event: {kind}\ndata: {json.dumps({'type': kind} | data)}\n\n"
        self.wfile.write(text.encode())
        self.wfile.flush()

    def do_POST(self) -> None:
        api = self.server
        size = int(self.headers["Content-Length"])
        api.asked.append(json.loads(self.rfile.read(size)))
        api.headers.append({k.lower(): v for k, v in self.headers.items()})
        self.send_response(api.status)
        if api.status != 200:
            error = {"type": "authentication_error", "message": "invalid x-api-key"}
            body = json.dumps({"type": "error", "error": error}).encode()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        usage = {"input_tokens": 5, "output_tokens": 1}
        message: dict[str, Any] = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [],
            "model": "m",
            "stop_reason": None,
            "stop_sequence": None,
            "usage": usage,
        }
        self.event("message_start", message=message)
        self.event(
            "content_block_start", index=0, content_block={"type": "text", "text": ""}
        )
        for word in api.words:
            delta = {"type": "text_delta", "text": word}
            self.event("content_block_delta", index=0, delta=delta)
        try:
            while api.hangs:  # alive, but the rest never comes
                self.event("ping")
                time.sleep(0.05)
        except OSError:
            return
        self.event("content_block_stop", index=0)
        stop = {"stop_reason": api.stop_reason, "stop_sequence": None}
        self.event("message_delta", delta=stop, usage={"output_tokens": 9})
        self.event("message_stop")


@pytest.fixture
def api(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeApi]:
    server = FakeApi()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("ANTHROPIC_BASE_URL", f"http://127.0.0.1:{server.server_port}")
    yield server
    server.shutdown()
    server.server_close()


def settings(**values: Any) -> AssistantSettings:
    return AssistantSettings(_env_file=None, provider="claude_api", **values)


def test_what_is_sent(api: FakeApi) -> None:
    model = ClaudeApi("test-key", "claude-sonnet-5-6", 5)
    assert list(model.stream("one tea please", "THE MENU")) == ["Hel", "lo"]
    asked = api.asked[0]
    assert asked["model"] == "claude-sonnet-5-6"
    assert asked["messages"] == [{"role": "user", "content": "one tea please"}]
    assert asked["output_config"] == {"effort": "low"}
    # The long part that never changes is kept there, what is new comes after it
    (system,) = asked["system"]
    assert system["text"].startswith(SYSTEM)
    assert "THE MENU" in system["text"]
    assert system["cache_control"] == {"type": "ephemeral"}
    assert api.headers[0]["authorization"] == "Bearer test-key"


def test_a_wrong_key(api: FakeApi) -> None:
    api.status = 401
    with pytest.raises(ModelError, match="AuthenticationError") as caught:
        list(ClaudeApi("wrong-key", "m", 5).stream("hi", ""))
    assert "wrong-key" not in str(caught.value)  # this goes into the log


@pytest.mark.parametrize("reason", ["max_tokens", "refusal"])
def test_half_an_answer_is_no_answer(api: FakeApi, reason: str) -> None:
    api.stop_reason = reason
    with pytest.raises(ModelError, match=reason):
        list(ClaudeApi("k", "m", 5).stream("hi", ""))


@pytest.mark.parametrize("words", [[], ["Hel"]])
def test_too_slow(api: FakeApi, words: list[str]) -> None:
    api.hangs = True
    api.words = words
    start = time.monotonic()
    with pytest.raises(ModelError, match="in time"):
        list(ClaudeApi("k", "m", 0.4).stream("hi", ""))
    assert time.monotonic() - start < 3


def test_nobody_there(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "http://127.0.0.1:9")
    with pytest.raises(ModelError, match="APIConnectionError"):
        list(ClaudeApi("k", "m", 5).stream("hi", ""))


def test_a_new_key_is_used() -> None:
    first = get_model(settings(api_key="one"))
    assert first is get_model(settings(api_key="one"))
    assert first is not get_model(settings(api_key="two"))
    assert "one" not in repr(settings(api_key="one"))


def test_without_a_key_the_tab_stays_off(
    client: TestClient, auth_headers: Callable[..., dict[str, str]]
) -> None:
    app: Any = client.app
    app.dependency_overrides[get_assistant_settings] = lambda: settings()
    assert client.get("/api/assistant/config").json() == {"enabled": False}
    body = {"messages": [{"role": "user", "text": "hi"}]}
    res = client.post("/api/assistant/chat", json=body, headers=auth_headers())
    assert res.status_code == 404


def test_from_the_browser_to_the_api(
    client: TestClient, api: FakeApi, auth_headers: Callable[..., dict[str, str]]
) -> None:
    app: Any = client.app
    with_key = settings(api_key="k")
    app.dependency_overrides[get_assistant_settings] = lambda: with_key
    assert client.get("/api/assistant/config").json() == {"enabled": True}
    api.words = ['{"lang": "en", ', '"say": "Hello!"}']
    body = {"messages": [{"role": "user", "text": "hi"}]}
    res = client.post("/api/assistant/chat", json=body, headers=auth_headers())
    last = json.loads(res.text.splitlines()[-1])
    assert (last["type"], last["reply"]["say"]) == ("reply", "Hello!")


def test_so_many_messages_an_hour(
    client: TestClient, auth_headers: Callable[..., dict[str, str]]
) -> None:
    class Hello:
        def stream(self, prompt: str, menu: str) -> Iterator[str]:
            yield '{"lang": "en", "say": "Hello!"}'

    hello: LanguageModel = Hello()
    app: Any = client.app
    app.state.counter = Counter(FakeAsyncRedis())
    app.dependency_overrides[get_language_model] = lambda: hello
    two = settings(api_key="k", hourly_limit=2)
    app.dependency_overrides[get_assistant_settings] = lambda: two

    def ask(headers: dict[str, str]) -> Any:
        body = {"messages": [{"role": "user", "text": "hi"}]}
        return client.post("/api/assistant/chat", json=body, headers=headers)

    me = auth_headers()
    assert [ask(me).status_code for _ in range(3)] == [200, 200, 429]
    assert 3500 < int(ask(me).headers["Retry-After"]) <= 3600
    assert ask(auth_headers("990000003")).status_code == 200  # somebody else still can
