# Vento

### 项目简介

**Vento** 是一套可落地的全栈 AI 对话产品：从账号与会话管理，到 SSE 流式回复，前后端职责清晰，适合快速部署，或直接 fork 后按自己的品牌与模型接入改一改上线。

基于 React + NestJS 开发，采用前后端分离模式，实现登录、会话管理、SSE 流式回复、Markdown 渲染、历史记录、Key 不暴露在前端。

> 说明：功能以实用为主，不追求大而全；接口与数据模型会随迭代调整，部署前请阅读下方环境与迁移步骤。

仓库仍为 `sanjings/llm-chat-platform`，线上地址：`https://vento.sanjings.com`（旧域名 `chat.sanjings.com` 301 跳转）。

### 核心技术栈

- 前端（用户端 portal）：React 19、TypeScript、Vite、Ant Design、Zustand
- 后端：NestJS、Prisma（MySQL）、Redis（ioredis，会话与 JWT 校验等）、Swagger、JWT 登录
- 对话：SSE 流式转发；支持通义 DashScope 与 DeepSeek（OpenAI 兼容接口）。两家都配了密钥时，新会话可按模型切换线路，见 `apps/backend/.env.example`

### 核心功能

- 用户注册 / 登录
- 会话列表、重命名、删除；历史消息加载
- 流式回复、停止生成
- 支持多模型切换选择
- 前端直接拉取接口文档和类型声明
- 前后端分离，开发环境通过 Vite 代理访问 API

### 已上线能力

- 多模型选择与额度提示、会话搜索、消息改写与重新生成、编辑已发送消息、用户自带模型服务商 API Key。
- 设置中心双栏重构、侧栏会话置顶与批量清理、会话导出 Markdown、代码块体验优化、流式回复与上游错误日志脱敏。

### v0.4.0 核心功能

- 上下文占用与一键压缩摘要：顶栏实时显示上下文占用胶囊，展开后可查看有效上下文消息数、字符估算上限、会话累计 Token 与摘要状态；支持一键将早期对话压缩为上下文摘要，并可查看、编辑（最多 4,000 字）、保存或清除摘要。摘要生效后展示分界条，可展开或收起已压缩的原始历史；压缩失败时保留原摘要与全部历史消息，并提供重试或切换可用模型。
- 回复 Token 用量：助手回复次级栏在模型短标识旁展示本轮用量（例如 `1.2k tok`），悬停或键盘聚焦可查看输入 / 输出拆分；没有用量记录时不展示，避免伪造数值。
- 只读对话分享：分享弹窗支持生成只读快照链接、一键复制、打开公开预览页、刷新快照与就近二次确认撤销；撤销后旧链接立即失效，再次生成会创建全新链接。公开分享页支持主题切换与复制 Markdown，默认禁止搜索引擎收录，链接失效或访问过于频繁时给出独立的友好提示。
- 免登录本地演示：登录页底部提供「免登录体验演示」入口，进入内置 3 组精选示例会话（多模型接力与思考链、KaTeX 公式与 Mermaid 图表、本地代码文件与系统预设），支持本地模拟流式输出、停止生成与 `Esc` 中断，全程不调用后端接口、不消耗模型额度。

### v0.3.0 核心功能

- 数学公式与 Mermaid 图表：支持 KaTeX 数学公式渲染，Mermaid 图表在流式生成结束后自动从源码切换到图表视图，按需加载图表引擎，语法错误或加载失败时回退源码并给出提示。
- 个人系统提示词预设：支持在输入栏弹窗与设置中心管理个人预设，可新建、编辑、删除并一键应用，最多保存 20 条，输入栏标签显示当前命中的预设名称。
- 会话内切换模型与深度思考：支持在已有会话中切换后续消息使用的模型；深度思考开关按模型能力展示固定开启、可切换或不可用状态，并提供鼠标悬停与键盘聚焦提示。
- 失败重试与状态保留：回复失败后可一键重试或切换模型重试，保留本轮上下文与模型标识，不会重复写入用户消息；草稿首问失败重试可沿用所选模型与思考设置。

### 项目结构（pnpm workspace + Turborepo）

```text
llm-chat-platform/
├── apps/
│   ├── frontend/
│   │   └── portal/     # 用户端 React（包名 @llm-chat-platform/portal）
│   └── backend/        # NestJS + Prisma（@llm-chat-platform/backend）
├── package.json        # 根脚本与共享工程化依赖
└── README.md
```

### 本地运行

环境要求：Node.js 20+、pnpm、本机 MySQL 8（或兼容的 MariaDB）、**Redis**（认证与会话状态，默认 `127.0.0.1:6379`）。

在**仓库根目录**安装依赖：

```bash
pnpm install
```

#### 1. 数据库

创建空库后，在 `apps/backend` 配置连接串（可复制 `apps/backend/.env.example` 为 `apps/backend/.env`），执行迁移：

```bash
pnpm --filter @llm-chat-platform/backend run migrate:dev
# 首次本地建表；生产环境用 migrate:deploy
```

#### 2. 后端

在 `apps/backend/.env` 中至少配置：`DATABASE_URL`、`REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD`（与本地 Redis 一致）、`JWT_SECRET`，以及要用的模型密钥。通义用 `DASHSCOPE_API_KEY`，DeepSeek 用 `DEEPSEEK_API_KEY`。只配一家时，另一家模型会在界面写明不可选原因。`LLM_PROVIDER` 与 `LLM_API_KEY` 仍可作为默认线路的兼容配置，见示例文件注释。

```bash
pnpm backend:dev
# 默认 http://localhost:3000
```

#### 3. 前端（portal）

```bash
pnpm --filter @llm-chat-platform/portal run ytt
pnpm portal:dev
# 默认 http://localhost:5173 ，API 代理到后端 3000
```

浏览器打开前端地址，注册账号后即可使用。

### 构建与部署

- 前端：`pnpm portal:build`，静态资源部署到任意静态托管；生产环境需将接口域名指向后端（或配置同源反向代理）。
- 后端：`pnpm backend:build && pnpm --filter @llm-chat-platform/backend run start:prod`，服务器上配置与本地相同的 `.env`，并确保数据库已执行迁移、**Redis 可达**。

部署时务必更换强随机 `JWT_SECRET`，并妥善保管大模型 API Key。
