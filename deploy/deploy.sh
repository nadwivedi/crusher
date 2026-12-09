#!/usr/bin/env bash
# Pulls the latest code and updates the live server. Started by the Deploy button in the admin panel.
#
#   deploy.sh <target> <install>
#     target:  all | frontend | admin | webpage | backend
#              webpage = the crusherbook.com website, its own repo (crusherbook-website) in
#              $DEPLOY_WEBSITE_DIR (default /var/www/crusherbook-website), pulled and built there
#     install: 1 = run "npm ci" before building (after package.json changes), 0 = skip it
#
# The sites are built into dist-next and only swapped in when the build works, so a failed build
# leaves the live site as it was. After a new build nginx is restarted (once its config passes nginx -t).
# The backend is restarted last, because restarting it ends this request.

set -uo pipefail

TARGET="${1:-all}"
INSTALL="${2:-0}"
REPO_DIR="${DEPLOY_REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
PM2_NAME="${DEPLOY_PM2_NAME:-crusher}"
BRANCH="${DEPLOY_BRANCH:-main}"
WEBSITE_DIR="${DEPLOY_WEBSITE_DIR:-/var/www/crusherbook-website}"
WEBSITE_BRANCH="${DEPLOY_WEBSITE_BRANCH:-main}"
STATE_DIR="$REPO_DIR/.deploy"
STATE_FILE="$STATE_DIR/state.json"
# The commit the running backend was started from: a site-only deploy still restarts the backend
# when backend code changed since then, so the server never keeps running old code that was pulled.
BACKEND_COMMIT_FILE="$STATE_DIR/backend-commit"
HISTORY_FILE="$STATE_DIR/history.jsonl"
DEPLOY_ID="${DEPLOY_ID:-$(date +%s)}"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

mkdir -p "$STATE_DIR"

# Only one deploy at a time
exec 9>"$STATE_DIR/deploy.lock"
if ! flock -n 9; then
  echo "Another deploy is already running."
  exit 1
fi

write_state() {
  local status="$1" finished="${2:-}"
  local commit
  commit="$(git -C "$REPO_DIR" log -1 --format='%h %s' 2>/dev/null | sed 's/\\/\\\\/g; s/"/\\"/g')"
  printf '{"id":"%s","target":"%s","install":%s,"status":"%s","startedAt":"%s","finishedAt":%s,"commit":"%s"}\n' \
    "$DEPLOY_ID" "$TARGET" "$([ "$INSTALL" = "1" ] && echo true || echo false)" "$status" "$STARTED_AT" \
    "$([ -n "$finished" ] && echo "\"$finished\"" || echo null)" "$commit" > "$STATE_FILE.tmp"
  mv "$STATE_FILE.tmp" "$STATE_FILE"
}

finish() {
  local status="$1"
  write_state "$status" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  cat "$STATE_FILE" >> "$HISTORY_FILE"
  # Keep the last 50 deploys
  tail -n 50 "$HISTORY_FILE" > "$HISTORY_FILE.tmp" && mv "$HISTORY_FILE.tmp" "$HISTORY_FILE"
  echo
  if [ "$status" = "success" ]; then echo "✅ Deploy finished"; else echo "❌ Deploy failed"; fi
  exit $([ "$status" = "success" ] && echo 0 || echo 1)
}

step() { echo; echo "▶ $*"; }

write_state running

case "$TARGET" in
  all|frontend|admin|webpage|backend) ;;
  *) echo "Unknown target: $TARGET"; finish failed ;;
esac

echo "Deploy #$DEPLOY_ID · target: $TARGET · npm install: $([ "$INSTALL" = "1" ] && echo yes || echo no)"
echo "Folder: $REPO_DIR"

cd "$REPO_DIR" || finish failed

step "git pull origin $BRANCH"
BEFORE="$(git rev-parse --short HEAD)"
if ! git pull --ff-only origin "$BRANCH"; then
  echo "git pull failed. If files were edited on the server, run 'git status' there and undo those edits."
  finish failed
fi
AFTER="$(git rev-parse --short HEAD)"
if [ "$BEFORE" = "$AFTER" ]; then echo "Already up to date ($AFTER)"; else echo "Updated $BEFORE → $AFTER"; fi
git log -1 --format='Latest commit: %h %s (%an, %ar)'
write_state running

# Folder of a site: the website is its own repo, the rest are folders of this repo
site_dir() {
  if [ "$1" = "webpage" ]; then echo "$WEBSITE_DIR"; else echo "$REPO_DIR/$1"; fi
}

install_deps() {
  local dir="$1"
  if [ "$INSTALL" = "1" ]; then
    step "npm ci in $dir"
    (cd "$dir" && npm ci --no-audit --no-fund) || return 1
  fi
}

