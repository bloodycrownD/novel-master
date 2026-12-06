# Knowledge base

Add Markdown (`.md`) files here. Nested directories are allowed.

## 近期迭代（已交付或进行中）

| 迭代 | 路径 | 说明 |
|------|------|------|
| **core-domain-three-layer-rework** | [Iterations/core-domain-three-layer-rework/](Iterations/core-domain-three-layer-rework/) | core domain 四层结构重构：`domain/{model,component,repo,manager}/<功能>` + 方向守卫（R1–R6）、infra 去业务、service 单功能业务进 manager |
| **chat-rich-render** | [Iterations/chat-rich-render/](Iterations/chat-rich-render/) | 助手富文本开关 + 共享 RenderHTML；.md 预览恒开（PRD/SPEC） |
| **mobile-fix-v2** | [Iterations/mobile-fix-v2/](Iterations/mobile-fix-v2/) | 消息管理、思考卡片、流式开关、Agent 脏状态修复、图标脚本（`feature/mobile-fix-v2`） |
| **mobile-fix** | [Iterations/mobile-fix/](Iterations/mobile-fix/) | 会话默认名/重命名/新建不自动进对话（`apps/mobile` + Core `rename`） |
| **mobile-llm-streaming** | [Iterations/mobile-llm-streaming/](Iterations/mobile-llm-streaming/) | RN 聊天 SSE 流式（Core `postSse`，OpenAI 兼容；App 无传输代码） |
| **mobile-app** | [Iterations/mobile-app/](Iterations/mobile-app/) | Android 产品 App（C0–M6）；`apps/mobile` |
| mobile-app-scaffold | [Iterations/mobile-app-scaffold/](Iterations/mobile-app-scaffold/) | RN 脚手架 + VFS Dev |
| core-package-structure | [Iterations/core-package-structure/](Iterations/core-package-structure/) | Core 目录分层 |
| token-counting | [Iterations/token-counting/](Iterations/token-counting/) | tiktoken / heuristic token 计数 |
| sksp | [Iterations/sksp/](Iterations/sksp/) | SKSP Android + CLI provider |

Monorepo 布局见 [monorepo.md](monorepo.md)。会话开始：`apm read`（读 `.apm/memory/persist.md` + `dynamic.md`）。
