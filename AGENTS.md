# Tempo: Agent Guidelines & Instructions

## Project Overview
Tempo is a personal, local-first, zero-backend Progressive Web App (PWA) for managing dated tasks, Soon (undated one-time) tasks, Someday (uncommitted) tasks, and recurring routines (chores, habits, maintenance).
It syncs data to the user's private Google Drive hidden application folder (`drive.appdata`).

## Expected Usage Patterns & UX Principles
Keep these real-world usage patterns in mind when proposing UI, navigation, or feature changes:
- **Primary workspace views (`Calendar`, `Soon`, `Someday`, `Recurring`, `Custom`)**:
  - `Calendar` and `Custom` are daily workspaces; prioritize vertical space and low header clutter (especially on mobile portrait and compact landscape), and avoid dedicating permanent chrome (such as a bottom tab bar) to infrequently visited views.
  - `Custom` combines calendar tasks, recurring routines, and `Soon` tasks with independent view toggles (all visible by default).
  - `Soon` holds committed undated one-time tasks; `Someday` holds uncommitted / far-future tasks.
- **Infrequent secondary destinations**:
  - `Recurring` (for reviewing active recurring schedules) and `Someday` (for parking far-off ideas) are visited less frequently than daily planning. Keep navigation and screen organization uncluttered and extensible for additional occasional views.
- **Rare, transitory utilities (`Search`)**: Search is seldom used and purely transitory (find a task, act on it or jump to its date, then return). Avoid giving it dedicated mobile header space; keep it tucked in a menu/drawer (with `/` shortcut on desktop).
- **Personal scope**: Single-user personal task manager (no collaboration/backend); organizational lists and folders are intentionally out of scope.

## Local GPU Subagent Offloading Policy (MANDATORY)
You have access to the `local-gpu-subagent` MCP server backed by a deterministic Python compression layer and an optional local RTX 5070 Ti (`Qwen2.5-Coder-14B`). To conserve cloud quota without sacrificing accuracy, obey these routing rules on every turn:

1. **NEVER use native terminal/shell tools (`run_command`, `bash`, etc.) to run tests, builds, linters, or typechecks first.**
   - Call `local_run_and_diagnose` (`cwd="~/work/tempo"`). **100% deterministic (zero LLM calls)** — works fast even when the GPU LLM is offline.
   - Pass a single `command` (`npx vitest run`, `npm run build`, `npx tsc -b`, `npm run lint`) or batch multiple checks in one call via `commands=["npm run build", "npx vitest run", "npm run lint"]` (returns `PASS (exit 0) [N/N passed: ...]` when all pass, or compact deterministic diagnostics only for failing commands).
   - Extracts complete failing `file:line — test name` lists and verbatim Expected/Received diffs for Vitest/Jest failures (stripping `happy-dom`/React stderr noise), formats deduplicated verbatim `tsc`/`oxlint`/`eslint` diagnostics, and returns noise-stripped head+tail excerpts for unrecognized failures. Leave `group_warnings` off on normal runs; pass `group_warnings=True` (or `warning_rule="..."`) only when actively cleaning linter warnings.
2. **Large File Reading, Outlines & Multi-Range Reads — use `local_edit_packet` + targeted `read_file`:**
   - `local_edit_packet` is **100% deterministic (zero LLM calls)**.
   - Use `local_edit_packet(file_path, outline=True, cwd="~/work/tempo")` for compact `Lstart-Lend` outlines (including internal React component landmarks, Markdown `#`–`####` headings, and CSS `@layer`/`@keyframes`/`:root` blocks).
   - Use `local_edit_packet(file_path, line_ranges=["120-165", "890-930"], cwd="~/work/tempo")` to read multiple non-contiguous slices from one large file in a single call instead of chaining `read_file` turns.
   - Use `local_edit_packet(file_path, symbols=[...], cwd="~/work/tempo")` before editing or inspecting known symbols (whole function ≤ 120 lines, ~90 lines when longer, custom `max_lines` optional, plus capped call sites; detects imported-only symbols), or `query="..."` for deterministic keyword-matched symbol excerpts.
   - For files ≤ 150 lines, or a single targeted range, use `read_file(Path, StartLine, EndLine)`.
