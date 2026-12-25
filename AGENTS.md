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
You have access to the `local-gpu-subagent` MCP server (11 deterministic-first tools) backed by a Python/tree-sitter/CLI compression layer and an optional local RTX 5070 Ti (`Qwen2.5-Coder-14B`). To conserve cloud quota without sacrificing accuracy, obey these routing rules on every turn:

1. **NEVER use native terminal/shell tools (`run_command`, `bash`, etc.) to run tests, builds, linters, or typechecks first.**
   - Call `local_run_and_diagnose` (`cwd="~/work/tempo"`). **100% deterministic (zero LLM calls)**.
   - Pass a single `command` (`npx vitest run`, `npm run build`, `npx tsc -b`, `npm run lint`) or batch multiple checks in one call via `commands=["npm run build", "npx vitest run", "npm run lint"]` (returns `PASS (exit 0) [N/N passed: ...]` when all pass, or compact diagnostics only for failing commands).
   - Supports Vitest/Jest failures (stripping `happy-dom`/React stderr noise), `tsc`/`oxlint`/`eslint`/`ruff`/`pyright` deduplicated verbatim diagnostics, and noise-stripped head+tail excerpts (+ spill-to-scratch handle when truncated). Leave `group_warnings` off on normal runs; pass `group_warnings=True` (or `warning_rule="..."`) only when actively cleaning linter warnings.
2. **Large File Reading, Skeletons, Outlines & Multi-Range Reads — use `local_edit_packet` + targeted `read_file`:**
   - `local_edit_packet` is **100% deterministic (zero LLM calls)**.
   - Use `local_edit_packet(file_path, skeleton=True, cwd="~/work/tempo")` first on unfamiliar large TS/TSX/JS/JSX/Python/CSS files to inspect imports, types/interfaces, component props, and signatures with bodies collapsed to `{ ... }` and `Lstart-Lend` ranges.
   - Use `local_edit_packet(file_path, outline=True, cwd="~/work/tempo")` for compact `Lstart-Lend` outlines (including React landmarks, Markdown `#`–`####` headings, and CSS `@layer`/`@keyframes`/`:root` blocks).
   - Use `local_edit_packet(file_path, line_ranges=["120-165", "890-930"], cwd="~/work/tempo")` to read multiple non-contiguous slices in one call instead of chaining `read_file` turns.
   - Use `local_edit_packet(file_path, symbols=[...], cwd="~/work/tempo")` before editing known symbols (AST-hardened boundaries, capped call sites, detects `imported_only`), or `query="..."` for keyword-matched excerpts.
   - For files ≤ 150 lines, or a single targeted range, use `read_file(Path, StartLine, EndLine)`.
3. **Codebase Search & Structural Rewrites — use `local_search_codebase` and `local_ast_rewrite`:**
   - Use `local_search_codebase(pattern=..., ast_pattern=..., lang=..., question="", cwd="~/work/tempo", glob="", mode="auto", exclude_tests=False, definitions_only=False)` instead of multi-turn `grep`/`rg` chains.
   - Prefer `ast_pattern="..."` (via `ast-grep`, 0 LLM) when matching syntax without comment/string/import noise. Always invoke `ast-grep` directly (never `sg`) if using CLI.
   - Regex modes: `mode="files"` (0 LLM), `mode="compact"` (1-line `path:line: code` index, 0 LLM), `mode="hunks"`, or `mode="auto"` (raw ≤ 4 KB, compact for 1–4 files / exhaustive queries, else 14B ID reranker with TF-IDF fallback).
   - For bulk structural refactors, use `local_ast_rewrite(ast_pattern, rewrite, cwd="~/work/tempo", lang=..., glob=..., paths=..., dry_run=True)` — preview the diff with `dry_run=True` first, then pass `dry_run=False` to apply.
4. **TypeScript Code Intelligence — use `local_ts_intel`:**
   - Use `local_ts_intel(action="definition"|"references"|"type_at"|"diagnostics", file_path, line=0, col=0, symbol="...", cwd="~/work/tempo")` (**0 LLM calls**) for exact inferred types, semantic-only references, jump-to-definition, and fast single-file diagnostics (warm workspace `ts.createLanguageService` worker with TS 7 `tsc --lsp` fallback).
