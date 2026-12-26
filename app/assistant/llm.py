"""Where the assistant's answers come from.

LanguageModel is all the rest of the assistant knows about. To add a provider, write a
class with stream() and return it in get_model().
"""

import atexit
import json
import logging
import os
import shutil
import subprocess
import tempfile
import threading
import time
from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path
from typing import Protocol

from anthropic import Anthropic, AnthropicError, APIStatusError
from google import genai
from google.genai import errors, types

from app.assistant.config import AssistantSettings
from app.assistant.prompt import SYSTEM

logger = logging.getLogger(__name__)


class ModelError(Exception):
    """No usable answer: not installed, no or a wrong key, over its limit, too slow..."""


class ModelBusy(ModelError):
    """Too many questions at the moment, for the key or for the provider: try again soon."""


BUSY = {429, 503, 529}  # HTTP status codes


class LanguageModel(Protocol):
    def stream(self, prompt: str, menu: str) -> Iterator[str]:
        """The answer to one prompt, piece by piece. SYSTEM and the menu are the same for
        every message, so a provider can let the model keep them (prompt caching)."""
        ...


CLAUDE = "claude-sonnet-5-6"
GEMINI = "gemini-3.8-flash"

# Room for the thinking and the answer; an answer is about 300
MAX_TOKENS = 8000


class ClaudeApi:
    """Asks the Claude API, with a key. What it costs is billed to the key's owner."""

    def __init__(self, api_key: str, model: str, timeout_seconds: float) -> None:
        self._model = model or CLAUDE
        self._timeout = timeout_seconds
        self._client = Anthropic(
            api_key=api_key, timeout=timeout_seconds, max_retries=1
        )

    def stream(self, prompt: str, menu: str) -> Iterator[str]:
        late = threading.Event()
        try:
            with self._client.beta.messages.stream(
                model=self._model,
                max_tokens=MAX_TOKENS,
                # The rules with the menu are long and the same for everybody. The API
                # keeps them for 5 minutes after each use, and reading them from there
                # costs a twentieth.
                system=[
                    {
                        "type": "text",
                        "text": f"{SYSTEM}\n{menu}\n",
                        "cache_control": {"type": "ephemeral"},
                    }
                ],
                messages=[{"role": "user", "content": prompt}],
                output_config={"effort": "low"},
                # When the model's safety check stops a harmless message, another model
                # answers it
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            ) as stream:

                def give_up() -> None:
                    late.set()
                    stream.close()

                # The client's own timeout is for silence. This one is for the whole answer
                timer = threading.Timer(self._timeout, give_up)
                timer.daemon = True
                timer.start()
                try:
                    yield from stream.text_stream
                    message = stream.get_final_message()
                finally:
                    timer.cancel()
        except Exception as exc:
            # Closing it from the timer's thread can surface as any kind of error
            if late.is_set():
                raise ModelError("The Claude API gave no answer in time") from exc
            if not isinstance(exc, AnthropicError):
                raise
            busy = isinstance(exc, APIStatusError) and exc.status_code in BUSY
            kind = ModelBusy if busy else ModelError
            raise kind(f"The Claude API: {type(exc).__name__}: {exc}") from exc
        if message.stop_reason != "end_turn":
            raise ModelError(f"The Claude API stopped early: {message.stop_reason}")
        usage = message.usage
        logger.info(
            "Assistant: %s tokens in, %s from the cache, %s put there, %s out",
            usage.input_tokens,
            usage.cache_read_input_tokens,
            usage.cache_creation_input_tokens,
            usage.output_tokens,
        )


