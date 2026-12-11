---
date: 2026-12-11
title: 分层规则整改：业务逻辑收回核心包管理器（开发、验收、合并）
tags: [core, mobile, desktop, service, 分层, 重构, 工作流]
status: 已合并 novel-master-version2-update，未发版
---

# 分层规则整改：业务逻辑收回核心包管理器（开发、验收、合并）

承接 `20261206-core-domain-three-layer-refactor.md` 与服务组装范式统一（合并提交 `366b9bc3b`）。规则页 `docs/Iterations/service-rules/rules.md`，方案 `docs/Iterations/service-rules/spec.md`。基线 `366b9bc3b`，回滚标签 `pre-service-rules-dev` 指向 `c9117c0b3`。开发在 `D:\worktree\di`（分支 `refactor/2.0-service-rules`）用工作流 `dwfrun-b14e47cf` 完成，子代理 5.3 Flash、并发 5。

## user

负责人给的是规则不是问题清单：依赖方向 应用 → 核心包服务 → 管理器 → 仓储；手机端为 界面 → 手机端服务 → 手机端仓储 → 核心包服务。管理器不依赖服务、服务之间不互调、业务逻辑全部住管理器、服务逐方法转调管理器是正确结构；存储与登记表是服务背后的内部状态，不交给应用；核心包对外只有服务、数据类型、与业务无关的通用工具。前端允许有自己的三层，但只许放展示与展示格式化、临时缓存、日志、平台适配、结果封装初步处理、一行转调；判别标准是「换平台这份代码要不要换」。同类五条豁免全部改为本轮整改，不许工作量豁免，「必须要干干净净」。

## assistant

### 结果

- 四十六条例行：核心包 12、装配 2、手机端 17、桌面端 10、守卫 5。里程碑 `afa42cce1` / `69420147f` / `3d6f58b07` / `238575042` / `435472e3a`，收尾 `aaeb74a24`，合并 `3752f2d96`，技能文档 `45799b77f`。
- 主代理亲自顺序重跑：核心包 4039、手机端 341 套件 3622、桌面端 873 条测试通过；三端类型检查、网页层构建、CI 门禁、编码、公开面归属、抛错审计、立即函数、风格相对主线零新增全过。桌面端 1 条打包测试因旧产物 `app.asar` 被占用而红，换输出目录打包成功。
- 手机端 release 包冒烟通过（12.9MB）。调用方式要用 `node node_modules/react-native/cli.js`，`npx react-native/cli.js` 在本机退出码 128 且无输出。

### 主代理做的十四条裁决（全部是按规则补方案漏项，负责人可推翻）

R3 压缩包导入导出删掉两端不存在的 `scope` 参数；R15 `estimateSession` 加 `preferEstimate`（必填）与 `shouldBail`（可选）、暖机轮复用首帧组装结果但仍重读消息、返回值补 `savedModelId`；新增 `estimateSessionFallback` 把消息级兜底计算整段收进核心；R20 回滚清草稿并进回滚本身（回滚前读出锚点附件，成功后 rewind 清空、undo-send 把附件加回）；G-D 撤 workplace 工厂的 `createManager`；G-E `session-kkv` 伪出口撤公开；手机端新增 `chat` 登记行；McpConfigService 补连接族成员与 `hasBearerKey`，手机端不许经 deps 持连接管理器；compactionRepo 拆成压缩仓储与压缩条件仓储两行；chatSessions 的五个端上投影口留在手机端；UsageStatsService 加 `queryStats`（登记、检查、注销全在核心）；chatLinkRoute 签名加 `projectId?` / `sessionId?`，候选根序列推导进核心；新建会话默认标题规则与测试从 `c9117c0b3` 取回核心；读存储统计核心包不拦「智能体运行中」；详情页压缩入口改按本会话运行状态判断。

### 用户可见的差异（合并时已交代）

桌面云同步面板「上次拉取/推送结果」一度被统一成枚举、失败丢具体原因、取消显示英文，已恢复为改造前文案（核心记账形态扩为「枚举 + 可选明细」，零件 `api/model/cloud-sync/cloud-sync-record.ts`）；「数据库换完但收尾失败」桌面端从「不记账」变成「记失败」；手机端模型选择器排序统一为 zh-CN；手机端云同步保存校验取桌面语义；手机端取消时面板显示英文 `cancelled` 是改造前既有行为，未动。

### 过程里出的错（已写进 nm-parallel-dev 技能）

规则能答的十九条问题拿着豁免选项去问负责人，被骂两轮；修复者任务里残留复核员的「只读」指令，五次升级提问；裁决里写「核心侧归某某补」的四项没人认领，手机端聊天/压缩/回滚测试成片红；工作流两次收口报「全部通过」而实际手机端 57 个、4 个失败套件；最后一轮修复的三百多个文件没提交；本地模型上下文实测只有约 14 万 token，每条线十几分钟撑爆；「有进度的线优先续做」没验证就报修好；三端测试同时跑出负载假红；我修立即函数时先改成单次调用的私有方法，被风格检查拦下，最终改用公共层现成的 `Random.uuid`。

### 未做 / 待负责人

真机核对；桌面端一处不变量断言用普通 Error 而非 AssertionError（改造前既有）；`api/model` 带逻辑零件上移；`package.json` exports 冗余键；核心包 eslint 存量告警；主目录里一处未提交的 1 行改动（`attachment-xml-codec.service.ts`）在合并前备份为 `D:\worktree\_backup\main-dir-uncommitted-attachment-xml-codec-20261211-052449.patch`。本次只合并推送 `novel-master-version2-update`，未发版、未动 `main`。
