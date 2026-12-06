---
date: 2026-12-06
title: 核心层 domain 三层结构重构（repo → manager → component）
tags: [core, domain, 重构, 分层, spec]
status: spec 探索中
---

# 核心层 domain 三层结构重构（repo → manager → component）

需求来源：用户口述（无 prd.md），基线 refactor/mobile @ 999595fb0。迭代目录定为 `docs/Iterations/core-domain-three-layer-rework/`。

## user

`packages/core/src/domain` 现在下面 repo / logic / port 非常混乱，想统一成三层：`service` 对外（最上），`manager` 是内部对 repo 的逻辑编排，`repo` 是最底层的 IO 封装或外部调用封装，另有 `Component` 是 manager 使用的可复用逻辑组件。变动最大的是 logic——它现在更像一堆零散 Component，复用性很差，导致抽象不好抽象。

三点补充拍板：

- 顶层 `service/` 不处理、不并入 domain：service 现在对外，manager 完全足够 domain 内部互相使用，service 可以是 manager 的薄封装。
- `infra` 的定义是基础组件或中间件。以 sqlite 为例：sqlite 引擎注册归 infra，具体底表查询封装归 repo，不同底表的业务逻辑归 manager。
- core 里用 `component` 指纯逻辑组件不会和前端混淆：前端组件有 tsx，core 里不会有 tsx。
- 管理器之间一般不建议互相依赖（容易出现循环依赖），但不能说完全禁止；更常见的情况是 service 编排多个 manager；manager 与 service 之间不再加一层。

- 目录方向和 mobile 一样反转：`domain/repo/<功能>`、`domain/component/<功能>`、`domain/manager/<功能>`、`domain/model/<功能>`（层在前、功能在后），不是 `domain/<功能>/<层>`。model 算一层。依赖规则：高层级可以随便引用低层级；同层级的功能之间不能互相调用，manager 按情况判断是否需要引用其他 manager。
- `src/infra/` 不能说不动：可能有放错的东西，出方案时要调查。

- 组件不按业务死板分类，按「它是什么」组织：例如 `domain/component/abort`、`domain/component/command`；`domain/component/common/` 只收真正通用的。
- service 可以直接用 repo（高层可随意用低层），但一般建议 manager 对 repo 做薄封装；service 里用 repo 的代码一旦复杂，就说明该下沉为 manager。
- 功能之间的互相引用不是冲突：两边需要的东西落在不同层，方向自然单向（A 的纯函数被 B 用 → 组件，共用就进 common；A 要 B 的数据 → A 的 manager 用 B 的 repo；A 要 B 的行为 → manager 引 manager 的例外）。服务层的单功能业务挪进 manager 是定义的直接结果，不是额外范围。

## assistant

现状盘点（`packages/core/src`）：`domain` 300 个文件、24 个功能目录，子目录命名十余种（model / logic / impl / repositories / repo / ports / content / presentation / triggers / tasks 等），17 个 `logic` 目录里混着纯计算与带 IO 的编排；顶层 `service` 108 个文件、18 个功能目录，其中装有实质业务逻辑。应用层引用核心层全走公开入口（`@novel-master/core/vfs` 等），没有深引 `src/` 内部路径，所以内部移动不外溢到应用层。

排期：手机端目录归位 → 核心层 domain 三层重构 → 分词器收敛（分词器是第一块要套新骨架的功能：计数器实现归 repo、解析与缓存归 manager、用量读口归 service）。

三路探索结论（2026-12-06，第四路 infra 审查在跑）：
- domain 300 文件归类约数：model 96、component 121、repo 42、manager 36、需拆分 4（find-saved-model-references、version-cleanup、vfs-tools、curl-tool）、应挪 infra 2。17 个 logic 目录 142 文件里纯 108、端口编排 28、直连 IO 6。
- service 110 文件里约 30 个 / 6900 行是单功能业务逻辑（42%），需下沉 manager；usage-stats.service 是唯一绕过仓储直连 SQL 的服务。
- domain → service 反向依赖：运行时 3 文件 8 处（最重是 agent 的 file-based repo 直接 new VFS 服务类）、type-only 19 处。
- 值级功能环 4 个：tool↔vfs、maintenance↔vfs、tool↔mcp、chat↔prompt——与「同层功能互不调用」规则正面冲突，需用户裁决解法。
- 跨功能共享纯件没有中立家：abort（被 5 个功能引）、vfs zip 族、rule-snapshot-codec、effective-skills。
- 门禁会静默失效：`no-dollar-in-repository-sql` 按字面 `/repositories/` 找文件；core 没有 domain→service 的机器守卫；nm-style 三份基线与 known-false-positives（domain 20 条、service 12 条）按路径登记。
- 按内部路径写死：mobile metro.config 冒烟清单 3 条、jest mapper 1 条、desktop generate-desktop-events、core dist-artifacts.test、tsconfig.test 的 stored-config-validity 映射、exports 通配 `./domain/chat/presentation/*`。
- core 测试 246 个文件相对路径引 domain、94 个引 service；mapper 生成器不认消费方位置，移动 domain 文件不牵动 xml 与生成物。
- 现行契约 `packages/core/ARCHITECTURE.md`（core-package-structure 迭代定的模板）要整体改写；`docs/monorepo.md:40` 与它对「仓储实现放哪」说法相反。

## assistant

spec 已落盘：`docs/Iterations/core-domain-three-layer-rework/spec.md`（2026-12-06），待用户确认。四路探索（domain 归类、service 底账与对外面、规则与门禁、infra 审计）全部到齐后才写。层序自下而上：infra < model < component < repo < manager < service（组件在仓储之下，因为仓储会用组件的编解码）。三个待确认：model 层功能间类型引用是否放行、20 个业务表 mapper 是否本次跟随功能仓储搬迁（要改生成脚本）、组件主题目录名。infra 审计结论：infra 对 domain/service 反向依赖约 60 处（tokenizer 22、llm-protocol 28、mcp 12），按「看它认识谁」拆成机制留 infra、业务进 domain。
