#!/usr/bin/env bash
# SessionStart hook: keeps the shared skills repo current and tells the session what it is running on.
# Copy to <project>/.claude/session-start-hook.sh and register it in <project>/.claude/settings.json:
#   {"hooks": {"SessionStart": [{"hooks": [{"type": "command",
#     "command": "bash \"$CLAUDE_PROJECT_DIR/.claude/session-start-hook.sh\""}]}],
#    "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command",
#     "command": "for f in \"$HOME/.claude/hooks/careful-guard.sh\" /home/user/claude-skills/scripts/careful-guard.sh \"$HOME/claude-skills/scripts/careful-guard.sh\" \"$HOME/.claude-skills-repo/scripts/careful-guard.sh\"; do [ -f \"$f\" ] && exec bash \"$f\"; done; exit 0"}]}]}}
# The PreToolUse entry is careful-guard (destructive commands ask for confirmation): in the project's settings it is
# active from the first session in any container, cloud or local, with no user-level step.
# On a local machine the same entries can live once in ~/.claude/settings.json for every project.
#
# Whatever this prints reaches the session as context, so it states facts the session must act on:
# which skills commit is installed, whether it is behind origin/main, and whether the project repo
# is private (finite GitHub Actions minutes -> local `verify` is the push gate, see test-verification).
# It never fails the session: every step is best effort and exits 0.
set -u

# 0. Project copy only: when the user-level entry (cloud setup script) is registered and has a clone
#    to run, it already prints all of this; exit so the session gets one status line, not two.
#    The skills repo runs this file in place from its own .claude/settings.json and passes --project,
#    since its path is then the same one the user-level entry runs.
if { [ "${1:-}" = "--project" ] || [ "$(cd "$(dirname "$0")" && pwd)" = "${CLAUDE_PROJECT_DIR:-}/.claude" ]; } \
   && grep -q 'templates/session-start-hook.sh' "$HOME/.claude/settings.json" 2>/dev/null; then
  for f in /home/user/claude-skills "$HOME/claude-skills" "$HOME/.claude-skills-repo"; do
    [ -f "$f/templates/session-start-hook.sh" ] && exit 0
  done
fi

repo_url="${SKILLS_REPO_URL:-https://github.com/alessiogarifo92/claude-skills.git}"
t() { timeout "${HOOK_TIMEOUT:-20}" "$@"; }

# 1. Find the clone (attached repo in a cloud session, or a local checkout), else clone one.
dir=""
for d in "${SKILLS_REPO_DIR:-}" "$HOME/claude-skills" /home/user/claude-skills "$HOME/.claude-skills-repo"; do
  [ -n "$d" ] && [ -d "$d/.git" ] && { dir="$d"; break; }
done
if [ -z "$dir" ]; then
  dir="${SKILLS_REPO_DIR:-$HOME/.claude-skills-repo}"
  t git clone -q "$repo_url" "$dir" 2>/dev/null \
    || { echo "claude-skills: NOT INSTALLED (clone failed). Attach it with add_repo and run scripts/install.sh before any work, and say so in visible text."; dir=""; }
fi

# 1b. Remote-tracking refs. A checkout cloned with `git init` + `git fetch` (cloud containers do this) has no
#     remote.origin.fetch refspec, so every fetch only writes FETCH_HEAD and origin/main never moves. Then the
#     skills "behind" check below reads a stale ref, and the platform's Stop hook sees GitHub's squash-merge commits
#     on main as unsigned local-only commits and asks to rewrite main's history (never do that). Add the default
#     refspec and fetch once, for the project checkout and the skills clone; a refspec that is already set is kept.
fix_refspec() {
  local r="$1"
  [ -n "$r" ] && git -C "$r" rev-parse --git-dir >/dev/null 2>&1 || return 0
  git -C "$r" remote get-url origin >/dev/null 2>&1 || return 0
  [ -z "$(git -C "$r" config --get-all remote.origin.fetch 2>/dev/null)" ] || return 0
  git -C "$r" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*' || return 0
  if t git -C "$r" fetch -q origin 2>/dev/null; then
    echo "git: $r had no fetch refspec, so origin/* never updated; added the default one and fetched."
  else
    echo "git: $r had no fetch refspec; added the default one, but the fetch failed (offline?): run git -C $r fetch origin."
  fi
}
fix_refspec "${CLAUDE_PROJECT_DIR:-}"
[ "$(cd "${CLAUDE_PROJECT_DIR:-/nonexistent}" 2>/dev/null && pwd -P)" = "$(cd "${dir:-/nonexistent}" 2>/dev/null && pwd -P)" ] || fix_refspec "$dir"

