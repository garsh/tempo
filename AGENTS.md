# Tempo: Agent Guidelines & Instructions

## Project Overview
Tempo is a personal, local-first, zero-backend Progressive Web App (PWA) for managing dated tasks, undated tasks, and recurring/periodic routines (chores, habits, maintenance).
It syncs data to the user's private Google Drive hidden application folder (`drive.appdata`).

## Expected Usage Patterns & UX Principles
Keep these real-world usage patterns in mind when proposing UI, navigation, or feature changes:
- **Daily primary workspace (`Tasks` — Calendar + Undated)**: Used almost exclusively every day. Prioritize vertical space and low header clutter (especially on mobile portrait and compact landscape), and avoid dedicating permanent chrome (such as a bottom tab bar) to infrequently visited views.
- **Flexible `Tasks` visibility**: Users want independent view options to show or hide dated calendar tasks and undated tasks (both visible by default).
- **Infrequent secondary destinations**:
  - `Recurring` is a real destination for reviewing active recurring schedules (e.g., checking whether a routine is already configured), but is only visited occasionally (~once per month).
  - **Future extensibility**: A separate "Long-Term Planning" view (for uncommitted / someday-maybe tasks, distinct from committed undated tasks) is under consideration for later. Navigation and screen organization should accommodate additional occasional views cleanly without redesign.
- **Rare, transitory utilities (`Search`)**: Search is seldom used and purely transitory (find a task, act on it or jump to its date, then return). Avoid giving it dedicated mobile header space; keep it tucked in a menu/drawer (with `/` shortcut on desktop).
- **Personal scope**: Single-user personal task manager (no collaboration/backend); organizational lists and folders are intentionally out of scope.

## Local GPU Subagent Offloading Policy (MANDATORY)
You have access to the `local-gpu-subagent` MCP server backed by a local RTX 5070 Ti. To conserve cloud quota, you MUST obey these routing rules on every turn:

1. **NEVER use native terminal/shell tools (`run_command`, `bash`, etc.) to run tests, builds, linters, or typechecks first.**
   - Whenever executing tests, builds, linters, or typechecks (either requested by the user or when beneficial to verify changes), you MUST call the MCP tool `local_run_and_diagnose(command, cwd="~/work/tempo")`.
   - Pass the matching npm/npx script directly to `local_run_and_diagnose`:
     - **Unit Tests**: `npx vitest run`
     - **Build**: `npm run build`
     - **Typecheck**: `npx tsc -b`
     - **Lint**: `npm run lint`
   - Passing runs (`exit 0`) succeed locally with zero LLM calls even if the GPU LLM is offline. Leave `group_warnings` off (default `PASS (exit 0)`) on normal runs; pass `group_warnings=True` (or `warning_rule="..."`) only when actively cleaning linter warnings.
2. **NEVER read files over 150 lines directly into cloud context first; use `local_edit_packet` before editing known symbols and skip `local_inspect_file` for single small files (≤ 150 lines).**
   - Before editing known symbols in a file > 150 lines, call `local_edit_packet(file_path, symbols=[...], cwd="~/work/tempo")` first (100% deterministic, zero GPU wait; returns whole short functions / ~40 lines for long ones plus capped call sites) instead of chaining `read_file` calls.
   - Use `local_inspect_file(file_path, question, cwd="~/work/tempo", extra_file_paths=...)` only for **focused comprehension questions** on 1 large file (> 150 lines) or 2–3 small related files (≤ 32 KB total). For single files ≤ 150 lines, skip both and read directly with your native file-reading tool.
   - **Never** use `local_inspect_file` for **exhaustive "find every/all occurrences" audits** (use `local_search_codebase` instead) or to read **known symbols/exact code before editing** (use `local_edit_packet`, or a targeted line-range native `read_file` once lines are located). `local_inspect_file` slices large files (32 KB cap) and emits a `[Coverage: ...]` notice when partial; treat partial-slice answers as non-exhaustive.