class GeminiApi:
    """Asks Google's Gemini API, with a key. A key without billing is free, but then
    Google may use what people write, and only so many questions a minute are allowed."""

    def __init__(self, api_key: str, model: str, timeout_seconds: float) -> None:
        self._model = model or GEMINI
        self._timeout = timeout_seconds
        self._client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=round(timeout_seconds * 1000),  # milliseconds, for silence
                retry_options=types.HttpRetryOptions(attempts=2),
            ),
        )

    def stream(self, prompt: str, menu: str) -> Iterator[str]:
        start = time.monotonic()
        config = types.GenerateContentConfig(
            # Google keeps the long part that is the same for everybody by itself
            system_instruction=f"{SYSTEM}\n{menu}\n",
            max_output_tokens=MAX_TOKENS,
            response_mime_type="application/json",
            thinking_config=types.ThinkingConfig(
                thinking_level=types.ThinkingLevel.LOW
            ),
        )
        usage = None
        reason: object = None
        try:
            for chunk in self._client.models.generate_content_stream(
                model=self._model, contents=prompt, config=config
            ):
                if time.monotonic() - start > self._timeout:
                    raise ModelError("it gave no answer in time")
                usage = chunk.usage_metadata or usage
                if chunk.prompt_feedback and chunk.prompt_feedback.block_reason:
                    reason = chunk.prompt_feedback.block_reason
                for candidate in chunk.candidates or []:
                    reason = candidate.finish_reason or reason
                if chunk.text:
                    yield chunk.text
        except Exception as exc:  # its library lets those of others through as well
            busy = isinstance(exc, errors.APIError) and exc.code in BUSY
            kind = ModelBusy if busy else ModelError
            raise kind(f"The Gemini API: {type(exc).__name__}: {exc}") from exc
        if reason != types.FinishReason.STOP:
            raise ModelError(f"The Gemini API stopped early: {reason}")
        if usage:
            logger.info(
                "Assistant: %s tokens in, of which %s from the cache, %s thinking, %s out",
                usage.prompt_token_count,
                usage.cached_content_token_count or 0,
                usage.thoughts_token_count or 0,
                usage.candidates_token_count,
            )


def _find_claude() -> str:
    found = shutil.which("claude")
    if found is None:
        raise ModelError("The claude command is not installed")
    # npm on Windows installs a .cmd that starts the real program. Starting that one
    # directly means killing it really stops it.
    exe = Path(found).parent / "node_modules/@anthropic-ai/claude-code/bin/claude.exe"
    return str(exe) if exe.is_file() else found


