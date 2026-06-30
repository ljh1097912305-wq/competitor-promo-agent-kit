# 竞品官网促销 Agent 工具包

这是一个开源、自托管、跨 Agent 的竞品官网促销监测工具包，包含：

- 开放 Agent Skill；
- 本地 stdio 与远程 Streamable HTTP 两种 MCP；
- 无 MCP 环境可用的 CLI；
- Playwright 官网截图取证；
- 将截图嵌入对应品牌行的 Excel 对比表。

这是“前期成本最低”的版本：不建设账号、计费、云存储和托管 SaaS。使用者自行在本机、服务器或云容器部署。

## 不同 Agent 怎么使用

| Agent 能力 | 使用方式 |
|---|---|
| 支持 Agent Skills 和 MCP | 安装 Skill，并连接 MCP |
| 只支持 MCP | 直接调用三个 MCP 工具 |
| 只有终端/代码执行能力 | 调用 `promo-audit` CLI |
| 不支持 Skill 和 MCP | 使用通用提示词，让 Agent 调用 CLI |

不存在所有 Agent 通用的“一键安装格式”。本项目用三层兼容解决：Skill 负责工作方法，MCP 负责标准工具，CLI 负责兜底。

当前适配目标包括 Codex、Claude 自定义 Skill、Claude Code、OpenClaw，以及通用 Agent Skills/MCP 客户端。

## 核心流程

1. `capture_promotion_pages` 截取品牌官网，返回截图、页面可见文字、最终 URL、时间戳和促销链接候选。
2. Agent 根据证据提取明确写出的促销信息，不猜测、不强行关联 Prime Day。
3. `build_promotion_report` 生成 Excel，把每个品牌的 1–3 张截图放进对应品牌行。
4. 云端 Agent 可用 `read_promotion_artifact` 直接通过 MCP 获取文件。

默认一张截图能证明就只保留一张，每品牌最多三张。

## 一键安装

Codex、Claude Code 和 OpenClaw／小龙虾用户，只需复制对应的一条命令到
macOS 或 Linux 终端，也可以直接让具备终端能力的 Agent 执行：

```bash
# Codex
curl -fsSL https://raw.githubusercontent.com/ljh1097912305-wq/competitor-promo-agent-kit/main/install.sh | bash -s -- codex

# Claude Code
curl -fsSL https://raw.githubusercontent.com/ljh1097912305-wq/competitor-promo-agent-kit/main/install.sh | bash -s -- claude-code

# OpenClaw／小龙虾
curl -fsSL https://raw.githubusercontent.com/ljh1097912305-wq/competitor-promo-agent-kit/main/install.sh | bash -s -- openclaw
```

只执行与自己 Agent 对应的一条。安装器会自动：

1. 在缺少合适环境时安装项目私有的 Node.js 22；
2. 下载并校验 `v0.3.0` 运行包；
3. 安装生产依赖和 Playwright Chromium；
4. 把 Skill 安装到对应 Agent 的个人 Skills 目录；
5. 注册并探测本地 stdio MCP。

命令完成后，重启 Agent 或新建会话即可使用。重复执行同一条命令会原地更新。

该方式适用于拥有终端执行能力的本地或云端 Agent。Claude 网页版、Cowork
等没有终端能力的平台无法执行安装脚本，仍需上传 Skill 并连接可访问的远程 MCP。

## 手动本地运行

需要 Node.js 22+ 和 pnpm：

```bash
corepack enable
pnpm install
pnpm exec playwright install chromium
```

抓取示例中的六个电助力自行车品牌：

```bash
node ./src/cli.mjs capture \
  --input ./examples/inputs/capture-six-ebike-brands.json \
  --output ./data/current-audit
```

Agent 读取 `capture-manifest.json`，基于证据整理 `report.json`，再生成报表：

```bash
node ./src/cli.mjs report \
  --input ./report.json \
  --output ./data/竞品官网最新促销动作对比.xlsx
```

## 本地 Agent 接入 MCP

参考 [stdio 配置示例](examples/mcp-configs/stdio.json)，把绝对路径改成实际路径。底层启动命令是：

```bash
node /绝对路径/src/cli.mjs mcp --data-dir /绝对路径/promo-data
```

## 云端 Agent 接入 MCP

在可联网的服务器上启动 OAuth 保护的 MCP：

```bash
OAUTH_ENABLED=1 \
OAUTH_ADMIN_PASSWORD='替换成至少16位的长密码' \
HOST=0.0.0.0 \
PORT=3000 \
PUBLIC_BASE_URL='https://promo-mcp.example.com' \
node ./src/cli.mjs serve
```

云端 Agent 连接：

```text
MCP URL: https://promo-mcp.example.com/mcp
```

客户端会自动发现 OAuth、注册并打开授权页；输入部署密码后即可连接。Token 保存在 `DATA_DIR/.oauth/`。公网部署必须加 HTTPS，并保持 `ALLOW_PRIVATE_NETWORK=0`。

## Docker

默认 Compose 只开放给本机：

```bash
docker compose up --build -d
curl http://127.0.0.1:3000/health
```

截图、清单和 Excel 都保存在 `./data`。

公网 HTTPS 部署时，先把域名 DNS 指向服务器，然后运行：

```bash
DOMAIN=promo-mcp.example.com \
OAUTH_ADMIN_PASSWORD='替换成至少16位的长随机密码' \
docker compose -f compose.remote.yaml up --build -d
```

该配置使用 Caddy 自动申请 TLS 证书，MCP 容器只在反向代理后提供服务。

## Claude 安装

Claude 网页版、Cowork、Claude Desktop：

1. 在 **Customize → Skills** 上传发布包中的 `capture-competitor-promotions-claude-skill-v0.3.0.zip`。
2. 添加自定义 Connector：`https://promo-mcp.example.com/mcp`。
3. 在 OAuth 授权页输入部署密码。

Claude Code：

```bash
curl -fsSL https://raw.githubusercontent.com/ljh1097912305-wq/competitor-promo-agent-kit/main/install.sh | bash -s -- claude-code
```

该命令会同时安装个人 Skill 和本地 MCP。项目级 Skill 或远程 OAuth MCP
使用上面的手动配置方式。

## Codex 安装

```bash
curl -fsSL https://raw.githubusercontent.com/ljh1097912305-wq/competitor-promo-agent-kit/main/install.sh | bash -s -- codex
```

该命令会把 Skill 安装到 `~/.codex/skills/`，并自动向 Codex 注册本地 MCP。
只安装 Skill 时可使用发布包
`capture-competitor-promotions-codex-skill-v0.3.0.zip`。

## OpenClaw／小龙虾安装

```bash
curl -fsSL https://raw.githubusercontent.com/ljh1097912305-wq/competitor-promo-agent-kit/main/install.sh | bash -s -- openclaw
```

该命令会安装托管 Skill、注册本地 MCP，并在结束前完成连接探测。远程
OAuth 接入使用[配置示例](examples/mcp-configs/openclaw-oauth.json)。

## 其他 Agent

```bash
node ./src/cli.mjs install-skill --path /自定义/skills目录
```

不支持 Skill 的平台只连接 MCP；Skill 和 MCP 都不支持时使用[通用提示词](prompts/competitor-promotion-audit.md)和 CLI。

## 验证

```bash
pnpm run check
pnpm test
```

测试覆盖浏览器截图、截图内嵌 Excel、Skill 安装、本地 stdio MCP、远程 HTTP MCP，以及 OAuth 发现、动态注册、PKCE、Token 和刷新流程。

## 许可

MIT
