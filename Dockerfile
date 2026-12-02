# 財PFM 理财记账 · NAS 版（绿联 / 群晖等支持 Docker 的 NAS 通用）
FROM node:20-alpine

LABEL org.opencontainers.image.title="caipfm" \
      org.opencontainers.image.description="財PFM 理财记账 · 同源网页 + JSON 接口" \
      org.opencontainers.image.version="2026-11-20.108"

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=Asia/Shanghai

WORKDIR /srv

# 只拷运行需要的东西：服务端脚本 + 静态应用
COPY server.js ./server.js
COPY app ./app

# 数据目录由 compose 挂载到宿主机；镜像里先建好并交给 node 用户，避免首次启动写不进去
RUN mkdir -p /data/backups && chown -R node:node /data /srv

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
