# LLM_API: Aura Economics and its language model

Everything that talks to the language model lives here: finding the API key, choosing the model (set once, in
`llm_api/config.py`), making the calls, the rules that keep AI text grounded in the user's own figures, and the
**"Ask AI"** assistant's prompt and reply loop. The budget tips and the financial plan call the model through the same gateway.

The backend imports this package; nothing here imports the backend. The split is:

| Side | Owns |
| --- | --- |
| `backend/` | HTTP routes, sign-in, the database, and **what data the model may see** (`backend/app/services/context.py` builds the masked, aggregated summary). |
| `LLM_API/` | **How the model is called**: the key, the model and its settings, the prompts for Ask AI, the figure checks, and error handling. |

## Setup

1. **Set the Anthropic API key as `ANTHROPIC_API_KEY`** in `backend/.env` (git-ignored) or in the server's environment.
   **Never commit the key.** Ask the project manager for the team key; don't paste it into any tracked file, issue, or chat.
   - For local convenience you may instead put it in `LLM_API/APIKey.txt`, which git ignores. The file holds just the key
     (`sk-ant-...`). A `NAME=key` line, quotes, a label such as `Anthropic key: sk-ant-...`, and `#` comment lines are
     accepted too (a key inside a comment line is ignored, so an old key can be kept commented out). On macOS or Linux,
     make it private: `chmod 600 LLM_API/APIKey.txt`.
   - A key that was ever committed must be treated as leaked: revoke it in the Anthropic console and issue a new one.
     Removing the file does not remove it from the git history.
2. **Install the backend as usual, from `backend/`:** `pip install -r requirements.txt`. Its last line, `-e ../LLM_API`,
   installs this package in editable mode, so changes here take effect on the next server restart without reinstalling.
   Run pip from `backend/`, or the relative path won't resolve.
3. **Check it:** `python -m llm_api.smoke` sends Ask AI's real prompt with made-up figures to the model and prints the answer.
   It costs a fraction of a cent and never prints the key. It does **not** read `backend/.env`: it takes `LLM_MODEL`,
   `LLM_EFFORT`, `LLM_TIMEOUT_SECONDS` and `LLM_API_KEY_FILE` from the environment if they are set, and otherwise the
   defaults; `--model`, `--effort`, `--timeout` and `--key-file` override them.

Then run the backend (`uvicorn app.main:app --reload` from `backend/`) and the frontend with `npm run dev:http`, sign in,
link a sandbox bank, and use **Ask AI** in the header. (`npm run dev` uses the frontend's built-in mock instead, which
never calls the model.)

### Where the key is looked for

In this order; the first one that holds a key wins:

1. `LLM_API_KEY_FILE`, if set (in `backend/.env` or the environment). When it is set, the default files below are not read.
2. The `ANTHROPIC_API_KEY` setting. This is the normal place for the key.
3. `LLM_API/APIKey.txt` (git-ignored)
4. `APIKey.txt` at the repository root (git-ignored)

With no key at all, the AI features switch off: the assistant and the plan return `503 llm_unavailable`, budgets come back
without tips, and everything else works. Where the key came from (the file path, never the key) is logged at INFO level
on the first AI request; the backend doesn't turn INFO logging on by default, but `python -m llm_api.smoke` shows it.
The key never reaches the browser: only the backend calls the model.

## Files

| File | What it does |
| --- | --- |
| `llm_api/config.py` | The model, `MODEL_LABEL` (the neutral name plans show instead of the model), effort levels, the timeout, and `LLMConfig`. |
| `llm_api/keys.py` | Reads the key file and resolves the key in the order above. |
| `llm_api/gateway.py` | `AnthropicLLM` (the calls), `DisabledLLM` (no key), `build_gateway()`, and the errors `LLMUnavailable`, `LLMRefused` and `LLMCutOff`. |
| `llm_api/grounding.py` | The shared rules every prompt starts with, the AI disclaimer, and the dollar-figure checks. |
| `llm_api/assistant.py` | Ask AI: the prompt, the conversation format, and the reply loop. |
| `llm_api/smoke.py` | The live check above. |
| `tests/` | Unit tests. They use stand-ins for the model and never touch the network. |

The backend wires it up in `backend/app/deps.py` (`get_llm()`); the settings are in `backend/app/config.py`.

## How Ask AI answers a question

1. The backend checks the user has a linked account. If not, it replies with a fixed message asking them to link one,
   without calling the model (there is nothing to answer from).
2. It builds the user's masked, aggregated context and loads their last 10 chat messages.
3. `llm_api.assistant.generate_reply` sends the model a system prompt (the shared rules, the assistant's style, and the
   context as JSON) and the conversation, ending with the new question.
