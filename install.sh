#!/usr/bin/env bash
# Installs fr: the command, the review in atf-web, and the feature-review skill and
# agent definitions for the agents you choose. Everything is a link into this checkout; nothing is downloaded. Run it
# again at any time: to add another agent, or after an update. (bash 3.2: macOS has no newer)
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
config="${XDG_CONFIG_HOME:-$HOME/.config}"
pi_dir="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
bin_dir="${BIN_DIR:-$HOME/.local/bin}"
harnesses="pi copilot claude codex opencode"

usage() {
  cat <<USAGE
usage: ./install.sh [agent ...]   agents: $harnesses, or all
       ./install.sh --list        where the skill is installed

Links fr into $bin_dir, the review into atf-web, and the feature-review skill and
agent definitions into each agent named. Agents installed before stay installed. Without a name it asks; without
a terminal to ask in, it only refreshes what is installed.
USAGE
}

# where each agent looks for its user's skills
skills_dir() {
  case "$1" in
    pi) echo "$pi_dir/skills" ;;
    copilot) echo "${COPILOT_HOME:-$HOME/.copilot}/skills" ;;
    claude) echo "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills" ;;
    codex) echo "$HOME/.agents/skills" ;;
    opencode) echo "$config/opencode/skills" ;;
  esac
}
known() { case " $harnesses " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
# where it looks for agent definitions, and how it names their files (codex: none to start as)
agents_dir() {
  case "$1" in
    codex) ;;
    *) echo "$(dirname "$(skills_dir "$1")")/agents" ;;
  esac
}
installed() { [ -L "$(skills_dir "$1")/feature-review" ]; }
state() {
  if installed "$1"; then echo "installed"
  elif command -v "$1" >/dev/null 2>&1; then echo "found on this machine"
  else echo "not found"; fi
}

# a link, never over a file or folder of the user's own
failed=0
link() { # source, target, what
  if [ -e "$2" ] && [ ! -L "$2" ]; then
    echo "kept       $2 (your own, not a link)"
    return 1
  fi
  mkdir -p "$(dirname "$2")"
  ln -sfn "$1" "$2"
  printf '%-10s %s\n' "$3" "$2"
}

names=""
for a in "$@"; do
  case "$a" in
    -h | --help) usage; exit 0 ;;
    --list)
      for h in $harnesses; do printf '%-9s %-22s %s\n' "$h" "$(state "$h")" "$(skills_dir "$h")/feature-review"; done
      exit 0 ;;
    all) names="$names $harnesses" ;;
    *) if known "$a"; then names="$names $a"; else echo "install.sh: unknown agent or option: $a" >&2; usage >&2; exit 2; fi ;;
  esac
done

have=""
found=""
for h in $harnesses; do
  if installed "$h"; then have="$have $h"; elif command -v "$h" >/dev/null 2>&1; then found="$found $h"; fi
done

if [ $# -eq 0 ] && [ -t 0 ]; then
  echo "Install the feature-review skill for which agents?"
  i=0
  for h in $harnesses; do i=$((i + 1)); printf '  %d  %-9s %s\n' "$i" "$h" "$(state "$h")"; done
  # enter: the first time, the agents on this machine; later, no new one
  default=""
  [ -n "$have" ] || default="${found# }"
  while :; do
    printf 'Numbers or names, separated by spaces (enter: %s): ' "${default:-no new one}"
    read -r answer || answer=""
    [ -n "$answer" ] || answer="$default"
    names=""
    bad=""
    for a in $(echo "$answer" | tr ',' ' ' | tr -cd 'a-z0-9 '); do
      case "$a" in
        all) names="$names $harnesses" ;;
        [1-5]) names="$names $(echo "$harnesses" | cut -d' ' -f"$a")" ;;
        *) if known "$a"; then names="$names $a"; else bad="$bad $a"; fi ;;
      esac
    done
    [ -n "$bad" ] || break
    echo "not one of them:$bad"
  done
fi

link "$here/bin/fr.mjs" "$bin_dir/fr" "command" || failed=1
link "$here/web" "$config/atf/workspaces/feature-review" "atf-web" || failed=1
chosen=" $have $names "
any=""
for h in $harnesses; do
  case "$chosen" in *" $h "*) ;; *) continue ;; esac
  any=1
  link "$here/agent/skill/feature-review" "$(skills_dir "$h")/feature-review" "$h" || failed=1
  # the agent definitions (Pi's format, or the one the others share); one replaced by the
  # user's own file is kept
  to="$(agents_dir "$h")"
  [ -n "$to" ] || continue
  from="$here/agent/agents-portable"
  [ "$h" != pi ] || from="$here/agent/agents"
  ext=.md
  [ "$h" != copilot ] || ext=.agent.md
  for f in "$from"/*.md; do link "$f" "$to/$(basename "$f" .md)$ext" "" || true; done
done

echo
[ -n "$any" ] || echo "note: the skill is installed for no agent; add one with ./install.sh <agent> ($harnesses)"
echo "Restart atf-web if it is running; start a new session in your agents."
case ":$PATH:" in *":$bin_dir:"*) ;; *) echo "note: $bin_dir is not on PATH" ;; esac
command -v atf-web >/dev/null 2>&1 || echo "note: atf-web not found; for the review in the browser, install ATF (README, Install)"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 25 ? 0 : 1)' 2>/dev/null || echo "note: fr needs Node 25 or newer, and so does atf-web to show the review (node --version)"
exit $failed
