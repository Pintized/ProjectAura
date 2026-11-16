"""Finding the Anthropic API key. It comes from the server's environment (or a local, git-ignored key file); it is never
logged, committed, or sent to the browser."""

import logging
import re
from pathlib import Path

log = logging.getLogger("aura_economics.llm")

KEY_FILE_NAME = "APIKey.txt"
LLM_API_DIR = Path(__file__).resolve().parent.parent  # the LLM_API directory (the package is installed in editable mode)
# Local key files, git-ignored, tried after the ANTHROPIC_API_KEY setting: LLM_API/APIKey.txt, then APIKey.txt at the root.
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


def resolve_api_key(key_file: str | Path | None = None, env_key: str | None = None) -> tuple[str | None, str]:
    """(key, where it came from), looked for in this order:

    1. `key_file` (the LLM_API_KEY_FILE setting), when it is set. It is an explicit choice, so it comes first.
    2. `env_key` (the ANTHROPIC_API_KEY setting). This is the normal place for the key: the server's environment or
       backend/.env, both of which stay out of git.
    3. The default key files, only when LLM_API_KEY_FILE is not set. They are git-ignored, for local convenience.
    """
    if key_file:
        path = Path(key_file).expanduser()
        key = read_key_file(path)
        if key:
            return key, str(path)
        if not path.exists():
            log.warning("LLM_API_KEY_FILE is set to %s, which does not exist", path)
    if env_key:
        return env_key, "the ANTHROPIC_API_KEY setting"
    if not key_file:
        for path in DEFAULT_KEY_FILES:
            key = read_key_file(path)
            if key:
                return key, str(path)
    return None, "nowhere"