3. **Codebase Search & Cross-File Tracing — use `local_search_codebase`:**
   - Use `local_search_codebase(pattern, question="", cwd="~/work/tempo", glob="", mode="auto", exclude_tests=False, definitions_only=False)` instead of multi-turn native `grep`/`rg` + `read_file` chains and for exhaustive *"find every/all..."* searches.
   - Modes: `mode="files"` (file hit counts only, 0 LLM), `mode="compact"` (1-line `path:line: code` index for any file count, 0 LLM), `mode="hunks"` (context hunks), or `mode="auto"` (raw ≤ 4,000 chars, compact for 1–4 files or `context_lines=0`, else local 14B integer-ID reranker with TF-IDF fallback on transient errors).
   - Prefer explicit `exclude_tests=True` and `definitions_only=True` when searching production code or declarations.
4. **Repo Structure, Dependencies & Unused Exports — use `local_repo_map`:**
   - `local_repo_map` is **100% deterministic (zero LLM calls)**. Use it instead of ad-hoc `find` / `wc -l` / `node -e` walker scripts:
     - `mode="tree"` (`cwd="~/work/tempo"`, `path=...`, `glob=...`): lists files with line counts and exported symbols, respecting `.gitignore`.
     - `mode="deps"` (`cwd="~/work/tempo"`, `path="<file>"`): returns outgoing imports, incoming non-test source importers, and covering test files in one shot.
     - `mode="unused_exports"` (`cwd="~/work/tempo"`, `path=...`, `glob=...`): finds exports with zero external references or test-only references.
5. **Tests & Boilerplate — cloud by default; `local_update_test_file` optional:**
   - Write **all new test files** and **complex mocked/React/integration test edits** directly in cloud (`write_file` / `edit_file`).
   - `local_update_test_file(..., append_only=True, target_describe="...", verify_command="npx vitest run <file_path>")` is **optional** only for simple, mechanical pure-unit test additions (at most **1 call per turn** — never batch in parallel; deduplicates single- and multi-line imports and restores the original file on failure, with `max_retries=1` and a 110s wall-clock budget).
6. **Git Diffs & Commit History — use `local_analyze_git_diff` and `local_git_history`:**
   - Use `local_analyze_git_diff(repo_path="~/work/tempo", ref_range="HEAD", paths="")` instead of native `git diff` (deterministic diff index + bounded verbatim hunks; zero LLM by default, optional `summarize=True`).
   - Use `local_git_history(repo_path="~/work/tempo", query="", paths="", limit=15)` instead of native `git log`, `git show`, or `git log -S` (deterministic compact commit logs with `include_patches=False`; zero LLM by default, optional `include_patches=True` and `summarize=True`).
7. **Verbose Read-Only CLI / Log Commands — `local_run_and_summarize` (optional):**
   - Use `local_run_and_summarize(command, question, cwd="~/work/tempo")` only for genuinely huge (> 3,500 chars) unstructured read-only outputs (e.g., `modern-web-guidance` searches, logs, large JSON/CSV inspections). Outputs ≤ 3,500 chars return raw; larger summaries are citation-verified.
8. **Local 14B Model Limits (Keep in Cloud):**
   - Most tools run **100% deterministically** with zero LLM calls (`local_run_and_diagnose`, `local_edit_packet`, `local_repo_map`, `local_analyze_git_diff`, `local_git_history`, `local_check_health`, and `mode="files"|"compact"` / ≤ 4-file / ≤ 4 KB `local_search_codebase`).
   - The local 14B model (`Qwen2.5-Coder-14B`, serialized via semaphore with 90s read timeout) is used only for: 5+ file `local_search_codebase` ID reranking, optional simple pure-unit `local_update_test_file`, optional large `local_run_and_summarize`, and opt-in `summarize=True` on git tools.
   - **Keep in cloud**: code comprehension/review, architecture/security/correctness reasoning, debugging root causes, concurrency/state-machine analysis, new test files, and complex test edits.
9. **Cloud-Only Fallback (Mandatory):**
   - **Do NOT silently fall back to cloud-only** the first time in a session that a `local-gpu-subagent` tool returns `[LOCAL LLM UNAVAILABLE: ...]` (raised only for server-offline errors, not transient read timeouts which fall back automatically in search).
   - Instead, **stop and ask the user** (using `ask_question` when available, or plain text in CLI sessions) whether they want to:
     1. **Start/restart the local LLM server** (`192.168.253.103:8080`) — once they confirm it is up, call `local_check_health()` to verify connectivity and retry; or
     2. **Continue cloud-only for the rest of this session** — once approved, proceed directly with native tools (`read_file`, `run_command`, `write_file`, `edit_file`, and any fallback payload already returned) without asking again in that session.
   - All deterministic tools continue working with zero interruption even when the GPU server is offline.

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