# 2. Update it: fast-forward only, and only when the checkout is clean and has no commits of its own
#    (main, or a session branch created from it); a branch with unmerged work is reported, not touched.
if [ -n "$dir" ]; then
  status="fetch failed (offline?): freshness unknown"
  if t git -C "$dir" fetch -q origin main 2>/dev/null; then
    branch="$(git -C "$dir" rev-parse --abbrev-ref HEAD)"
    if [ -z "$(git -C "$dir" status --porcelain)" ] && git -C "$dir" merge-base --is-ancestor HEAD origin/main 2>/dev/null; then
      git -C "$dir" merge -q --ff-only origin/main 2>/dev/null || true
    fi
    behind="$(git -C "$dir" rev-list --count HEAD..origin/main 2>/dev/null || echo '?')"
    if [ "$behind" = "0" ]; then status="up to date with origin/main"
    else status="BEHIND origin/main by $behind commit(s) on branch '$branch': update it (git -C $dir pull --ff-only, or rebase the working branch) before relying on any skill"; fi
  fi
  bash "$dir/scripts/install.sh" >/dev/null 2>&1 || status="$status; install.sh FAILED"
  t bash "$dir/scripts/install-design-skills.sh" >/dev/null 2>&1 || status="$status; design skills (impeccable, emil) not installed"
  echo "claude-skills: $(git -C "$dir" log -1 --format='%h %cs') in $dir, $status."
fi

# 2b. careful-guard (destructive commands ask) must be registered where the session loads it: the project's
#     .claude/settings.json (preferred: committed, active from the first session anywhere) or ~/.claude/settings.json.
proj_settings="${CLAUDE_PROJECT_DIR:-$PWD}/.claude/settings.json"
if [ -n "$dir" ] && ! grep -q 'careful-guard.sh' "$HOME/.claude/settings.json" "$proj_settings" 2>/dev/null; then
  echo "careful-guard: NOT REGISTERED (neither $proj_settings nor ~/.claude/settings.json), so destructive commands run without a confirmation prompt. Add the PreToolUse entry from the header of $dir/templates/session-start-hook.sh to $proj_settings and commit it on the working branch as the first change (like the SessionStart entry: added, not asked); tell the user in visible text. It applies from the next session."
fi

# 2b'. model-guard (child sessions that may write code are opened on opus) is a user-level hook: an orchestrator opens
#      children from any project, so it is registered by the cloud setup script (or ~/.claude/settings.json locally).
if [ -n "$dir" ] && ! grep -q 'model-guard.sh' "$HOME/.claude/settings.json" "$proj_settings" 2>/dev/null; then
  echo "model-guard: NOT REGISTERED, so create_session is not checked for the Code-writing rule (code tickets on opus). Before opening any child session pass model explicitly by that rule yourself, and tell the user in visible text to re-paste $dir/templates/cloud-setup-script.sh into the environment's Setup script (claude.ai -> environment settings); locally, merge the create_session PreToolUse entry of $dir/settings.json into ~/.claude/settings.json."
fi

# 2b''. prompt-router (a new-project or UI/UX prompt is routed to project-lifecycle) is a user-level hook too.
if [ -n "$dir" ] && ! grep -q 'prompt-router.sh' "$HOME/.claude/settings.json" "$proj_settings" 2>/dev/null; then
  echo "prompt-router: NOT REGISTERED, so new-project and UI/UX prompts are not routed automatically. Route them yourself: a new app/project -> invoke project-lifecycle before anything else; UI/UX work -> project-lifecycle \"UI/UX work\" (UX research + at least 3 visual drafts before UI code). Tell the user in visible text to re-paste $dir/templates/cloud-setup-script.sh into the environment's Setup script (claude.ai -> environment settings); locally, merge the UserPromptSubmit entry of $dir/settings.json into ~/.claude/settings.json."
fi

# 2c. Prompt suggestions stay on globally (user setting, never per project): turn them back on if missing or off.
s="$HOME/.claude/settings.json"
if [ "$(jq -r '.promptSuggestionEnabled' "$s" 2>/dev/null)" != "true" ]; then
  if [ -s "$s" ] || echo '{}' > "$s"; then
    if jq '.promptSuggestionEnabled = true' "$s" > "$s.tmp" 2>/dev/null && mv "$s.tmp" "$s"; then
      echo "prompt suggestions: were OFF in $s, now set promptSuggestionEnabled: true. Tell the user in visible text; it applies from the next session."
    else
      rm -f "$s.tmp"
      echo "prompt suggestions: OFF and could not set promptSuggestionEnabled: true in $s (no jq or invalid JSON). Tell the user in visible text to add it by hand or via /config."
    fi
  fi
fi

