# 采用官方的 Playwright 镜像，自带全部的中日韩字体、系统底层依赖和完整的浏览器内核
FROM mcr.microsoft.com/playwright:v1.44.1-jammy

WORKDIR /app

# 将项目的 package.json 拷贝进去
COPY package*.json ./

# 真实的部署环境中，你只需要 npm install
# (注: 如果你在此刻的源码 example 目录下直接 docker build，可能会因为本地 file:../../ 链接失败。你需要将其改回 "@iss-ai/browser-pool": "^0.0.3" 后再 build)
RUN npm install

# 拷贝源码
COPY . .

# 编译 TypeScript
RUN npm run build

# 核心：强制在 Docker 内拉取防指纹浏览器 camoufox 的独立二进制内核
RUN npx camoufox-js fetch

# 暴露可能开启的 WebSocket CDP 端口
EXPOSE 3000

# 启动 Node 服务
CMD ["npm", "start"]