class ClaudeCli:
    """Runs the `claude` command once per answer, as a plain language model: no tools, no
    settings, no memory, in an empty folder. What people type only ever goes to its
    standard input, never on a command line.

    Starting it takes a second or two, so the next one is started ahead of time and waits.
    """

    MAX_WAIT = 600.0  # a waiting process older than this is replaced
    KEPT_MENUS = 5
    UPDATE_SECONDS = 10.0  # how long the command may be gone while it updates itself

    def __init__(self, settings: AssistantSettings) -> None:
        self._timeout = settings.timeout_seconds
        self._dir = Path(tempfile.mkdtemp(prefix="nthu-assistant-"))
        # The rules with the menu, in a file: the command keeps what is in there between
        # answers, so only the first one after a change has to read all of it
        self._systems: dict[str, Path] = {}
        self._menu = ""  # the latest one
        self._command = [
            _find_claude(),
            "-p",
            *("--model", settings.model or CLAUDE, "--effort", "low"),
            *("--tools", "", "--setting-sources", "", "--strict-mcp-config"),
            *("--disable-slash-commands", "--no-session-persistence"),
            *("--input-format", "stream-json", "--output-format", "stream-json"),
            *("--include-partial-messages", "--verbose"),
        ]
        self._lock = threading.Lock()
        # The waiting process: since when, the menu it was started with
        self._ready: tuple[float, str, subprocess.Popen[str]] | None = None
        atexit.register(self.close)

    def _system(self, menu: str) -> Path:
        path = self._systems.get(menu)
        if path is None:
            path = self._dir / f"system-{time.monotonic_ns()}.txt"
            path.write_text(f"{SYSTEM}\n{menu}\n", encoding="utf-8")
            self._systems[menu] = path
            while len(self._systems) > self.KEPT_MENUS:
                self._systems.pop(next(iter(self._systems))).unlink(missing_ok=True)
        return path

    def _start(self, menu: str) -> subprocess.Popen[str]:
        # Started from inside another Claude session, it would think it belongs to it
        env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE")}
        env["DISABLE_AUTOUPDATER"] = "1"  # not while somebody waits for an answer
        command = [*self._command, "--system-prompt-file", str(self._system(menu))]
        give_up = time.monotonic() + self.UPDATE_SECONDS
        while True:
            try:
                return subprocess.Popen(
                    command,
                    cwd=self._dir,
                    env=env,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    encoding="utf-8",
                )
            except OSError as exc:
                # Another claude on this computer may just be installing an update
                gone = isinstance(exc, FileNotFoundError)
                if not gone or time.monotonic() > give_up:
                    raise ModelError(f"Could not start claude: {exc}") from exc
                time.sleep(0.5)

    def warm_up(self, menu: str | None = None) -> None:
        """Has the next process ready (call it when nobody is waiting), with this menu or
        the one of the last answer."""
        with self._lock:
            self._menu = menu or self._menu
            if not self._menu or self._usable(self._ready, self._menu):
                return
            if self._ready is not None:
                self._ready[2].kill()
            try:
                self._ready = (time.monotonic(), self._menu, self._start(self._menu))
            except ModelError as exc:
                self._ready = None
                logger.warning("%s", exc)

    def _usable(
        self, ready: tuple[float, str, subprocess.Popen[str]] | None, menu: str
    ) -> bool:
        if ready is None or ready[1] != menu or ready[2].poll() is not None:
            return False
        return time.monotonic() - ready[0] < self.MAX_WAIT

    def _take(self, menu: str) -> subprocess.Popen[str]:
        with self._lock:
            ready, self._ready = self._ready, None
            self._menu = menu
            if ready is not None:
                if self._usable(ready, menu):
                    return ready[2]
                ready[2].kill()
            return self._start(menu)

    def stream(self, prompt: str, menu: str) -> Iterator[str]:
        process = self._take(menu)
        assert process.stdin is not None and process.stdout is not None
        timer = threading.Timer(self._timeout, process.kill)
        timer.start()
        finished = False
        try:
            message = {"type": "user", "message": {"role": "user", "content": prompt}}
            process.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
            process.stdin.close()
            for line in process.stdout:
                event = json.loads(line)
                if event.get("type") == "stream_event":
                    delta = event["event"].get("delta") or {}
                    if delta.get("type") == "text_delta":
                        yield delta["text"]
                elif event.get("type") == "result":
                    if event.get("is_error"):
                        raise ModelError(str(event.get("result") or event)[:300])
                    finished = True
        except (OSError, ValueError) as exc:
            raise ModelError(f"claude stopped unexpectedly: {exc}") from exc
        finally:
            timer.cancel()
            if process.poll() is None and not finished:
                process.kill()
            process.stdout.close()
        if not finished:
            raise ModelError("claude gave no complete answer in time")

    def close(self) -> None:
        with self._lock:
            ready, self._ready = self._ready, None
        if ready is not None:
            ready[2].kill()
            ready[2].wait()
        shutil.rmtree(self._dir, ignore_errors=True)


_claude_api = lru_cache(ClaudeApi)
_gemini_api = lru_cache(GeminiApi)


@lru_cache
def _claude_cli(settings_json: str) -> ClaudeCli:
    return ClaudeCli(AssistantSettings.model_validate_json(settings_json))


def get_model(settings: AssistantSettings) -> LanguageModel | None:
    """The configured model, or None when the assistant is off."""
    provider = settings.provider
    key = settings.api_key.get_secret_value().strip()
    if provider == "off" or (provider == "auto" and not key):
        return None
    if provider == "claude_cli":
        return _claude_cli(settings.model_dump_json())
    if not key:
        raise ModelError("ASSISTANT_API_KEY is empty")
    if provider == "auto":  # Claude's keys all start like this
        provider = "claude_api" if key.startswith("sk-ant-") else "gemini_api"
    make = _claude_api if provider == "claude_api" else _gemini_api
    return make(key, settings.model, settings.timeout_seconds)
