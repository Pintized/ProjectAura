"""Finding the Anthropic API key. It is read from a file on the server; it is never logged or sent to the browser."""

import logging
import re
from pathlib import Path

log = logging.getLogger("aura_economics.llm")

KEY_FILE_NAME = "APIKey.txt"
LLM_API_DIR = Path(__file__).resolve().parent.parent  # the LLM_API directory (the package is installed in editable mode)
# Looked for in this order: LLM_API/APIKey.txt, then APIKey.txt at the repository root.
DEFAULT_KEY_FILES = (LLM_API_DIR / KEY_FILE_NAME, LLM_API_DIR.parent / KEY_FILE_NAME)

_ANTHROPIC_KEY = re.compile(r"sk-ant-[A-Za-z0-9_-]+")


def read_key_file(path: Path) -> str | None:
    """The key in `path`, or None if the file is missing or holds no key.

    Accepts a bare key, `NAME=key`, a quoted key, comment lines, or a label such as `Anthropic key: sk-ant-...`.
    The file's contents are never logged.
    """
    try:
        text = path.read_text(encoding="utf-8-sig")  # -sig: tolerate the byte-order mark some Windows editors add
    except FileNotFoundError:
        return None
    except (OSError, UnicodeDecodeError) as exc:
        log.warning("Could not read the API key file %s (%s)", path, type(exc).__name__)
        return None
    lines = [line.strip() for line in text.splitlines()]
    lines = [line for line in lines if line and not line.startswith("#")]  # a commented-out (old) key must not win
    match = _ANTHROPIC_KEY.search("\n".join(lines))
    if match:
        return match.group(0)
    for line in lines:
        if "=" in line:
            line = line.split("=", 1)[1]
        return line.strip().strip("'\"").strip() or None
    return None


def resolve_api_key(key_file: str | Path | None = None, fallback: str | None = None) -> tuple[str | None, str]:
    """(key, where it came from). A `key_file` replaces the default locations rather than adding to them; `fallback`
    (the ANTHROPIC_API_KEY setting) is used only when no file holds a key."""
    candidates = [Path(key_file).expanduser()] if key_file else list(DEFAULT_KEY_FILES)
    for path in candidates:
        key = read_key_file(path)
        if key:
            return key, str(path)
    if key_file and not candidates[0].exists():
        log.warning("LLM_API_KEY_FILE is set to %s, which does not exist", candidates[0])
    if fallback:
        return fallback, "the ANTHROPIC_API_KEY setting"
    return None, "nowhere"
