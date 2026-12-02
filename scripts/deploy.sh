#!/usr/bin/env bash
# 从你的电脑把已经推送、检查全绿的 main 部署到自己的 Docker 服务器（SSH + docker compose）。
#
# 用法：
#   scripts/deploy.sh --check      只检查：本机状态和服务器现状，不改服务器上的任何东西
#   scripts/deploy.sh              正式部署
#   scripts/deploy.sh --rollback   换回上一版（部署后发现不对劲时用）
#
# 服务器地址等参数放在 .local/deploy.env（.gitignore 已忽略，不进仓库），
# 写法见 scripts/deploy.env.example。
#
# 服务器上的目录约定（PROJECT_DIR 就是 DEPLOY_PROJECT_DIR）：
#   PROJECT_DIR/shared/.env          共用的环境变量，每个版本都用它，部署不会改它
#   PROJECT_DIR/releases/<提交号>/   每个版本一个目录，部署时新建
#   PROJECT_DIR/current              指向正在运行的版本
#   PROJECT_DIR/previous             指向上一个版本，回退用
#
# 正式部署依次做：
#   1. 本机确认：在 main 分支、没有没提交的改动、已经推送、GitHub 上这个提交的检查全绿
#   2. 服务器确认：能连上、共用的 .env 在、.env 里写了 TZ（时区）
#   3. 给数据库拍一张上线前快照，放进备份目录（pre-deploy-<提交号>.sqlite）；拍不成就不部署
#   4. 把这个提交的文件（只含 git 管着的文件，不带 .env）传到 releases/<提交号>/
#   5. 在服务器构建镜像（基础镜像本机没有就先限时重试拉取，构建限时 15 分钟；这两步卡住或失败时
#      线上服务还没动，直接中止），再启动、等健康检查通过；不通过自动换回上一版
#   6. 通过后 current 指向新版、previous 指向旧版，再检查对外网址；对外检查不通过也自动换回上一版

set -euo pipefail
cd "$(dirname "$0")/.."

fail() {
  echo "部署中止：$*" >&2
  exit 1
}

mode=deploy
case "${1:-}" in
  "") ;;
  --check) mode=check ;;
  --rollback) mode=rollback ;;
  *) fail "不认识的参数 $1（可用：--check、--rollback，或不带参数）" ;;
esac

# ---------- 读参数 ----------
config_file="${DEPLOY_CONFIG:-.local/deploy.env}"
[ -f "$config_file" ] || fail "找不到 $config_file；照 scripts/deploy.env.example 写一份"
set -a
# shellcheck disable=SC1090
. "$config_file"
set +a

: "${DEPLOY_HOST:?$config_file 里要写 DEPLOY_HOST}"
: "${DEPLOY_PROJECT_DIR:?$config_file 里要写 DEPLOY_PROJECT_DIR}"
: "${PUBLIC_HEALTH_URL:?$config_file 里要写 PUBLIC_HEALTH_URL}"
DEPLOY_USER="${DEPLOY_USER:-root}"
DEPLOY_SSH_PORT="${DEPLOY_SSH_PORT:-22}"
DEPLOY_COMPOSE_PROJECT="${DEPLOY_COMPOSE_PROJECT:-hotgithub}"