# 2d. Token and usage-limit env, user level (never per project). Auto-compact at a 400K window (compacts around
#     360K tokens, not near the 1M window's ceiling), since the model cannot run /compact itself. 200K was too tight:
#     the fixed prefix (system prompt, tool names, skill list, CLAUDE.md) plus the post-compaction summary refilled it
#     in a few turns, and Claude Code stopped with "Your context window is full" (blocking limit / autocompact
#     thrashing) instead of compacting again. Plus the usage-limit watchdog, so a cloud session waits out a limit.
#     Settings env is reloaded live, so this applies to the running session within seconds. A value set in the environment
#     by something other than these settings is kept; in settings, a value is kept unless it is one this hook wrote earlier (stale_env).
want='{"CLAUDE_CODE_AUTO_COMPACT_WINDOW":"400000","CLAUDE_CODE_RETRY_WATCHDOG":"1","CLAUDE_CODE_RETRY_WATCHDOG_USAGE_LIMIT_RECHECK_MS":"300000"}'
stale_env='{"CLAUDE_CODE_AUTO_COMPACT_WINDOW":["200000"]}'
missing="$(jq -r --argjson w "$want" --argjson st "$stale_env" '(.env // {}) as $e
  | [$w | keys[] as $k | select(($ENV[$k] // "") == "" or $ENV[$k] == ($e[$k] // null)) | select(($e | has($k) | not) or ((($st[$k] // []) | index($e[$k])) != null)) | $k]
  | join(" ")' "$s" 2>/dev/null || echo '?')"
if [ "$missing" = "?" ]; then
  echo "session env: could not read $s (no jq or invalid JSON): auto-compact window not set. Tell the user in visible text."
elif [ -n "$missing" ]; then
  if jq --argjson w "$want" --arg m "$missing" '.env = ((.env // {}) + ($w | with_entries(select(.key as $k | $m | split(" ") | index($k)))))' "$s" > "$s.tmp" 2>/dev/null && mv "$s.tmp" "$s"; then
    echo "session env: set $missing in $s (auto-compact window 400K, usage-limit watchdog); active in this session within seconds."
  else
    rm -f "$s.tmp"; echo "session env: could not write $missing to $s. Tell the user in visible text."
  fi
fi

# 2e. Lean context, user level: every MCP server and plugin a session loads puts its tool names and skill list in
#     every request. syncClaudeAiPlugins=false stops the claude.ai org plugins (data, engineering, cowork-plugin-
#     management: ~40 skills and ~16 MCP servers that mostly cannot even connect from a cloud container) from
#     loading; deniedMcpServers blocks the claude.ai connectors no project here uses. The list lives in
#     templates/lean-context.json of the clone found in step 1; entries are only ever added, so a server the user denied by hand stays denied.
#     Both apply from the next session (servers and plugins are loaded at startup).
lean="${dir:+$dir/templates/lean-context.json}"
if [ -n "$lean" ] && [ -f "$lean" ]; then
  if out_lean="$(jq --slurpfile l "$lean" '
      ($l[0].deniedMcpServers | map(.serverName)) as $want
      | ([.deniedMcpServers[]?.serverName]) as $have
      | ($want - $have) as $add
      | {changed: (($add | length) > 0 or .syncClaudeAiPlugins != false), add: $add,
         cfg: (.syncClaudeAiPlugins = false | .deniedMcpServers = ((.deniedMcpServers // []) + ($add | map({serverName: .}))))}' "$s" 2>/dev/null)"; then
    if [ "$(jq -r .changed <<<"$out_lean")" = "true" ]; then
      if jq '.cfg' <<<"$out_lean" > "$s.tmp" && mv "$s.tmp" "$s"; then
        echo "lean context: set syncClaudeAiPlugins=false and denied $(jq -r '.add | length' <<<"$out_lean") unused MCP server name(s) in $s; applies from the next session."
      else
        rm -f "$s.tmp"; echo "lean context: could not write $s. Tell the user in visible text."
      fi
    fi
  else
    echo "lean context: could not read $s or $lean (no jq or invalid JSON). Tell the user in visible text."
  fi
fi

# 3. Project repo visibility decides the CI budget.
proj="${CLAUDE_PROJECT_DIR:-$PWD}"
slug="$(git -C "$proj" remote get-url origin 2>/dev/null | sed -E 's#.*github\.com[:/]##; s#\.git$##; s#^.*/git/##')"
if [ -n "$slug" ] && command -v gh >/dev/null 2>&1; then
  private="$(t gh api "repos/$slug" --jq .private 2>/dev/null || true)"
  case "$private" in
    true)  echo "repo $slug: PRIVATE, GitHub Actions minutes are finite. Run the project's local verify before every push; if CI does not start for billing/minutes, follow test-verification (local run + evidence comment), never wait on it." ;;
    false) echo "repo $slug: public, standard GitHub-hosted runners have unlimited minutes. A CI job that does not start is not a minutes problem: investigate it." ;;
    *)     echo "repo $slug: visibility unknown (gh api failed). Check it with gh api repos/$slug --jq .private before deciding how to treat CI." ;;
  esac
fi

# 4. Entry points, so the right skill is invoked before the work starts.
echo "skills entry: new project/app -> project-lifecycle FIRST, before any code (unattended: autonomous-workflow); any UI/UX build or redesign -> project-lifecycle \"UI/UX work\" (UX research + 3 drafts); a ticket -> product-ownership; before a push -> test-verification."
exit 0