# The website repo is pulled on its own; a new package-lock.json there runs npm ci even without the tick
pull_website() {
  step "git pull origin $WEBSITE_BRANCH in $WEBSITE_DIR"
  if [ ! -d "$WEBSITE_DIR/.git" ]; then
    echo "$WEBSITE_DIR is not a git repo. Clone it there first: git clone https://github.com/softwarebytesindia/crusherbook-website.git $WEBSITE_DIR"
    return 1
  fi
  local before after
  before="$(git -C "$WEBSITE_DIR" rev-parse --short HEAD)"
  if ! git -C "$WEBSITE_DIR" pull --ff-only origin "$WEBSITE_BRANCH"; then
    echo "git pull of the website failed. If files were edited on the server, run 'git status' in $WEBSITE_DIR and undo those edits."
    return 1
  fi
  after="$(git -C "$WEBSITE_DIR" rev-parse --short HEAD)"
  if [ "$before" = "$after" ]; then echo "Website already up to date ($after)"; else echo "Website updated $before → $after"; fi
  git -C "$WEBSITE_DIR" log -1 --format='Website commit: %h %s (%an, %ar)'
  if [ "$before" != "$after" ] && ! git -C "$WEBSITE_DIR" diff --quiet "$before" "$after" -- package.json package-lock.json; then
    echo "Website packages changed — running npm ci for it."
    WEBSITE_INSTALL=1
  fi
  [ -d "$WEBSITE_DIR/node_modules" ] || WEBSITE_INSTALL=1
}

build_site() {
  local dir="$1" install="${2:-$INSTALL}"
  INSTALL="$install" install_deps "$dir" || return 1
  step "npm run build in $dir"
  cd "$dir" || return 1
  rm -rf dist-next
  npm run build -- --outDir dist-next --emptyOutDir || { rm -rf dist-next; cd "$REPO_DIR"; return 1; }
  rm -rf dist-old
  [ -d dist ] && mv dist dist-old
  mv dist-next dist
  rm -rf dist-old
  echo "$dir is live"
  cd "$REPO_DIR"
}

FAILED=0
BUILT=0
WEBSITE_INSTALL="$INSTALL"
for site in frontend admin webpage; do
  if [ "$TARGET" = "all" ] || [ "$TARGET" = "$site" ]; then
    install="$INSTALL"
    if [ "$site" = "webpage" ]; then
      if ! pull_website; then echo "The live website was not changed."; FAILED=1; continue; fi
      install="$WEBSITE_INSTALL"
    fi
    if build_site "$(site_dir "$site")" "$install"; then BUILT=1; else echo "Build of $site failed — the live $site was not changed."; FAILED=1; fi
  fi
done

# The website is built into $WEBSITE_DIR/dist: warn if nginx does not serve that folder
if [ "$TARGET" = "all" ] || [ "$TARGET" = "webpage" ]; then
  if [ -d /etc/nginx ] && ! grep -rqs "$WEBSITE_DIR/dist" /etc/nginx/; then
    echo
    echo "⚠ No nginx config serves $WEBSITE_DIR/dist. Set the crusherbook.com server block to: root $WEBSITE_DIR/dist;"
  fi
fi

# Restart nginx after a new build. The config is checked first: restarting with a broken config would take every site down.
if [ "$BUILT" = "1" ]; then
  SUDO=""
  [ "$(id -u)" != "0" ] && SUDO="sudo -n"
  step "systemctl restart nginx"
  if ! $SUDO nginx -t; then
    echo "nginx config has an error — nginx was not restarted. The sites keep running on the old config."
    FAILED=1
  elif $SUDO systemctl restart nginx; then
    echo "nginx restarted"
  else
    echo "nginx restart failed"
    FAILED=1
  fi
fi

RESTART_BACKEND=0
BACKEND_INSTALL="$INSTALL"
if [ "$TARGET" = "all" ] || [ "$TARGET" = "backend" ]; then
  RESTART_BACKEND=1
else
  RUNNING_BACKEND="$(cat "$BACKEND_COMMIT_FILE" 2>/dev/null || true)"
  if [ -z "$RUNNING_BACKEND" ] || ! git cat-file -e "$RUNNING_BACKEND^{commit}" 2>/dev/null; then
    echo; echo "The running backend's version is not known — restarting it so it runs the latest code."
    RESTART_BACKEND=1
  elif ! git diff --quiet "$RUNNING_BACKEND" HEAD -- backend; then
    echo; echo "Backend code changed since the backend was last restarted ($RUNNING_BACKEND) — restarting it too."
    RESTART_BACKEND=1
    git diff --quiet "$RUNNING_BACKEND" HEAD -- backend/package.json backend/package-lock.json || BACKEND_INSTALL=1
  fi
fi

if [ "$RESTART_BACKEND" = "1" ]; then
  # The sites are done: npm ci for the backend follows the button, or a change in its packages
  INSTALL="$BACKEND_INSTALL"
  if install_deps "$REPO_DIR/backend"; then
    step "pm2 restart $PM2_NAME"
    # Write the result first: the restart ends the backend that is watching this deploy
    if [ "$FAILED" = "0" ]; then
      write_state success "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      cat "$STATE_FILE" >> "$HISTORY_FILE"
      echo "✅ Code updated, restarting the backend…"
      git rev-parse HEAD > "$BACKEND_COMMIT_FILE"
      pm2 restart "$PM2_NAME" --update-env || { echo "pm2 restart failed"; rm -f "$BACKEND_COMMIT_FILE"; sed -i '$ d' "$HISTORY_FILE"; finish failed; }
      echo "Backend restarted"
      exit 0
    fi
    if pm2 restart "$PM2_NAME" --update-env; then git rev-parse HEAD > "$BACKEND_COMMIT_FILE"; else echo "pm2 restart failed"; fi
  else
    echo "npm ci in backend failed — the backend was not restarted."
    FAILED=1
  fi
fi

[ "$FAILED" = "0" ] && finish success || finish failed