# 这几个值会拼进服务器上执行的命令，只放行安全的写法
[[ "$DEPLOY_PROJECT_DIR" =~ ^/[A-Za-z0-9._/-]+$ ]] || fail "DEPLOY_PROJECT_DIR 要写成不含空格的绝对路径"
[[ "$DEPLOY_COMPOSE_PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail "DEPLOY_COMPOSE_PROJECT 只能是小写字母、数字、下划线、连字符"
[[ "$DEPLOY_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || fail "DEPLOY_USER 写法不对"
[[ "$DEPLOY_SSH_PORT" =~ ^[0-9]+$ ]] || fail "DEPLOY_SSH_PORT 要写成数字"

ssh_options=(-o BatchMode=yes -o ConnectTimeout=10 -p "$DEPLOY_SSH_PORT")
if [ -n "${DEPLOY_SSH_KEY:-}" ]; then
  ssh_options+=(-i "$DEPLOY_SSH_KEY" -o IdentitiesOnly=yes)
fi

remote() {
  ssh "${ssh_options[@]}" "$DEPLOY_USER@$DEPLOY_HOST" "$@"
}

# 在服务器上跑一段脚本：公用函数 + 标准输入里的内容；变量通过环境传入
remote_lib=$(
  cat <<'LIB'
set -euo pipefail
env_file="$PROJECT_DIR/shared/.env"

# 用法：compose_in <版本目录> <提交号> <docker compose 的参数…>
# 设了环境变量 COMPOSE_TIMEOUT（秒）就限时，超时当作失败
compose_in() {
  local dir="$1" sha="$2"
  shift 2
  APP_IMAGE="hotgithub:$sha" ${COMPOSE_TIMEOUT:+timeout "$COMPOSE_TIMEOUT"} \
    docker compose --project-name "$COMPOSE_PROJECT" \
    --env-file "$env_file" -f "$dir/compose.yaml" "$@"
}

# 最多等 60 秒，容器健康返回 0，不健康或超时返回 1
wait_healthy() {
  local container_id="$1" status=""
  for _ in $(seq 1 30); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container_id")"
    if [ "$status" = healthy ]; then return 0; fi
    if [ "$status" = unhealthy ]; then return 1; fi
    sleep 2
  done
  return 1
}
LIB
)

run_remote() {
  {
    printf '%s\n' "$remote_lib"
    cat
  } | remote "PROJECT_DIR='$DEPLOY_PROJECT_DIR' COMPOSE_PROJECT='$DEPLOY_COMPOSE_PROJECT' RELEASE_SHA='${sha:-}' bash -s"
}

sha=""

# ---------- 换回上一版 ----------
if [ "$mode" = rollback ]; then
  echo "== 换回上一版 =="
  run_remote <<'REMOTE'
current="$(readlink -e "$PROJECT_DIR/current" 2>/dev/null || true)"
previous="$(readlink -e "$PROJECT_DIR/previous" 2>/dev/null || true)"
if [ -z "$current" ]; then
  echo "现在没有在跑的版本（current 不存在），没法换回" >&2
  exit 1
fi
if [ -z "$previous" ]; then
  echo "没有上一版可以换回" >&2
  exit 1
fi
if [ "$previous" = "$current" ]; then
  echo "上一版就是现在这版（$(basename "$current")），没有别的版本可以换回" >&2
  exit 1
fi
echo "现在这版：$(basename "$current")"
echo "换回到：  $(basename "$previous")"
compose_in "$previous" "$(basename "$previous")" up -d hotgithub
container_id="$(compose_in "$previous" "$(basename "$previous")" ps -q hotgithub)"
if ! wait_healthy "$container_id"; then
  echo "上一版没能健康起来，换回现在这版" >&2
  compose_in "$current" "$(basename "$current")" up -d hotgithub
  exit 1
fi
ln -sfn "$current" "$PROJECT_DIR/previous"
ln -sfn "$previous" "$PROJECT_DIR/current"
echo "已换回 $(basename "$previous")；原来那版留作 previous，可以再换回去"
REMOTE
  curl --fail --silent --show-error --max-time 10 --retry 5 --retry-delay 3 --retry-all-errors \
    "$PUBLIC_HEALTH_URL/health"
  echo
  exit 0
fi

# ---------- 本机确认 ----------
echo "== 本机确认 =="
branch="$(git rev-parse --abbrev-ref HEAD)"
[ "$branch" = main ] || fail "要在 main 分支上部署，现在在 $branch"

if [ -n "$(git status --porcelain)" ]; then
  if [ "$mode" = check ]; then
    echo "提示：有没提交的改动（只检查时不拦；正式部署会拦）"
  else
    fail "有没提交的改动，先提交并推送"
  fi
fi

git fetch --quiet origin main
sha="$(git rev-parse HEAD)"
[ "$sha" = "$(git rev-parse origin/main)" ] || fail "本地 main 和 GitHub 上的 main 不一致，先推送或拉取"

command -v gh >/dev/null || fail "需要 gh（GitHub 官方命令行）来确认这个提交的检查全绿"
ci_state="$(gh run list --commit "$sha" --json status,conclusion \
  --jq '[.[] | if .status == "completed" then .conclusion else .status end] | unique | join(",")')"
[ -n "$ci_state" ] || fail "GitHub 上还没有 ${sha:0:7} 的检查记录，等一会儿再试"
[ "$ci_state" = success ] || fail "${sha:0:7} 的检查结果是「$ci_state」，要全绿才部署"
echo "要部署的提交：${sha:0:7}（已推送，GitHub 检查全绿）"

# ---------- 服务器确认（只读） ----------
echo "== 服务器确认 =="
probe="$(remote "PROJECT_DIR='$DEPLOY_PROJECT_DIR' bash -s" <<'REMOTE'
env_file="$PROJECT_DIR/shared/.env"
echo "docker=$(docker --version >/dev/null 2>&1 && echo yes || echo no)"
echo "env_exists=$([ -f "$env_file" ] && echo yes || echo no)"
echo "tz_set=$(grep -qE '^TZ=.+' "$env_file" 2>/dev/null && echo yes || echo no)"
echo "current=$(basename "$(readlink -e "$PROJECT_DIR/current" 2>/dev/null)" 2>/dev/null || true)"
echo "previous=$(basename "$(readlink -e "$PROJECT_DIR/previous" 2>/dev/null)" 2>/dev/null || true)"
REMOTE
)" || fail "连不上服务器 $DEPLOY_USER@$DEPLOY_HOST"

probe_value() { printf '%s\n' "$probe" | sed -n "s/^$1=//p"; }
[ "$(probe_value docker)" = yes ] || fail "服务器上没有 docker"
[ "$(probe_value env_exists)" = yes ] || fail "服务器上找不到 $DEPLOY_PROJECT_DIR/shared/.env"
[ "$(probe_value tz_set)" = yes ] || fail "$DEPLOY_PROJECT_DIR/shared/.env 里没有写 TZ（时区）；不写会按 UTC 算，每日备份的日期会差一天，先补上再部署"
echo "服务器正在跑：$(probe_value current | cut -c1-7)；上一版：$(probe_value previous | cut -c1-7)"

if [ "$mode" = check ]; then
  echo "== 只检查，没有改动服务器。可以部署 =="
  exit 0
fi

# ---------- 传文件 ----------
echo "== 上传 ${sha:0:7} =="
release_dir="$DEPLOY_PROJECT_DIR/releases/$sha"
git archive --format=tar "$sha" | remote "mkdir -p '$release_dir' && tar -x -C '$release_dir'"

# ---------- 服务器上：快照、构建、启动、等健康 ----------
echo "== 构建并启动 =="
run_remote <<'REMOTE'
release_dir="$PROJECT_DIR/releases/$RELEASE_SHA"
previous="$(readlink -e "$PROJECT_DIR/current" 2>/dev/null || true)"

rollback() {
  if [ -n "$previous" ]; then
    echo "换回上一版 $(basename "$previous")" >&2
    compose_in "$previous" "$(basename "$previous")" up -d hotgithub
  else
    echo "没有上一版，停掉新版" >&2
    compose_in "$release_dir" "$RELEASE_SHA" stop hotgithub
  fi
}

test -f "$env_file"

# 上线前快照：用 SQLite 自己的 VACUUM INTO，运行中也能拍到一致的内容；拍不成就整个中止
running="$(docker ps -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" --filter "label=com.docker.compose.service=hotgithub" | head -n 1)"
if [ -n "$running" ]; then
  docker exec -e SNAPSHOT="/backups/pre-deploy-$RELEASE_SHA.sqlite" "$running" node -e '
    const fs = require("node:fs");
    const { DatabaseSync } = require("node:sqlite");
    const target = process.env.SNAPSHOT;
    fs.rmSync(target, { force: true });
    const db = new DatabaseSync(process.env.DATABASE_PATH);
    db.prepare("VACUUM INTO ?").run(target);
    db.close();
    console.log("上线前快照 " + target + "，" + fs.statSync(target).size + " 字节");
  '
else
  echo "没有正在运行的旧容器，跳过快照"
fi

# 构建要用的基础镜像：本机没有就先拉，限时重试。镜像站偶尔会让一条连接挂着不动，
# 不设时限整个部署就会卡死；这里失败时线上容器还没动过，直接中止、稍后重试即可
node_image="$(sed -n 's/^NODE_IMAGE=//p' "$env_file" | tail -n 1 | tr -d "\"'")"
node_image="${node_image:-node:24-bookworm-slim}"
if ! docker image inspect "$node_image" >/dev/null 2>&1; then
  pulled=no
  for attempt in 1 2 3; do
    if timeout 300 docker pull "$node_image"; then
      pulled=yes
      break
    fi
    echo "第 $attempt 次拉取基础镜像 $node_image 没成功" >&2
  done
  if [ "$pulled" != yes ]; then
    echo "基础镜像拉不下来；服务器上线上的服务没动，稍后重试即可" >&2
    exit 1
  fi
fi

# 构建最多 15 分钟；超时同样发生在线上容器动之前
if ! COMPOSE_TIMEOUT=900 compose_in "$release_dir" "$RELEASE_SHA" build hotgithub; then
  echo "构建没有成功（或超过 15 分钟被中止）；线上的服务没动，稍后重试即可" >&2
  exit 1
fi
if ! compose_in "$release_dir" "$RELEASE_SHA" up -d hotgithub; then
  rollback
  exit 1
fi
container_id="$(compose_in "$release_dir" "$RELEASE_SHA" ps -q hotgithub)"
if ! wait_healthy "$container_id"; then
  echo "新版没能健康起来" >&2
  rollback
  exit 1
fi

if [ -n "$previous" ] && [ "$previous" != "$release_dir" ]; then
  ln -sfn "$previous" "$PROJECT_DIR/previous"
fi
ln -sfn "$release_dir" "$PROJECT_DIR/current"
echo "新版已健康运行，current 已指向 $RELEASE_SHA"
REMOTE

# ---------- 对外网址验证；不通过换回上一版 ----------
echo "== 检查对外网址 =="
if ! curl --fail --silent --show-error --max-time 10 --retry 5 --retry-delay 3 --retry-all-errors \
  "$PUBLIC_HEALTH_URL/health"; then
  echo
  echo "对外网址检查没通过，换回上一版" >&2
  run_remote <<'REMOTE' || true
previous="$(readlink -e "$PROJECT_DIR/previous" 2>/dev/null || true)"
if [ -n "$previous" ]; then
  compose_in "$previous" "$(basename "$previous")" up -d hotgithub
  ln -sfn "$previous" "$PROJECT_DIR/current"
else
  current="$(readlink -e "$PROJECT_DIR/current")"
  compose_in "$current" "$(basename "$current")" stop hotgithub
fi
REMOTE
  fail "对外网址检查没通过，已换回上一版"
fi
echo
echo "== 部署完成：${sha:0:7} =="
echo "出问题可以用 scripts/deploy.sh --rollback 换回上一版（$(probe_value current | cut -c1-7)）"