3. **Use `local_search_codebase(pattern, question, cwd="~/work/tempo", glob="")`** instead of multi-turn native `grep`/`rg` + `read_file` chains when tracing usages or flows across files, and instead of `local_inspect_file` for exhaustive *"find every/all..."* searches. It reranks matches across all files for `question` and returns ~4,000-char capped verbatim `path:line` excerpts + a `path (N hits)` index (skipping the LLM when raw matches ≤ 3,000 chars).
4. **Use `local_draft_code` and `local_update_test_file` for tests and boilerplate:**
   - Split responsibility strictly: **cloud decides exact inputs, edge cases, and expected values; local writes the test code and runs `verify_command`**.
   - For new files, call `local_draft_code(specification, reference_file_path, output_path="<path>", cwd="~/work/tempo", source_file_paths=[...], source_symbols=[...], verify_command="npx vitest run <output_path>")` (pass `overwrite=True` only when intentionally replacing an existing file; pass `source_symbols` to scope large source modules) so the local LLM writes directly to disk and self-verifies/repairs locally instead of burning cloud output tokens. Do NOT natively `read_file` `reference_file_path` or `source_file_paths` just to pass them in.
   - For existing test files ≤ 12,000 chars, call `local_update_test_file(file_path, specification, reference_file_path, cwd="~/work/tempo", source_file_paths=[...], source_symbols=[...], verify_command="npx vitest run <file_path>")`. For test files > 12,000 chars, call `local_update_test_file(..., append_only=True, target_describe="...")` to splice new tests without rewriting the file (use targeted native edits only when modifying existing middle lines). Verify with `local_run_and_diagnose` if `verify_command` was omitted.
5. **Use `local_analyze_git_diff` and `local_git_history` for git diffs and commit archaeology:**
   - Use `local_analyze_git_diff(repo_path="~/work/tempo", task=..., ref_range="HEAD", paths="")` for working-tree, staged (`"--cached"`), commit-range (`"a..b"`), or single-commit (`"<sha>^!"`) diffs.
   - Use `local_git_history(repo_path="~/work/tempo", task=..., query="", paths="")` instead of native `git log`, `git show`, or `git log -S`.
6. **Use `local_run_and_summarize(command, question, cwd="~/work/tempo")`** for read-only informational commands with large outputs (e.g., `modern-web-guidance` searches, logs, CSV/JSON inspections).
7. **Local 14B Model Limits (Keep in Cloud):**
   - The local backend is a 14B model (`Qwen2.5-Coder-14B`, 32k context) — ideal for deterministic tools (`local_run_and_diagnose`, `local_edit_packet`, `local_search_codebase`), focused single-file comprehension, failure diagnosis, and boilerplate/test drafting with verification.
   - **Do NOT offload to the local LLM**: exhaustive codebase audits (*"find every/all..."*), cross-file architectural/security/correctness reasoning, subtle concurrency/state-machine analysis, or deciding test edge cases and expected assertions. Keep those in the cloud model using deterministic verbatim excerpts (`local_search_codebase` / `local_edit_packet`).
8. **Cloud-Only Fallback (Mandatory):**
   - **Do NOT silently fall back to cloud-only** the first time in a session that a `local-gpu-subagent` tool returns `[LOCAL LLM UNAVAILABLE: ...]`.
   - Instead, **stop and ask the user** (using `ask_question` when available, or plain text in CLI sessions) whether they want to:
     1. **Start/restart the local LLM server** (`192.168.253.103:8080`) — once they confirm it is up, call `local_check_health()` to verify connectivity and retry; or
     2. **Continue cloud-only for the rest of this session** — once approved, proceed directly with native tools (`read_file`, `run_command`, `write_file`, `edit_file`, and any fallback payload already returned) without asking again in that session.
   - Non-LLM fast paths (passing `local_run_and_diagnose` runs on `exit 0`, `local_run_and_diagnose(..., group_warnings=True)`, known-symbol `local_edit_packet`, small `local_search_codebase` results `<= 3,000` chars, small-file `local_inspect_file`, short outputs) continue working without interrupting the user.

## Agent Guidelines & Boundaries
- **Build & Test Verification**: When making a change that affects the app, run these with `local_run_and_diagnose` (cwd `~/work/tempo`) and confirm each succeeds before finishing:
  - `npm run build`
  - `npx vitest run`
  - `npm run lint`
  Do not run them if the only action taken was creating a commit, or if the edit cannot change build, test, or lint output (for example this guidelines file). `npm run build` already runs `tsc -b`, so do not also run a separate typecheck.
