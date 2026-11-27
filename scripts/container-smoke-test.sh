#!/usr/bin/env bash
set -euo pipefail

image_name="hotgithub-smoke:local"
container_name="hotgithub-smoke-$$"
smoke_root="$(mktemp -d)"

cleanup() {
  status=$?
  docker rm -f "$container_name" >/dev/null 2>&1 || true
  # 容器里生成的数据文件属主是容器用户，宿主机直接删会没权限（Linux 上必现，
  # macOS 的 Docker 做了属主映射所以看不出来）。先借容器以 root 身份删干净。
  if ! rm -rf "$smoke_root" 2>/dev/null; then
    docker run --rm -u 0 -v "$smoke_root:/smoke-root" "$image_name" \
      sh -c 'rm -rf /smoke-root/data /smoke-root/backups' >/dev/null 2>&1 || true
    rm -rf "$smoke_root" 2>/dev/null || true
  fi
  docker image rm "$image_name" >/dev/null 2>&1 || true
  # 清理失败不能影响验收结论：上面已经跑完的检查才是判据
  exit "$status"
}
trap cleanup EXIT

docker build --build-arg "NODE_IMAGE=${NODE_IMAGE:-node:24-bookworm-slim}" -t "$image_name" .

docker run -d --name "$container_name" \
  -p 127.0.0.1::3000 \
  -v "$smoke_root/data:/data" \
  -v "$smoke_root/backups:/backups" \
  -e APP_BASE_URL=http://127.0.0.1:3000 \
  -e BACKUP_DIRECTORY=/backups \
  -e GITHUB_ALLOWED_LOGIN=container-smoke \
  -e GITHUB_CLIENT_ID=container-smoke-client \
  -e GITHUB_CLIENT_SECRET=container-smoke-secret \
  -e SESSION_SECRET=container-smoke-session-secret-at-least-32-characters \
  "$image_name" >/dev/null

port="$(docker port "$container_name" 3000/tcp | sed 's/.*://')"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${port}/health" >/dev/null; then
    break
  fi
  sleep 1
done
if ! curl -fsS "http://127.0.0.1:${port}/health" >/dev/null; then
  docker logs "$container_name" >&2
  exit 1
fi

docker exec "$container_name" node -e \
  "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/data/hotgithub.sqlite');db.prepare('INSERT OR REPLACE INTO app_metadata (key,value) VALUES (?,?)').run('container_smoke','persisted');db.close()"
docker restart "$container_name" >/dev/null
for _ in $(seq 1 30); do
  if docker exec "$container_name" node -e \
    "fetch('http://127.0.0.1:3000/health').then(response=>{if(!response.ok)process.exit(1)}).catch(()=>process.exit(1))"; then
    break
  fi
  sleep 1
done
if ! docker exec "$container_name" node -e \
  "fetch('http://127.0.0.1:3000/health').then(response=>{if(!response.ok)process.exit(1)}).catch(()=>process.exit(1))"; then
  docker logs "$container_name" >&2
  exit 1
fi
docker exec "$container_name" node -e \
  "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/data/hotgithub.sqlite',{readOnly:true});const row=db.prepare('SELECT value FROM app_metadata WHERE key=?').get('container_smoke');db.close();if(row?.value!=='persisted')process.exit(1)"

docker rm -f "$container_name" >/dev/null
missing_config_log="$smoke_root/missing-config.log"
if docker run --rm "$image_name" >"$missing_config_log" 2>&1; then
  echo "缺少配置时容器仍成功启动" >&2
  exit 1
fi
grep -q "缺少环境变量 APP_BASE_URL" "$missing_config_log"

echo "生产容器验收通过：健康检查、数据重启持久化、缺配置拒绝启动"
