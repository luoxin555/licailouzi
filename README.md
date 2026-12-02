# 財PFM 理财记账 · NAS Docker 版

同一个 html 两种跑法：没有 `/api` 时退回浏览器 localStorage（单文件版照旧可用）；容器在同一个域名下提供接口后，数据改存容器挂载的数据目录，换浏览器、清缓存都不丢。

## 包里有什么

```
Dockerfile              构建镜像（node:20-alpine，零依赖）
docker-compose.yml      端口、挂载、健康检查都在这里
server.js               静态托管 + /api/health + GET/PUT /api/state
app/index.html          应用本体（与单文件版同版 v2026-11-20.108）
app/manifest.webmanifest, app/sw.js, app/icons/   PWA 安装所需文件
```

## 绿联 NAS 部署（三步）

1. **解压**：把 zip 解到 NAS 的共享文件夹，例如 `/volume1/docker/caipfm`（里面有 `docker-compose.yml`）。
2. **改挂载**：打开 `docker-compose.yml`，把 `volumes` 里的 `./data:/data` 左边换成你想存账本的路径，例如 `/volume1/docker/caipfm/data`；端口 `8080:8080` 左边按需改（被占用就换 `18080:8080`）。
3. **启动**：绿联「Docker → 项目 → 新建 → 选择 docker-compose.yml」，或在该目录执行：

```bash
docker compose up -d --build
```

启动后浏览器打开 `http://NAS 的局域网 IP:8080`。首次进入若容器里还没有数据，页面会把你当前浏览器里的账本作为初始值写上去。

## 数据在哪、怎么备份

- 账本：`<挂载目录>/state.json`，写入用「临时文件 + rename」，断电不会留半截文件。
- 每日备份：`<挂载目录>/backups/state-YYYY-MM-DD.json`，保留最近 10 份。
- 迁移：整个挂载目录拷走即可；也仍可在应用内「导出 JSON」留一份。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ok, version, dataDir, stateBytes, savedAt}` |
| GET | `/api/state` | `{ok, state}`，没有数据时 `state: null` |
| PUT | `/api/state` | 请求体 `{state: {...}}`，原子写入并留当日备份 |

请求体上限 32 MB；`/api` 之外按静态文件处理，路径穿越已拦截。

## 常见问题

- **打开是空白 / 502**：`docker logs caipfm` 看是否启动成功；确认端口没被占用。
- **设置页显示「数据存在本机浏览器」**：说明当前不是通过容器访问（例如直接双击打开了 html），或者反向代理没把 `/api` 转到容器。
- **想要登录保护**：本版接口不鉴权，建议只在家庭内网使用；需要外网访问时请用 NAS 自带的反向代理加 HTTPS + 访问控制。