4. The reply is checked: every dollar figure must come from the context or the question (or be a sum or difference of
   two of them), and the reply must be at most 4,000 characters and not cut off at `max_tokens`. If not, the model gets one
   more try with a note saying what was wrong. A second failure returns `503 llm_unavailable`, and nothing is saved. Each
   rejection is logged (how many figures didn't match, never the reply).
   - Because only sums and differences are allowed, a what-if answer that works out a new amount (half of a figure, a
     yearly total) is rejected. The retry note asks the model to describe such changes in words instead.
5. The question and the reply are saved together and shown with the AI disclaimer.

The prompt asks for plain text with `•` bullets, because the chat shows replies exactly as written (Markdown would show up
as literal symbols, and screen readers read the reply aloud).

## Model settings

Set these in `backend/.env`:

| Setting | Default | Notes |
| --- | --- | --- |
| `LLM_MODEL` | set in `llm_api/config.py` | A model that supports adaptive thinking and the `effort` setting; others reject every request (HTTP 400). Any other value than the default is logged as a warning. |
| `LLM_EFFORT` | `low` | How much the model thinks before answering: `low`, `medium`, `high`, `xhigh`, `max`. |
| `LLM_TIMEOUT_SECONDS` | `12` | Per call. There are no automatic retries, so a failure shows up quickly. |

**Why `low` effort.** Measured on 2026-10-21 with the same six Ask AI questions against fake bank data:

| Effort | Ask AI reply time | Plan generation | Notes |
| --- | --- | --- | --- |
| `low` | 1.0 to 4.6 s | 3.8 to 4.3 s | Every figure correct; comparisons are sometimes worded awkwardly. |
| `medium` | 1.3 to 9.1 s | 6.2 s | Slightly clearer reasoning, but the slowest reply came close to the 12 s timeout. |

**Upgrading an existing `backend/.env`:** the old `.env.example` set `LLM_MODEL` to a different model. A `.env` copied
from it still overrides the new default, so delete that line.

If you switch to `medium` or higher, raise `LLM_TIMEOUT_SECONDS` too. The plan's target is 15 s at p95 (API contract §6.5).

**Model specifics the gateway handles:**
- It thinks before answering, and its thinking counts toward `max_tokens`. Callers size `max_tokens` for the answer, and
  the gateway adds room for the thinking (`THINKING_HEADROOM`). It reads only the `text` blocks of a reply.
- It rejects `temperature`, `top_p` and `top_k`, and replies that would continue an assistant message ("prefill"), so the
  gateway sends none of them and every conversation ends with the user's question.
- Its safety checks can decline a request (`stop_reason: "refusal"`). The gateway raises `LLMRefused`, and Ask AI answers
  with a polite "I can't help with that" instead of an error. There is no automatic fallback model.
- A reply cut off at `max_tokens` (`LLMCutOff`) is never shown half-finished: Ask AI asks once more for a shorter answer,
  and the plan and budget tips treat it as a failure.
- The system prompt is cached for 5 minutes, so later questions in a conversation are faster and cheaper.

**Cost.** At the rates when this was written ($0.10 per million input tokens and $0.50 per million output tokens for
prompts under 100K tokens), one Ask AI question costs well under a tenth of a cent: thousands of questions per dollar.

## When something goes wrong

The server log (logger `aura_economics.llm`) says what happened, without the key or the user's data:

| Log line | Meaning |
| --- | --- |
| `No Anthropic API key found in ...` | No `ANTHROPIC_API_KEY` and no key file: AI features are off. |
| `Anthropic rejected the API key (HTTP 401) ... Check <source>.` | The key is wrong or revoked. Replace it in the file or setting the line names, and restart. |
| `This API key is not allowed to use ...` / `Model ... was not found` | The key's account can't use that model, or `LLM_MODEL` is misspelled. |
| `Anthropic rate limit reached (HTTP 429)` | Too many requests for the account's tier; users see "temporarily unavailable". |
| `The model did not answer within 12.0s.` | A timeout. See the effort notes above. |
| `The model declined the request` | A safety refusal; Ask AI answered politely. |
| `The model's reply was cut off at max_tokens` | The answer ran out of room; Ask AI retries once for a shorter one. |
| `Ask AI reply rejected (try N of 2): ...` | A reply failed the figure or length check (logged at INFO). |
| `Ask AI gave up after two rejected replies ...` | Both tries were rejected, so the user got `503`. This is not an outage. |
| `LLM_MODEL is ..., not the default ...` | `backend/.env` picks another model; see "Upgrading an existing `backend/.env`". |

The key is read once per server process, so restart the backend after changing it.

## Tests

```bash
cd LLM_API
python -m pytest                  # 60 tests, no network, no key needed (use the backend's virtual environment)
python -m llm_api.smoke           # live: one Ask AI question to the model (needs the key)
```

The backend's own tests (`cd backend && pytest`) replace the model with a fake and point `LLM_API_KEY_FILE` at an empty
file, so they never read the real key or call the model.