5. **Repo Structure, Dependencies, Affected Tests & Unused Exports — use `local_repo_map`:**
   - `local_repo_map` is **100% deterministic (zero LLM calls)**. Use it instead of ad-hoc `find` / `wc -l` / walker scripts:
     - `mode="tree"` (`cwd="~/work/tempo"`, `path=...`, `glob=...`): line counts + exported symbols (`git ls-files`, `fd` fallback).
     - `mode="deps"` (`cwd="~/work/tempo"`, `path="<file>"`): outgoing imports, incoming source importers, covering tests.
     - `mode="affected_tests"` (`cwd="~/work/tempo"`, `path="a.ts,b.ts"` or empty for git-changed files): reverse-import BFS (up to 6 hops) returning direct + transitive test files so you can run targeted `npx vitest run <paths>` while iterating.
     - `mode="unused_exports"` (`cwd="~/work/tempo"`, `use_knip=True` default): runs `knip` for accurate unused files, exports, types, and deps (falling back to the built-in heuristic scanner).
6. **Tests & Boilerplate — cloud by default; `local_update_test_file` optional:**
   - Write **all new test files** and **complex mocked/React/integration test edits** directly in cloud (`write_file` / `edit_file`).
   - `local_update_test_file(..., append_only=True, target_describe="...", verify_command="npx vitest run <file_path>")` is **optional** only for simple pure-unit appends (max 1 call per turn; rollback on failure, 110s cap).
7. **Git Diffs & Commit History — use `local_analyze_git_diff` and `local_git_history`:**
   - Use `local_analyze_git_diff(repo_path="~/work/tempo", ref_range="HEAD", paths="", semantic=False)` (0 LLM default; skips lockfiles/generated bundles when `paths` is empty). Pass `semantic=True` (`difft`) to suppress whitespace/JSX reindentation noise. Opt-in `summarize=True`.
   - Use `local_git_history(repo_path="~/work/tempo", query="", paths="", limit=15)` (`include_patches=False` default, 0 LLM; opt-in `include_patches=True` / `summarize=True`).
8. **Verbose Read-Only CLI / Log Commands — `local_run_and_summarize` & Host CLI Slicers:**
   - Outputs ≤ 3,500 chars return raw. Larger outputs default to **0-LLM** IDF-ranked top-K numbered chunk excerpts + spill-to-scratch handle (`/tmp/local-gpu-mcp-spill/...`) — inspect slices with `local_edit_packet(line_ranges=[...])`. Pass `summarize=True` only when prose summarization is explicitly desired.
   - Host CLI slicers: `yq` (YAML/TOML/JSON), `htmlq` (HTML CSS selectors), `duckdb` (SQL on CSV/JSON/Parquet), `fd` (`.gitignore`-aware file discovery), `scc` (LOC/language breakdown), `ast-grep` (never `sg`), `difft` (semantic AST diff).
9. **Local 14B Model Limits (Keep in Cloud):**
   - Nearly all workflows run **100% deterministically** with zero LLM calls.
   - The local 14B model (`Qwen2.5-Coder-14B`, semaphore-serialized, 90s read timeout) is used only for: 5+ file regex `local_search_codebase` ID reranking, optional simple pure-unit `local_update_test_file`, and opt-in `summarize=True` on `local_run_and_summarize` / git tools.
   - **Keep in cloud**: code comprehension/review, architecture/security/correctness reasoning, debugging root causes, concurrency/state-machine analysis, new test files, and complex test edits.
10. **Cloud-Only Fallback (Mandatory):**
   - **Do NOT silently fall back to cloud-only** the first time in a session that a `local-gpu-subagent` tool returns `[LOCAL LLM UNAVAILABLE: ...]` (raised only for server-offline errors, not transient read timeouts which fall back automatically in search).
   - Instead, **stop and ask the user** (using `ask_question` when available, or plain text in CLI sessions) whether they want to:
     1. **Start/restart the local LLM server** (`192.168.253.103:8080`) — once they confirm it is up, call `local_check_health()` to verify connectivity and retry; or
     2. **Continue cloud-only for the rest of this session** — once approved, proceed directly with native tools without asking again in that session.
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
