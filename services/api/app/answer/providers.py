"""Answer generators.

- anthropic: Claude through the official SDK, when credentials resolve
  (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile).
- local: Qwen2.5-Coder-3B (4-bit MLX) on Apple Silicon. No key, no cost.
- extractive: no model at all. Quotes the best-matching lines. Always available.

Every provider streams text deltas through `on_text` and stops early when
`should_stop()` returns True.
"""

from __future__ import annotations

import logging
import os
import platform
import re
import threading
import concurrent.futures
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from ..config import settings
from ..search import Hit, code_tokens
from .prompts import SYSTEM

log = logging.getLogger("repomind.providers")


@dataclass
class Generation:
    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    model: str = ""
    stopped: bool = False


class ProviderError(Exception):
    def __init__(self, message: str, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


OnText = Callable[[str], None]
ShouldStop = Callable[[], bool]


# ------------------------------------------------------------------ Claude


class AnthropicProvider:
    name = "anthropic"
    label = "Claude"

    def __init__(self) -> None:
        self._client = None
        self._disabled_reason: str | None = None

    @property
    def model(self) -> str:
        return settings.anthropic_model

    def available(self) -> tuple[bool, str | None]:
        if self._disabled_reason:
            return False, self._disabled_reason
        has_env = any(os.environ.get(k) for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE"))
        cfg = Path(os.environ.get("ANTHROPIC_CONFIG_DIR", Path.home() / ".config" / "anthropic"))
        has_profile = cfg.exists() and any(cfg.rglob("*"))
        if not (has_env or has_profile):
            return False, "No Anthropic credentials. Run `ant auth login` or set ANTHROPIC_API_KEY."
        return True, None

    def _get_client(self):
        if self._client is None:
            import anthropic

            self._client = anthropic.Anthropic()
        return self._client

    def generate(self, messages: list[dict], on_text: OnText, should_stop: ShouldStop) -> Generation:
        import anthropic

        client = self._get_client()
        out: list[str] = []
        stopped = False
        try:
            with client.beta.messages.stream(
                model=self.model,
                max_tokens=2048,
                system=SYSTEM,
                messages=messages,
                thinking={"type": "adaptive"},
                output_config={"effort": settings.anthropic_effort},
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            ) as stream:
                for delta in stream.text_stream:
                    if should_stop():
                        stopped = True
                        break
                    out.append(delta)
                    on_text(delta)
                if stopped:
                    return Generation("".join(out), model=self.model, stopped=True)
                final = stream.get_final_message()
        except anthropic.AuthenticationError as e:
            self._disabled_reason = "Anthropic credentials were rejected."
            raise ProviderError(f"Anthropic rejected the credentials: {e.message}") from e
        except anthropic.PermissionDeniedError as e:
            raise ProviderError(f"Anthropic denied access to {self.model}: {e.message}") from e
        except anthropic.RateLimitError as e:
            raise ProviderError("Claude is rate limited right now. Try again shortly.", retryable=True) from e
        except anthropic.BadRequestError as e:
            raise ProviderError(f"Claude rejected the request: {e.message}") from e
        except anthropic.APIStatusError as e:
            raise ProviderError(f"Claude returned an error ({e.status_code}).", retryable=e.status_code >= 500) from e
        except anthropic.APIConnectionError as e:
            raise ProviderError("Couldn't reach the Claude API.", retryable=True) from e

        if final.stop_reason == "refusal":
            raise ProviderError("Claude declined to answer this question.")
        usage = final.usage
        in_tok = (usage.input_tokens or 0) + (getattr(usage, "cache_read_input_tokens", 0) or 0)
        out_tok = usage.output_tokens or 0
        cost = in_tok / 1e6 * settings.anthropic_input_rate_per_mtok + out_tok / 1e6 * settings.anthropic_output_rate_per_mtok
        return Generation("".join(out), in_tok, out_tok, cost, model=getattr(final, "model", self.model))


# ------------------------------------------------------------------ local MLX


class LocalProvider:
    """MLX model pinned to one dedicated thread: MLX streams and compiled kernels are per-thread,
    so loading on one thread and generating on another can stall."""

    name = "local"
    label = "Qwen2.5-Coder 3B (local)"
    TIME_LIMIT_S = 120

    def __init__(self) -> None:
        self._model = None
        self._tok = None
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mlx")
        self._load_error: str | None = None
        self._last_used = time.time()
        self._keepwarm: threading.Thread | None = None

    @property
    def model(self) -> str:
        return settings.local_model

    def available(self) -> tuple[bool, str | None]:
        if platform.system() != "Darwin" or platform.machine() != "arm64":
            return False, "The local model needs Apple Silicon (MLX)."
        if self._load_error:
            return False, self._load_error
        try:
            import mlx_lm  # noqa: F401
        except ImportError:
            return False, "mlx-lm is not installed."
        return True, None

    def _ensure(self):
        if self._model is None:
            try:
                from mlx_lm import load

                self._model, self._tok = load(self.model)
            except Exception as e:
                self._load_error = f"Couldn't load {self.model}: {e}"
                raise ProviderError(self._load_error) from e

    def _warm(self) -> None:
        from mlx_lm import generate

        self._ensure()
        prompt = self._tok.apply_chat_template([{"role": "user", "content": "Say ok."}], add_generation_prompt=True, tokenize=False)
        generate(self._model, self._tok, prompt, max_tokens=4)

    def warm(self) -> None:
        """Load weights and compile kernels on the MLX thread before the first question."""
        self._pool.submit(self._warm).result()
        self._last_used = time.time()
        if settings.local_keepwarm_s > 0 and self._keepwarm is None:
            self._keepwarm = threading.Thread(target=self._keepwarm_loop, name="mlx-keepwarm", daemon=True)
            self._keepwarm.start()

    def _keepwarm_loop(self) -> None:
        # On a machine short of memory the OS pages idle weights out, and the next question pays
        # for reading them back. A tiny generation now and then keeps them resident.
        while True:
            time.sleep(30)
            if time.time() - self._last_used >= settings.local_keepwarm_s:
                try:
                    self._pool.submit(self._warm).result(timeout=120)
                except Exception:  # noqa: BLE001
                    log.debug("keep-warm generation failed", exc_info=True)
                self._last_used = time.time()

    def _generate(self, messages: list[dict], on_text: OnText, should_stop: ShouldStop, out: list[str]) -> Generation:
        from mlx_lm import stream_generate
        from mlx_lm.sample_utils import make_sampler

        if should_stop():
            return Generation("", model=self.model, stopped=True)
        self._ensure()
        prompt = self._tok.apply_chat_template(
            [{"role": "system", "content": SYSTEM}, *messages], add_generation_prompt=True, tokenize=False
        )
        last = None
        stopped = False
        started = time.time()
        for r in stream_generate(self._model, self._tok, prompt, max_tokens=700, sampler=make_sampler(temp=0.1)):
            last = r
            if should_stop() or time.time() - started > self.TIME_LIMIT_S:
                stopped = True
                break
            if r.text:
                out.append(r.text)
                on_text(r.text)
        return Generation(
            "".join(out),
            input_tokens=getattr(last, "prompt_tokens", 0) or 0,
            output_tokens=getattr(last, "generation_tokens", 0) or 0,
            cost_usd=0.0,
            model=self.model,
            stopped=stopped and should_stop(),
        )

    def generate(self, messages: list[dict], on_text: OnText, should_stop: ShouldStop) -> Generation:
        # Prompt processing can't be interrupted, so don't make the caller wait for it after Stop:
        # return what has streamed so far; the MLX thread notices the flag at its next token and exits.
        out: list[str] = []
        late = [False]
        stop = lambda: should_stop() or late[0]  # noqa: E731
        started = time.time()
        self._last_used = started
        fut = self._pool.submit(self._generate, messages, on_text, stop, out)
        while True:
            try:
                gen = fut.result(timeout=0.25)
                self._last_used = time.time()
                return gen
            except concurrent.futures.TimeoutError:
                if should_stop():
                    return Generation("".join(out), model=self.model, stopped=True)
                if not out and time.time() - started > settings.local_first_token_s:
                    late[0] = True  # the MLX thread exits at its first token
                    raise ProviderError(
                        f"The local model hadn't started answering after {settings.local_first_token_s:.0f} s", retryable=True
                    )


# ------------------------------------------------------------------ extractive


_ASSIGN = r"\b{name}\b[ \t]*(?::[^=\n]+)?=(?![=>])[ \t]*([^;\n]+)"
_PROP = r"\b{name}\b[ \t]*:[ \t]*([^,;\n{{}}]+)"


class ExtractiveProvider:
    """No language model: answers 'what is X' from the defining line and otherwise lists the best passages."""

    name = "extractive"
    label = "Extractive (no model)"
    model = "extractive-v1"

    def available(self) -> tuple[bool, str | None]:
        return True, None

    def generate_from_hits(self, question: str, hits: list[Hit], on_text: OnText, missing: list[str] | None = None,
                           reason: str | None = None) -> Generation:
        parts: list[str] = []
        for tok in code_tokens(question):
            for i, h in enumerate(hits, start=1):
                m = re.search(_ASSIGN.format(name=re.escape(tok)), h.content) or re.search(
                    _PROP.format(name=re.escape(tok)), h.content
                )
                if m:
                    value = m.group(1).strip().rstrip(",")
                    if len(value) <= 80:
                        parts.append(f"`{tok}` is `{value}` [E{i}].")
                        parts.append(f"It is defined in `{h.path}` at line {h.start_line + h.content[: m.start()].count(chr(10))} [E{i}].")
                    break
            if parts:
                break
        if not parts:
            if not hits:
                parts.append("I couldn't find this in the indexed code.")
            elif missing:
                quoted = " or ".join(f"“{t}”" for t in missing[:3])
                parts.append(f"I couldn't find this in the indexed code. No indexed file mentions {quoted}.")
            else:
                parts.append(
                    f"{reason}, so here are the most relevant passages instead of a written answer."
                    if reason
                    else "These are the most relevant passages I found; no language model is connected, so this is a list rather than a written answer."
                )
                for i, h in enumerate(hits[:3], start=1):
                    what = f"`{h.symbol}`" if h.symbol else "a passage"
                    doc = _first_doc_line(h.content)
                    parts.append(f"- {what} in `{h.path}`{': ' + doc if doc else ''} [E{i}]")
        text = "\n".join(parts) if parts and parts[0].startswith("These") else " ".join(parts)
        on_text(text)
        return Generation(text, model=self.model)


def _first_doc_line(content: str) -> str | None:
    m = re.search(r"/\*\*\s*\n?\s*\*?\s*(.+?)(?:\*/|\n)", content)
    if m:
        return m.group(1).strip().rstrip("*/ ").strip()[:160] or None
    m = re.search(r"^\s*//\s*(.+)$", content, re.M)
    return m.group(1).strip()[:160] if m else None


# ------------------------------------------------------------------ registry

PROVIDERS = {
    "anthropic": AnthropicProvider(),
    "local": LocalProvider(),
    "extractive": ExtractiveProvider(),
}


def describe() -> list[dict]:
    rows = []
    for key, p in PROVIDERS.items():
        ok, why = p.available()
        rows.append({"id": key, "label": p.label, "model": p.model, "available": ok, "reason": why})
    return rows


def pick(requested: str | None) -> str:
    """Resolve 'auto' (or an unavailable choice) to the best provider that works here."""
    choice = requested or settings.default_provider
    if choice in PROVIDERS and choice != "auto" and PROVIDERS[choice].available()[0]:
        return choice
    for key in ("anthropic", "local", "extractive"):
        if PROVIDERS[key].available()[0]:
            return key
    return "extractive"