- **Git Commits**: Do NOT create Git commits automatically. Wait for the user to explicitly request the creation of a commit.
- **Implementation Plans & Handling Investigations**: Whenever the user asks you to plan something or whenever producing an implementation plan for review, ALWAYS write the plan to a dedicated user-facing `implementation_plan.md` artifact (`UserFacing: true`, `RequestFeedback: true`) rather than posting it only inline in chat, so the user can review and add inline comments directly on the document. If running in read-only plan mode where `write_file` is blocked, hand off via `exit_plan_mode` solely to write the `implementation_plan.md` artifact and then stop for user review without implementing the planned code changes yet. If the user asks you to locate bugs or inefficiencies in the code, and you find several, list them in that implementation plan file (identified by capital letters). Include a description, example user scenarios to trigger it (understandable to an end-user, in addition to any more technical description), and the best fix. Also include a status for each item (planned, implemented, skipped). Estimate a complexity of each fix (how likely it is to introduce new bugs).
- **Modern Web Guidance Disclosure**: Do NOT include the `### Modern Web Guidance` disclosure section in chat responses, even when the `modern-web-guidance` skill is consulted.

## Commands & Workflows
- **Development Server**: `npm run dev`
  - Runs on port `5180` (binds to `0.0.0.0` / host: true).
  - Configured to accept `bird.lan:5180` (and `localhost:5180`), and proxies `/api` to `http://127.0.0.1:3002`.
  - **Local OAuth Refresh Proxy**: `npm run dev:auth` runs `auth-server/server.ts` on port `3002` (reads `.env`).
  - **Updating**: Vite serves source files with Hot Module Replacement (HMR), so `src/` edits appear automatically. Restart `npm run dev` only if `vite.config.ts` or `package.json` dependencies change.
- **Run Unit Tests**: `npx vitest run`
- **Production Build & Server (`https://tempo.bot.nu`)**: `npm run build`
  - Served by the `caddy-proxy` Docker container (configured in `/home/bgarcia/work/ourmaps/Caddyfile`), which bind-mounts `/home/bgarcia/work/tempo/dist` read-only at `/srv/tempo` and routes `/api/auth/*` to the `tempo-auth` container (`auth-server/`).
  - **Updating**:
    1. Run `npm run build` (`tsc -b && vite build`) to regenerate `dist/`.
    2. If `dist/` was ever deleted and recreated rather than updated in-place, run `docker restart caddy-proxy` so the bind mount reattaches to the new directory.
    3. If `auth-server/` changed, rebuild/restart `tempo-auth` from `/home/bgarcia/work/ourmaps` (`docker compose up -d --build tempo-auth`).
    4. **Browser / PWA updates**: Tempo uses `vite-plugin-pwa` in `prompt` mode with `PwaUpdatePrompt`. When a new build is deployed, clients check periodically (every 60s) and when regaining focus/visibility. Once the new service worker installs in the background, an "Update available" toast appears with a **Refresh** button to seamlessly activate and reload the new version.

## Architecture & Code Conventions
- **Local-First Data + Stateless OAuth Proxy**: Task data is stored in browser IndexedDB via Dexie.js and synced directly from the browser to Google Drive (`tempo_backup.json` in `drive.appdata`). A tiny stateless Node container (`auth-server/`, `tempo-auth` at `/api/auth/*`) exchanges Google authorization codes and refreshes access tokens using an AES-256-GCM encrypted `HttpOnly` cookie (`tempo_rt`) held by the browser—storing zero user data or tokens on disk.
- **Conflict Resolution**: Item-level Last-Write-Wins (LWW) based on `updatedAt`, Set Union for `completionHistory`, and soft-delete tombstones (`deletedAt`).
- **TypeScript Rules**: `verbatimModuleSyntax` is enabled in `tsconfig.app.json`. Always use `import type { ... }` when importing types and interfaces.
- **Styling**: Tailwind CSS v4.
