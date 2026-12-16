## Terminal & Environment

- Run all Python through **uv**: `uv run python ...` or `uv run --locked python ...`. Never call bare `python`, `python3`, or `py`.
- Before first use in a session, run `uv --version` once. If it's missing, say so and stop rather than falling back to other interpreters or tools.

- In **Git Bash on Windows**, use `npx` rather than `npx.cmd`. The Bash launcher avoids the batch launcher's path-quoting failure in this environment.

## Windows / Git Bash Gotchas

- Windows Python (via `uv run`) cannot read Git Bash `/tmp/...` paths. Save temp files in a gitignored project folder (e.g. `.tmp/`) or pipe data through stdin: `cat file | uv run python -c '...'`.
- Run `uv run python -m django ...` from the project root. `django-admin` needs `--pythonpath .` to import the settings module.
- Before running git commands, check that the folder is a repository once, and don’t repeat the check.

## Templates and HTML and CSS

- Immediately after writing or editing a template, compile-check it (render once with Django's test client) before doing anything else.
- If a template looks corrupted, find the problem with `grep -n` or a small line range. Never print a whole template file back into the conversation.
- Fix with targeted edits. Don't rewrite the whole file.
- When making CSS changs, update the version number in the `<link>` tag to force browsers to reload the file. Use a timestamp or git commit hash.

## Modern Web Guidance

- Load the installed `modern-web-guidance` skill, then browse `~/.agents/skills/modern-web-guidance/guides/` and read the relevant Markdown guides directly. Use this local lookup instead of the skill's `npx` search and retrieval commands.
- If no relevant local guide is available, note that and proceed. Do not fetch or install the npm CLI for guidance lookup.

## Inspecting APIs and Large Data

Never dump large API responses, files, or command output into the conversation. Every token in context is re-sent on every later step, so one big payload can dominate the cost of a session.

- **Do not use a generic "Fetch URL" or web-fetch tool on JSON/API endpoints.** Use the terminal so you control what gets printed.
- **Truncate by default.** Show the response size, the top-level keys, and the first record only.
- **Fetch once.** Save the response to a temp file (e.g. `/tmp/response.json`) and run later queries against the file instead of re-fetching.
- **Cap output** from any command at roughly 100 lines or 5 KB. Pipe through `head -c 5000` or `head -n 100` when unsure.

Preferred patterns:

```bash
# Python equivalent (no jq needed)
uv run python - <<'EOF'
import json
d = json.load(open("/tmp/response.json"))
items = d["data"]
print(len(items))
print(json.dumps(items[0], indent=2)[:2000])
print(sorted({k for m in items for k in m}))
EOF
```

## Editing Discipline

- Prefer small, targeted edits over rewriting whole files.
- Keep test and build output short: pipe through `tail -n 30`, or use quiet flags (`-q`).
- If a tool or skill fails because it can't run in this environment, do not retry it. Note the failure and move on.

## Context Hygiene

Everything in the conversation is re-sent on every later step, so keep it small.

### Reading files
- Use `grep -n` (or `rg -n`) to locate what you need, then read only that line range. Don't open whole files over ~200 lines.
- Don't re-read a file you just wrote or edited. The edit result already shows what changed.
- Exclude noise from searches and listings: `.venv/`, `node_modules/`, `__pycache__/`, `.git/`, lockfiles, minified or generated files.
- List directories at shallow depth. Never list recursively from the project root.

### Command output
- Pipe failing commands through `2>&1 | tail -n 20`. For Python tracebacks, the last lines are the useful ones.
- Prefer quiet flags (`-q`, `--quiet`, `--no-progress`) for installs, tests and builds.
- Combine related checks into one command instead of many small ones, but keep the combined output capped.

### Writing code
- Write files with normal formatting, one statement or element per line. Long single-line output is expensive to debug and can't be patched with small edits.
- Create each file once, correctly. Use targeted edits afterward.

### Skills and tools
- Load a skill only when the task clearly matches its purpose. Skip skills whose tooling is known not to work here.
- Don't repeat explanations of a failure or a decision you've already stated.

### Long sessions
- If a session has drifted into a new task, say so and suggest starting a fresh session rather than carrying old context along.

## Verifying Web UI

- Rendering with a 200 status is not verification. Django does not validate HTML.
- After writing or editing HTML, check it before reporting success:
  1. Run a tag-balance check with Python's stdlib `html.parser` (report unclosed or mismatched tags).
  2. Confirm every `getElementById` / `querySelector` target in the JS exists in the rendered HTML.
  3. Load the page in headless Edge and count rendered cards:
     `"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu --virtual-time-budget=5000 --dump-dom http://127.0.0.1:8000/ | grep -c 'class="model"'`
- Never write "verified" unless the page was loaded in a browser. Otherwise say exactly what was and wasn't tested.

## HTML Authoring

- Write templates in small pieces (partials or one section per edit), one element per line.
- Never fix HTML with `sed -i` line numbers. Use targeted string replacements, then re-run the checks above.

## Shell Output

- Check for tools with `command -v NAME >/dev/null 2>&1 && echo yes || echo no`. Never use `which`, which prints the whole PATH on failure.
- Don't assume `jq` is installed. Use `uv run python` for JSON.
- Don't reload a skill already loaded in this session.
