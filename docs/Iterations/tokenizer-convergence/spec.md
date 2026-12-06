---
date: 2026-12-06
---

# 分词器收敛 技术规格（SPEC）

## 需求来源

用户口述（已拍板，本 spec 不翻案）。前置：`docs/Iterations/core-domain-three-layer-rework/spec.md`（核心层四层归位已落地，本规格是「后续任务」一节点名的第一块功能）；对话记忆 `docs/apm/memory/20261206-core-domain-three-layer-refactor.md`。基线 `refactor/mobile`（核心层归位里程碑提交 `f3fd3267e` 之后）。

拍板要点（用户原话归纳）：

| 编号 | 决定 |
|---|---|
| D1 | 分词器只做一件事：给文本和模型，返回 token 数（repo）。不同模型系（tiktoken / claude / glm / qwen2 / deepseek / gemma / heuristic）各有实现；实现方可以不同（纯 JS、词表、Kotlin 原生），使用方完全不感知「谁在实现、原生还是 JS」 |
| D2 | 一个家族一个实现，注册进 core 的契约；实现放驱动包（`tokenizer-driver-node` / `tokenizer-driver-rn`），手机驱动包自己决定哪些转给 Kotlin |
| D3 | 模型→家族的解析、把消息拼成服务商实际收到的文本、缓存与取消，是编排（manager）。gpt 系内部「用哪张编码表（cl100k / o200k）」的查表是 tiktoken 计数器的内部细节，只留一份，调用方不可见 |
| D4 | 用量读口（服务商返回的真实用量优先、本地计数兜底、落盘）是 service |
| D5 | 精度只有两种：匹配到模型自己的分词器是精确；否则一律用默认 gpt 分词器近似、界面显示「gpt ≈」。每个计数器实现自带「是不是本族的」标记，由 manager 解析时给出。上层不再靠比对字符串判断 |
| D6 | 分层遵循核心层 spec：驱动注册中心、编码表句柄共享缓存留 infra；家族实现契约与按家族取实现在 `domain/repo/tokenizer`；纯逻辑在 `domain/component/tokenizer`；编排在 `domain/manager/tokenizer`；读口在 service |

硬约束：

| 编号 | 约束 |
|---|---|
| C1 | 性能红线不破：词表句柄单例共享、不释放、失败后 5 分钟内不重试（`encoding-registry` 现状语义）；分块计数防 O(len²)；原生整串一次算完 |
| C2 | core/src 不能 import node 内置模块（要被手机端打包） |
| C3 | 取消是一等公民：取消不得被吞成兜底重算（历史事故） |
| C4 | Kotlin 侧方法签名尽量不动（RN 桥对方法 arity 硬校验；真机装包可直接 adb install）。确需新增原生方法时升级提问。Kotlin 只对手机驱动包负责 |
| C5 | 落盘缓存里存的旧 counterKind 字符串：作废重算（读数键变更要兼容不崩溃） |
| C6 | 对外入口 `@novel-master/core/tokenizer` 等名字保留；应用层的调用方这次允许改，改成只面对 manager / service |
| C7 | 不顺手改资产加载时机与安装包体积取舍 |

## 现状核实（逐条账目，2026-12-06 读码结论）

需求给的账逐条到代码里核过，结论如下。两条与口述略有出入的，以读码结果为准记 here：

| # | 账目 | 核实结果 |
|---|---|---|
| 1 | core 两套互不相通的计数接口 | **属实**。同步口 `TokenCounter`（`countText`/`countMessages`，`packages/core/src/domain/repo/tokenizer/port/token-counter.port.ts:12-18`）与 NMTP 驱动口 `TokenizerDriver.countPromptLlmInput`（`tokenizer-driver.port.ts:16-21`）并存；同步口的模型路由方法 `forVendorModel`/`forSavedModel` 生产零消费（唯一调用是 desktop 防御性转发 `apps/desktop/src/main/services/chat-prompt-tokens.service.ts:177-178`） |
| 2 | core 默认实现只会按字符估 | **属实**。`create-default-registry.manager.ts:47-49` 对任意模型一律返回 heuristic（`ceil(字符/3.35)`）；两端 runtime 都装它（`apps/desktop/src/main/runtime/create-desktop-runtime.ts:133`、`apps/mobile/src/lib/components/app/create-mobile-runtime.ts:104`） |
| 3 | 「模型→家族」「家族→实现/资产/显示名」散在五处 | **属实，形状如左**。① core 家族解析 `TokenizerFamilyResolver.resolve`（`resolve-tokenizer-family.ts:41-105`）+ tiktoken 查表 `mapVendorModelIdToTiktokenModel`（同文件 :108-145，已标 deprecated）；② 手机驱动 `NATIVE_FAMILIES` 集合（`packages/tokenizer-driver-rn/src/count-prompt-llm-input.ts:42`）+ Kotlin 资产表 `TokenizerAssetPaths.forFamily`（`TokenizerAssetPaths.kt:19-30`）+ Kotlin 口径分支 `isBareCaliber`（`TokenizerEngine.kt:297`）——口述的「三个集合」对应这三处（JS 侧 1 集合 + Kotlin 侧 2 表）；③ 电脑驱动资产表 `TokenizerAssetPaths`（`packages/tokenizer-driver-node/src/logic/tokenizer-asset-paths.ts:16-37`）+ `WEB_FAMILIES`/`SP_FAMILIES` 集合（`count-prompt-llm-input.ts:49-51`）；④ 界面显示名 `TOKENIZER_FAMILY_DISPLAY_NAMES`（`packages/core/src/common/token-format.ts:37-40`）——desktop renderer 没有副本（X1 门禁下 label 由 main 拼好字符串下发，`chat-prompt-tokens.service.ts:209-223`），这项实际已是单源 |
| 4 | 两端 service 直接 import 驱动包的 EncodingCache | **属实**。mobile `chat-prompt-tokens.service.ts:24`（`@novel-master/tokenizer-driver-rn/encoding`）+ `stream-token-estimator.ts:48`；desktop `chat-prompt-tokens.service.ts:41` + 启动预热 `create-desktop-runtime.ts:30`。另有 mobile service 直引取消桥 `android-native-bridge.ts`（`chat-prompt-tokens.service.ts:29`，唯一 app 侧引用） |
| 5 | 手机端 stream-token-estimator 自抄「模型名转编码名」 | **属实**。`stream-token-estimator.ts:86-120`（`encodingForModel`+`resolveEncodingName`）与 RN 驱动 `tryResolveEncodingName`/`resolveRnEncodingName`（`count-prompt-llm-input.ts:212-251`）几乎同款两跳逻辑 |
| 6 | 压缩触发器靠 counterKind 字符串决定乘 0.85 | **属实（已半修）**。`token-ratio-trigger.manager.ts:65` 现为 `counterKind === "heuristic" || estimated` 双判——`estimated` 一等标记已在用，但字符串比对仍残留 |
| 7 | 3.35 常量 JS 与 Kotlin 各一份 | **属实，且 Kotlin 份是死常量**。`heuristic-token-counter.manager.ts:15` 与 `TokenizerConstants.kt:11`；全模块 grep `CHARACTERS_PER_TOKEN_RATIO` 仅声明文件自身命中（Kotlin 引擎缺资产即抛错、无字符折算兜底）。另 `TokenizerConstants.kt:6` 头注释指向已搬迁的旧路径 `infra/tokenizer/impl/heuristic-token-counter.ts`（现实际 `domain/manager/tokenizer/heuristic-token-counter.manager.ts`） |
| 8 | 注释与代码不一致 | **属实三处**。① `TokenizerModule.kt:15` 模块头仍提 "gemma / llama / mistral / tiktoken"（代码家族是 claude/gemma/qwen2/deepseek/glm + tiktoken 两编码）；② RN 驱动头注释 `count-prompt-llm-input.ts:6-10` 说 native 家族不可用时 "otherwise heuristic + estimated"（实际 `fallbackCount` :188-197 是 cl100k 真分词器优先、字符折算只最后一级）；③ 「电脑驱动把 gemma 归在 SP 家族集合」是**真实代码**不是注释：`SP_FAMILIES = Set(["gemma"])`（:51）经 `@agnai/sentencepiece-js` 计 `.model` 资产（`sentencepiece-token-counter.ts:1-5`），与 Kotlin 侧 gemma 走转换后 HF json（`TokenizerAssetPaths.kt:24`，分叉理由两侧注释已自认 `tokenizer-asset-paths.ts:4-7`）是**有意的平台分叉**，收敛时不抹平、只把资产表退化为各实现私有常量 |
| 9 | 落盘兼容点 | **属实**。`prompt-whole-cache.ts:254` 对落盘条目的 `counterKind` 做 `kind as TokenCounterKind` 直转、不校验取值域（家族收窄前落盘的九个已移除家族名会原样穿透）；L2 块缓存的 scope 拼装无版本段（`token-chunk-cache.ts:143-146`） |
| 10 | 精度标记现状 | **部分到位，两端不同步**。`PromptTokenCountResult.estimated` 已存在（`count-prompt-llm-input.port.ts:46-53`）。node 驱动有 cr-tok-1 强制档修复：override 强制档置 `estimated:true`（`tokenizer-driver-node/src/count-prompt-llm-input.ts:187-189`），但该档 `counterKind` 恒 `"tiktoken"`（:178 先赋、不随 estimated 改）。rn 驱动**没有** cr-tok-1 复查：js/native 两档 tiktoken 恒 `counterKind:"tiktoken"+estimated:false`（`tokenizer-driver-rn/src/count-prompt-llm-input.ts:293,358`），:244 的 auto 复查只门控编码名第二跳、不碰 estimated——override 强制档在 rn 侧谎报精确。缺的是：rn 补 cr-tok-1（Step 3）、「上层不再比对字符串」（账 6）与 core 口归一 nowhere 提供 |

## 设计目标

1. **一个契约**：计数器只有一套契约（repo），一个家族一个实现，实现跨语言（纯 JS / 词表资产 / Kotlin 原生桥）由各驱动包注册，使用方只看到「给文本和模型，返回 token 数」。
2. **一份清单**：模型→家族在 core 单源；家族→实现由「注册了谁」隐含表达（删并行集合）；家族→资产表退化为各实现私有常量（不参与路由判定）；家族→显示名维持 core/common 单源。
3. **编排归 manager**：savedModel→vendorModel、override 解析、家族解析、提示词拼串（含 tools）、L1 整串缓存、家族计数器调用、取消穿透。
4. **读口归 service**：API usage 优先 → 本地计数兜底 → 落盘与回锚，收进 `service/tokenizer`，压缩触发器经依赖注入消费（不产生 manager→service 反向依赖）。
5. **精度两档**：读数只带 `estimated` 一个布尔标记（false = 本族真分词器；true = 默认 gpt 表/字符折算近似）；`counterKind` 由 manager 按「estimated ? "heuristic" : counter.family」归一给出；上层（触发器、显示）一律只认标记，删除字符串比对。
6. **不破坏的**：性能红线（C1/C2）、取消穿透（C3）、Kotlin 签名（C4）、对外入口名（C6）。

## 总体方案（接口形状）

### 1. 计数器契约（repo：`domain/repo/tokenizer/port/token-counter.port.ts`）

```ts
/** 一次计数读数。estimated=false 仅当读数来自该家族自己的真分词器。 */
export interface TokenCountReading {
    readonly tokenCount: number;
    readonly estimated: boolean;
}

/** 家族计数器契约（repo）：一个家族一个实现；实现方可以是纯 JS、词表资产或原生桥。 */
export interface TokenCounter {
    /** 本实现注册的家族。 */
    readonly family: TokenizerFamily;
    /** 纯文本计数。实现方自行保证防 O(len²)（分块/增量）与取消穿透（C1/C3）。 */
    countText(text: string): Promise<TokenCountReading>;
}
```

要点：

- **同步改异步**：现同步口无法容纳 WEB/SP 词表资产的异步加载（node 驱动 `SentencePieceFamilyCount.countPrompt` 本就是 async）；heuristic 的字符折算在 async 签名下零额外成本（调用方全在 async 链上）。
- **旧口 `countMessages` 撤除、不进新契约**：生产代码零消费（全仓 grep 仅 core/node 测试断言与 mobile e2e 的同名 UI 方法）；压缩估算路径的真实形态是 `MessageBodyText.formatForCliPreview` + `registry.heuristic.countText`（`resolve-current-prompt-tokens.manager.ts:153-159`），不走它。旧口接口与 desktop `withRealFallbackCounter` 适配器里的死实现随 Step 1 一并撤除（测试断言同步收窄）——测试不算消费者（nm-code-style）。
- **「是不是本族的」标记**落在每次读数的 `estimated` 上（同一实现可能降级：资产加载失败退 cl100k 近似），manager 解析时透传给上层——这就是 D5 的「自带标记、由 manager 给出」。
- **取消语义**：可取消的实现（RN 原生档）以抛 `TokenCountCancelledError` 穿透（见下），契约注明「任何实现不得把取消吞成兜底重算」。

取消哨兵上移 core（新文件 `domain/repo/tokenizer/port/token-cancel.port.ts`）：

```ts
/** 原生计数被取消。沿异常通道穿透，manager 与计数器实现均不得 catch 成兜底（C3）。 */
export class TokenCountCancelledError extends Error {}
```

RN 桥的 `PromptCountCancelledError` 改为继承/re-export 该类型（桥抛出的东西不变，类型归属 core），app 侧 catch 改引 core 类型。

### 2. 家族注册（repo 端口 + manager 单例）

端口（`domain/repo/tokenizer/port/tokenizer-family-registry.port.ts`，取代旧 `token-counter-registry.port.ts`；2026-12-06 二次拍板：注册的是**工厂**，模型上下文与 L2 缓存端口在构造时绑定，`countText` 保持纯文本单参）：

```ts
/** 计数器构造时的模型上下文（manager 解析后传入；不需要的家族忽略）。 */
export interface TokenCounterModelContext {
    readonly vendorModelId: string;
    readonly tokenizerOverride: TokenizerOverride;
    /** 取消归属信息源（RN 原生档绑定过桥 requestId 用；缺省 = 不可取消轮）。 */
    readonly sessionId?: string;
}

/** 计数器工厂入参：模型上下文 + manager 注入的 L2 块缓存端口（scope 已拼好绑定）。 */
export interface TokenCounterFactoryDeps {
    readonly model: TokenCounterModelContext;
    /** manager 注入的 L2 块缓存端口；实现自行决定是否切块消费（原生档不消费）。 */
    readonly chunks?: TokenChunkCachePort;
}

/** 家族计数器工厂：返回构造时绑定好身份（编码表在构造时选定）的实例。 */
export type TokenCounterFactory = (deps: TokenCounterFactoryDeps) => TokenCounter;

/** 家族计数器注册中心（repo）：驱动包在装配时注册，core 只认契约。 */
export interface TokenizerFamilyRegistry {
    /** 计数器身份段（L1/L2 scope 拼装用）：驱动 register 时携带，registry 单例只读暴露；现值 "node"/"rn"。 */
    readonly driverName: string;
    /** 注册一个家族的计数器工厂；同家族重复注册 = 覆盖（与现驱动注册中心语义一致）。 */
    registerFamily(family: TokenizerFamily, factory: TokenCounterFactory): void;
    /** 按家族取计数器（解析/构造在本 count 次内完成）；未注册返回 null（manager 回落 approximation）。 */
    forFamily(family: TokenizerFamily, deps: TokenCounterFactoryDeps): TokenCounter | null;
    /** 默认 gpt 近似兜底（core 字符折算；驱动注册的 heuristic 工厂产物经 forFamily("heuristic", deps) 取得）。 */
    readonly approximation: TokenCounter;
    /** 已注册家族（观测/诊断用）。 */
    registeredFamilies(): readonly TokenizerFamily[];
    /** 分词器偏好 override（既有装配保留：desktop 注 prefs 读口，mobile 注会话 pref）。 */
    getTokenizerOverride?(): Promise<TokenizerOverride>;
    /** 平台取消能力（RN 注入桥的 cancelSessionCounts；desktop 缺省）。 */
    cancelSessionCounts?(sessionId: string): void;
}
```

要点：

- `driverName` 是 L1/L2 scope 的身份段：现状来源是被删的 `TokenizerDriver.name`（`tokenizer-driver.port.ts:17`）与两驱动各自就地常量（node `"node"`、rn `"rn"`），scope 拼装含该段且缺省空串（`token-chunk-cache.ts:143-146`）。上移 manager 后由 registry 单例只读暴露、驱动 register 时携带——缺了它 L1 上移即 scope 断源；不携带而落空串则同模型同 override 同家族的 node/rn 键混用（两端计数口径不同，会互相命中错档读数）。
- 家族→实现的对应关系不再由任何并行集合表达（rn `NATIVE_FAMILIES`、node `WEB_FAMILIES`/`SP_FAMILIES` 全删）——「注册了谁」就是路由表。
- `approximation` 即「默认 gpt 分词器」族（family="heuristic"）：驱动注册的版本是 cl100k 优先、字符折算最后一级；core 在无驱动时兜底注册字符折算版。两端的「countFallback」从此只有这一个实现。
- `cancelSessionCounts` 能力槽让 app 的取消编排（`PreciseUpgrade.cancel`）不再直引 `android-native-bridge`。
- 单例落 `domain/manager/tokenizer/family-registry.manager.ts`（`TokenizerFamilyRegistry`），沿用 `create-driver-registry` 的容器语义；旧 `registry.manager.ts`（TokenizerDriver 单实例口）随 Step 4 删除。

### 3. manager 编排（`domain/manager/tokenizer/count-prompt-llm-input.manager.ts`）

```ts
export const PromptLlmInputCount = {
    /** 唯一计数入口：拼串 → 家族解析 → L1 → 家族计数器 → L1 写回 → 口径归一。 */
    count(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>>;
    /** 无驱动/异常兜底（取代 countHeuristicOnly）：serialize + approximation。 */
    countApproximate(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>>;
    resolveVendorModelIdFromSaved(savedModelId, savedModels?): Promise<string>;  // 不变
};
```

编排步骤（全部收进 manager，驱动不再各自实现）：

1. `savedModelId → vendorModelId`（`resolveVendorModelIdFromSaved`，现状逻辑）。
2. override 解析：`params.tokenizerOverride ?? registry.getTokenizerOverride?.() ?? "auto"`。
3. 家族解析：`TokenizerFamilyResolver.resolve(vendorModelId, override)`（core 单源，不动）。
4. 拼串：`serializePromptLlmInput(layout, ctx) + TokenCountTools.serialize(tools)`（现状口径，含「压缩评估必须传 tools」约定）。
5. L1 整串缓存：`promptWholeCache.lookup("", scope, contentHash)`，scope=`TokenChunkCache.buildCounterScope({vendorModelId, tokenizerOverride, tokenizerFamily, driverName})`，`driverName` 取 `registry.driverName`（驱动注册时携带，见 §2；接续被删的 `TokenizerDriver.name`）——L1 从两驱动的 `count()` 上移到 manager（现状在 `tokenizer-driver-node/src/count-prompt-llm-input.ts:132` 与 rn :612 各查一份）。
6. L1 miss → `registry.forFamily(family, { model: {vendorModelId, tokenizerOverride, sessionId?}, chunks }) ?? registry.approximation`，`await counter.countText(serialized)`（单次整串调用；切块是计数器实现的内部细节，契约不暴露。L2 块缓存端口由 manager 拼好 scope 绑定后在构造时注入，实现自行决定是否切块消费——原生档整串一次算完、不消费端口；per-message overhead 与编码表选择同样内聚在实现内部，保证读数与现驱动逐值一致）。
7. 口径归一：`counterKind = reading.estimated ? "heuristic" : family`；`tokenizerFamily` 字段仍如实填解析出的家族（诊断口径不变）。
8. L1 写回（取消轮到不了这一行——异常穿透）。
9. 取消：`TokenCountCancelledError` 原样上抛，manager 不 catch 成兜底（C3）。

`CountPromptLlmInputParams` / `PromptTokenCountResult` 字段不变（`registry` 字段改指新注册口类型），两驱动的 `PromptLlmInputCounter.count` 整体删除。gpt 系「用哪张编码表」的查表（core `mapVendorModelIdToTiktokenModel` + 官方 `getEncodingNameForModel` 两跳、出界判定）收进 tiktoken 家族计数器实现内部。结构落点：`mapVendorModelIdToTiktokenModel`（连同仅为其服务的 `hasStandaloneToken`）移出 `TokenizerFamilyResolver` 对象、改文件内独立导出——`public/tokenizer` 不再可见，由 `public/nmtp`（驱动专用入口）再导出，两驱动经 `@novel-master/core/nmtp` 引用；app 侧不再有任何可达路径——调用方不可见（D3）。

### 4. service 读口（`service/tokenizer/prompt-usage.service.ts`，新目录）

```ts
/** 用量读口：API usage 优先 → 本地计数兜底 → 落盘。字段与现 ResolvedPromptTokens 完全一致。 */
export interface ResolvedPromptTokens {
    readonly tokenCount: number;
    readonly source: "api" | "local";
    readonly estimated: boolean;
    readonly counterKind: string;   // "api" | 归一后的家族名 | "heuristic"
    readonly atMs?: number;
}

export const PromptTokenUsage = {
    /** 现 CurrentPromptTokens.resolve 本体迁此：api 命中(KKV+锚点增量) / preferEstimate / 本地计数三分支。 */
    resolve(sessionId: string, params: CountPromptLlmInputParams,
            options?: { sessionKkv?; preferEstimate?; shouldBail? }): Promise<Outcome<ResolvedPromptTokens>>;
    /** run 每 step 回锚写口（包 SessionApiPromptTokenEntry.write；agent-runner 改引此）。 */
    recordUsage(sessionId: string, usage: { promptTokens; atMs; savedModelId?; anchorSeq? }, sessionKkv?): Promise<void>;
    /** 失效（置位/压缩/回滚路径沿用现 invalidate 双删语义）。 */
    invalidate(sessionId: string, sessionKkv?): Promise<void>;
};
```

要点：

- **对外符号名保留**：`CurrentPromptTokens`/`PromptTokens` 的导出名与调用签名不变（`public/tokenizer.ts` 再导出指向新位置），apps 的 import 路径零改动（C6）。`PromptTokens`（resolve-prompt-tokens-with-backfill 薄壳）随之迁 service 并保留。
- `LastPromptUsage.pick` 随迁 `service/tokenizer`（usage 选取口径单源），`agent-runner.service.ts:855` 改引 `recordUsage`。
- 估算记忆 `ChatTokenEstimateMemo` 留 manager（读口与 L1 预查消费，属缓存编排件）。
- **压缩触发器不反向依赖 service**：`TokenRatioConditionTrigger` 新增注入项 `resolvePromptUsage: (evaluation) => Promise<Outcome<ResolvedPromptTokens>>`（与其既有 `resolveContextWindow`/`resolveTokenizerOverride` 注入同款），由 `bootstrap/compaction-conditions/compaction-factory.ts` 接线到读口。安全系数判定删字符串比对，只认标记：`safetyFactor = tokenRead.value.estimated ? factor : 1`。

### 5. tiktoken 编码表查表（单源落点）

- 家族解析表（模型→家族）：维持 `domain/component/tokenizer/resolve-tokenizer-family.ts` 单源，不动。
- vendor 前缀→tiktoken 模型名两跳表：逻辑单源仍在 core（`resolve-tokenizer-family.ts`，`mapVendorModelIdToTiktokenModel` 移出 `TokenizerFamilyResolver` 为文件内独立导出），对外**只从 `public/nmtp` 再导出**（驱动专用入口；`public/tokenizer` 撤除该符号，app 无可达路径）；node/rn 两驱动经它+官方映射解析，但**app 侧唯一抄写**（mobile estimator）改引 RN 驱动子路径新导出 `resolveEncodingNameForModel(vendorModelId): "cl100k_base" | "o200k_base"`（落在 `packages/tokenizer-driver-rn/src/encoding.ts`，与 `EncodingCache` 同子路径、不拖 RN 运行时）。
- 编码表句柄共享缓存：维持 `infra/tokenizer/encoding-registry.ts`（单例、不 free、失败 TTL 5 分钟、`enc:` 单键）——C1 全保留，本规格不动它。

## 最终项目结构

```
packages/core/src/
├─ infra/tokenizer/                              # 机制留任（本规格不动）
│  ├─ encoding-registry.ts                       #   编码表句柄共享缓存（TTL 5min、不 free、enc: 单键）
│  └─ logic/{chunk-splitter,count-text-with-tokenizer,incremental-token-counter}.ts
├─ domain/
│  ├─ model/tokenizer/
│  │  ├─ tokenizer-family.ts                     # 7 家族 + TokenCounterKind（不动）
│  │  └─ {tokenizer-override, read-token-counter-mode-pref}.ts
│  ├─ component/tokenizer/
│  │  ├─ resolve-tokenizer-family.ts             # 模型→家族单源；tiktoken 查表（内部细节）
│  │  ├─ {count-tokens, count-openai-style-message, serialize-tools-for-token-count}.ts
│  │  └─ {estimate-tokens-cjk-aware, context-window-map, resolve-context-window, seed-context-window-tokens}.ts
│  ├─ repo/tokenizer/
│  │  ├─ port/
│  │  │  ├─ token-counter.port.ts                # 新契约：TokenCounter + TokenCountReading
│  │  │  ├─ tokenizer-family-registry.port.ts    # 新端口（取代 token-counter-registry.port.ts）
│  │  │  ├─ token-cancel.port.ts                 # 新：TokenCountCancelledError 哨兵
│  │  │  ├─ count-prompt-llm-input.port.ts       # 参数/结果契约（保留；registry 字段改型）
│  │  │  └─ (token-counter-registry.port.ts / tokenizer-driver.port.ts → 删)
│  │  ├─ prompt-whole-cache.ts                   # L1 整串缓存（manager 消费；parse 加 kind 白名单）
│  │  ├─ token-chunk-cache.ts                    # L2 块缓存（manager 拥有并注入端口，计数器实现消费；scope 键不变）
│  │  └─ {session-api-prompt-token-store, session-api-prompt-token-cache}.ts
│  └─ manager/tokenizer/
│     ├─ family-registry.manager.ts              # 注册中心单例（新；取代 registry.manager.ts）
│     ├─ count-prompt-llm-input.manager.ts       # 编排收口（拼串+家族+L1+计数器+归一+取消穿透）
│     ├─ heuristic-token-counter.manager.ts      # core 兜底 approximation（无驱动时字符折算）
│     └─ chat-token-estimate-memo.manager.ts
│  （resolve-current-prompt-tokens / resolve-prompt-tokens-with-backfill / pick-last-prompt-usage
│    三个 manager 文件迁 service/tokenizer，见下）
├─ service/tokenizer/                            # 新目录：用量读口
│  ├─ prompt-usage.service.ts                    # PromptTokenUsage（resolve/recordUsage/invalidate）
│  └─ last-prompt-usage.service.ts               # LastPromptUsage.pick（口径单源）
└─ public/{tokenizer,nmtp}.ts                    # 入口名不变；内部指向更新

packages/tokenizer-driver-node/src/
├─ register.ts                                   # 注册四家族（导出名/签名不变）
├─ impl/
│  ├─ tiktoken-family-counter.ts                 # family=tiktoken（WASM 表共享；overhead+L2；查表内部化）
│  ├─ web-tokenizer-family-counter.ts            # family=claude/qwen2/deepseek/glm（@agnai/web-tokenizers）
│  ├─ sentencepiece-family-counter.ts            # family=gemma（@agnai/sentencepiece-js，.model 资产）
│  ├─ approximation-counter.ts                   # family=heuristic（cl100k 优先→字符折算最后一级）
│  └─ encoding-cache.ts                          # 不动（core encoding-registry 薄包装）
├─ logic/tokenizer-asset-paths.ts                # 退化为实现私有资产常量（不再参与路由）
└─ node-tokenizer-loader.ts                      # 不动（fs 机制，满足 C2：不进 core）

packages/tokenizer-driver-rn/src/
├─ register.ts                                   # 注册家族 + cancelSessionCounts 能力（签名不变）
├─ impl/
│  ├─ tiktoken-family-counter.ts                 # 编码名解析单源 + native-first（DJL）→ js-tiktoken → 近似
│  ├─ native-family-counter.ts                   # claude/gemma/qwen2/deepseek/glm native-first，仅 L1
│  ├─ approximation-counter.ts                   # heuristic 族（原生优先算力、口径 heuristic/estimated）
│  └─ encoding-cache.ts                          # 不动
├─ encoding.ts                                   # 子路径：EncodingCache + resolveEncodingNameForModel（新增导出）
├─ android-native-bridge.ts                      # 过桥/取消登记不动；哨兵类型改抛 core 的 TokenCountCancelledError
└─ android/src/main/java/com/novelmaster/tokenizer/*.kt   # 方法签名零改动；仅注释修正（±死常量处置）

apps/
├─ mobile/src/lib/service/chat/chat-prompt-tokens.service.ts    # 删驱动包直引（EncodingCache/bridge）
├─ mobile/src/lib/service/chat/stream-token-estimator.ts        # 删自抄解析，改引驱动子路径
├─ mobile/src/lib/components/app/create-mobile-runtime.ts       # registry 工厂与类型更新
├─ mobile/src/lib/manager/runtime.port.ts                       # tokenCounters 类型改新口
├─ mobile/src/db/connection.ts                                  # TokenizerRnRegister.register() 不变
├─ desktop/src/main/services/chat-prompt-tokens.service.ts      # 删 EncodingCache 与 withRealFallbackCounter
├─ desktop/src/main/runtime/{create-desktop-runtime,connection,types}.ts   # registry 装配/类型更新
└─ desktop/renderer/hooks/stream-token-estimator.ts             # 不动（v1 固定 cl100k，现状已收口 shared/logic/encoding）
```

## 文件级变更点清单

### core

| 文件 | 变更 |
|---|---|
| `domain/repo/tokenizer/port/token-counter.port.ts` | 重写为异步家族契约（`TokenCounter` + `TokenCountReading`；删 `kind` 字段改 `family`；`countMessages` 不进新契约——生产零消费，随假公开撤除） |
| `domain/repo/tokenizer/port/tokenizer-family-registry.port.ts` | 新建（`driverName`/`registerFamily`/`forFamily`/`approximation`/`registeredFamilies`/`getTokenizerOverride?`/`cancelSessionCounts?`） |
| `domain/repo/tokenizer/port/token-cancel.port.ts` | 新建（`TokenCountCancelledError`） |
| `domain/repo/tokenizer/port/token-counter-registry.port.ts` | 删除（消费方：desktop wrapper、runtime 类型、触发器——随各自 Step 更新） |
| `domain/repo/tokenizer/port/tokenizer-driver.port.ts` | 删除（驱动注册改走家族注册口；`count-prompt-llm-input.port.ts` 保留并去 `registry` 旧型） |
| `domain/manager/tokenizer/family-registry.manager.ts` | 新建单例（覆盖式注册；驱动 register 时携带 `driverName` 只读暴露；无驱动时预注册 core 字符折算 approximation） |
| `domain/manager/tokenizer/registry.manager.ts` | 删除（`TokenizerRegistry` 驱动单实例口退役；`public/nmtp` 导出面更新，入口名不动） |
| `domain/manager/tokenizer/create-default-registry.manager.ts` | 改造为新口工厂（暂留旧名标 deprecated，Step 6 随 apps 切换后删除） |
| `domain/manager/tokenizer/heuristic-token-counter.manager.ts` | Step 1 同文件并存新增新契约版字符折算类（旧同步 `HeuristicTokenCounter` 原样保留随旧口双轨——它是旧口唯一 core 实现类，改 async 会让 Step 4/6 才退役的同步消费点集体编译失败）；Step 4 旧口退役时删旧类、新类接班（async + reading；3.35 口径不漂移，Kotlin 互指注释同步） |
| `domain/manager/tokenizer/count-prompt-llm-input.manager.ts` | 编排收口（上文 9 步）；`countHeuristicOnly` → `countApproximate`；删对 `TokenizerRegistry.resolve()` 的驱动解析 |
| `domain/manager/tokenizer/resolve-current-prompt-tokens.manager.ts` | 迁 `service/tokenizer/prompt-usage.service.ts`（`estimateAnchoredDelta` 随迁；`params.registry.heuristic` 改 `params.registry.approximation`；`lookupWholeCacheEntry` 的 `driverName` 来源 `TokenizerRegistry.resolve().name`（:179-184）改 `registry.driverName`） |
| `domain/manager/tokenizer/resolve-prompt-tokens-with-backfill.manager.ts` | 迁 service（`PromptTokens` 名不变） |
| `domain/manager/tokenizer/pick-last-prompt-usage.manager.ts` | 迁 `service/tokenizer/last-prompt-usage.service.ts` |
| `domain/manager/compaction-conditions/token-ratio-trigger.manager.ts` | `:53` 的读口调用改注入项；`:65` 删 `counterKind === "heuristic"` 字符串比对，只判 `estimated` |
| `bootstrap/compaction-conditions/compaction-factory.ts` | 接线 `resolvePromptUsage`（读口函数注入 trigger） |
| `service/agent/impl/agent-runner.service.ts:855` | `LastPromptUsage` 引用路径更新 + 回锚写改走 `PromptTokenUsage.recordUsage` |
| `domain/repo/tokenizer/prompt-whole-cache.ts:254` | parse 时 `kind` 白名单校验（∈ 现 `TokenizerFamily` 七值），不合格丢弃该条（= 作废重算，不崩溃） |
| `domain/component/tokenizer/resolve-tokenizer-family.ts` | 解析逻辑不动；`mapVendorModelIdToTiktokenModel`（连同仅其使用的 `hasStandaloneToken`）移出 `TokenizerFamilyResolver` 为文件内独立导出（注记改「tiktoken 计数器内部细节」）；`resolve`/`isGpt0301TiktokenModel` 导出面不变 |
| `public/tokenizer.ts` | 导出符号面基本不变；`CurrentPromptTokens`/`PromptTokens`/`LastPromptUsage` 指向 service 新位置；删 `TokenizerDriver`、旧 `TokenCounter`/`TokenCounterRegistry` 导出，增 `TokenizerFamilyRegistry`/`TokenCounter`/`TokenCountReading`/`TokenCountCancelledError`；`TokenizerFamilyResolver` 导出收窄（`mapVendorModelIdToTiktokenModel` 不再随对象可见，改 `public/nmtp` 再导出） |
| `public/nmtp.ts` | 入口名保留；导出改 `TokenizerFamilyRegistry` 与注册口类型；再导出 `mapVendorModelIdToTiktokenModel`（驱动专用，两驱动改引 `@novel-master/core/nmtp`） |
| `infra/tokenizer/*` | 不动 |

### packages/tokenizer-driver-node

| 文件 | 变更 |
|---|---|
| `src/count-prompt-llm-input.ts` | 整体删除（编排上移 manager；`WEB_FAMILIES`/`SP_FAMILIES` 集合删除） |
| `src/impl/tiktoken-token-counter.ts` | 改造为 `tiktoken-family-counter.ts`（新契约；模型→编码表两跳解析内聚于此；overhead+L2 口径照搬现 `count` 的 tiktoken 分支 :148-190，含 cr-tok-1 强制档 estimated 语义） |
| `src/impl/web-tokenizer-counter.ts` | 改造为 `web-tokenizer-family-counter.ts`（四家族一个实现、内部按 family 选资产；私有 `fallbackCount` 并入 approximation counter） |
| `src/impl/sentencepiece-token-counter.ts` | 改造为 `sentencepiece-family-counter.ts`（gemma SP WASM 资产口径不动） |
| `src/impl/approximation-counter.ts` | 新建（cl100k 优先 → 字符折算最后一级） |
| `src/register.ts` | 注册四家族计数器（`TokenizerNodeRegister.register` 导出名与签名不变；assetsRoot 装配照旧） |

### packages/tokenizer-driver-rn

| 文件 | 变更 |
|---|---|
| `src/count-prompt-llm-input.ts` | 整体删除（`NATIVE_FAMILIES` 集合删除；native 路由内聚进各家族计数器；头注释兜底口径修正随新文件重写） |
| `src/impl/tiktoken-family-counter.ts` | 新建（编码名两跳解析单源；native 优先（DJL 词表）→ js-tiktoken（overhead+L2）→ 近似；`PromptCountCancelledError` 穿透语义照搬现 `countGptViaNative` :360-366；**含 cr-tok-1 estimated 复查**——rn 现状缺失（:293/:358 恒 false），对齐 node 侧 :187-189 语义，见账 10） |
| `src/impl/native-family-counter.ts` | 新建（claude/gemma/qwen2/deepseek/glm native-first、仅 L1、缺资产先试原生 cl100k 近似再落 JS approximation；取消穿透不变量照搬现 :483-531 注释声明的不变量） |
| `src/impl/approximation-counter.ts` | 新建（heuristic 族：原生算力优先、口径恒 heuristic/estimated:true——照搬现 `countHeuristicViaNative`） |
| `src/encoding.ts` | 新增 `resolveEncodingNameForModel(vendorModelId): "cl100k_base" \| "o200k_base"` 导出（供 mobile estimator；仍不拖 RN 运行时） |
| `src/register.ts` | 注册家族 + `cancelSessionCounts` 能力注入（`TokenizerRnRegister.register` 签名不变） |
| `src/android-native-bridge.ts` | 过桥协议、in-flight 登记、arity 不动（C4）；`PromptCountCancelledError` 改为 core `TokenCountCancelledError` 的子类/别名 |
| `android/.../TokenizerModule.kt:15` | 头注释删 llama/mistral 残留（代码零改动） |
| `android/.../TokenizerConstants.kt` | 头注释旧路径改指 `domain/manager/tokenizer/heuristic-token-counter.manager.ts`；死常量 `CHARACTERS_PER_TOKEN_RATIO` 处置（删或注明仅对拍用）**不碰任何 @ReactMethod** |
| `android/.../TokenizerEngine.kt` / `TokenizerAssetPaths.kt` | 不动（资产加载时机 C7 不碰） |

### apps

| 文件 | 变更 |
|---|---|
| `apps/mobile/src/lib/service/chat/chat-prompt-tokens.service.ts` | 删 `:24` EncodingCache import、`:29` bridge import；`countFallback`（:87-93）改 `runtime.tokenCounters.approximation.countText`；catch `PromptCountCancelledError` 改 core 类型；`PreciseUpgrade.cancel`（:538-548）改 `runtime.tokenCounters.cancelSessionCounts?.()` |
| `apps/mobile/src/lib/service/chat/stream-token-estimator.ts` | 删 `:86-120` 自抄解析，改引 `@novel-master/tokenizer-driver-rn/encoding` 的 `resolveEncodingNameForModel`；`EncodingCache` 用法保留（子路径导出属驱动公开面） |
| `apps/mobile/src/lib/components/app/create-mobile-runtime.ts:104` | `DefaultTokenCounterRegistry.create({})` → 新家族注册中心工厂 |
| `apps/mobile/src/lib/manager/runtime.port.ts:108` | `tokenCounters` 类型改 `TokenizerFamilyRegistry` |
| `apps/desktop/src/main/services/chat-prompt-tokens.service.ts` | 删 `:41` EncodingCache import；`countFallbackTokens`（:148-154）改 approximation counter；`withRealFallbackCounter`（:171-193）整体删除（manager `countApproximate` 取代）；`:583` 调用点改 |
| `apps/desktop/src/main/runtime/create-desktop-runtime.ts` | `:133` registry 工厂更新；`:30` EncodingCache 启动预热改驱动注册时自暖（register 内 `setTimeout(0)` 暖 cl100k，消费方零改动语义） |
| `apps/desktop/src/main/runtime/types.ts:99`、`connection.ts` | 类型与注册调用更新（`TokenizerNodeRegister.register` 签名不变） |
| `apps/desktop/renderer/hooks/stream-token-estimator.ts` | **不动**（v1 固定 cl100k，经 `@shared/logic/encoding` 收口，与本规格无账） |

### 测试文件（随迁随改）

`packages/core/test/infra/tokenizer/*`（registry/count-prompt-llm-input/prompt-token-invalidation 等随源文件迁移改路径）、`packages/tokenizer-driver-node` 与 `-rn` 各自测试、`apps/mobile/__tests__/{chat-prompt-tokens,stream-token-estimator}.test.ts`、`apps/desktop/test/{chat-prompt-tokens,stream-token-estimator,chat-prompt-tokens-run-suppression}.test.ts`——断言口径不变的只改 import 与装配形态，行为断言见测试策略。

## 兼容性与迁移说明

1. **落盘旧 counterKind 字符串（C5）**：`promptWholeCache` 的 KKV 持久载荷在 parse 处加 `kind ∈ TokenizerFamily` 白名单，含已移除家族名（如 `llama`）或类型不符的条目**静默丢弃 → 下次 miss 重算**；`estimated` 字段非法同条丢弃。不迁移数据、不清库、不崩溃。L2 块缓存条目只存 count，无 kind；scope 含旧家族串的条目因键不同自然 miss，等三代轮换淘汰即可。session KKV 的 `prompt_tokens` 域（API usage 真值）不含 counterKind，零影响。
2. **读数口径：唯一已知变化点 = tiktoken 强制档**。`estimated` 数值本身全档不变（heuristic 档 true、WEB/SP 精确档 false、失败降级 true + counterKind 降 heuristic——与现驱动一致）。变化只在 manager 归一公式 `counterKind = estimated ? "heuristic" : family` 触到的 tiktoken 强制档：node 现状该档 `counterKind:"tiktoken"+estimated:true`（cr-tok-1 只改了 estimated、`count-prompt-llm-input.ts:178` 的 counterKind 没跟着改），归一后变 `"heuristic"`（分布唯一变化点）；rn 现状该档 `estimated:false` 是谎报（缺 cr-tok-1，账 10），Step 3 补修后归一为 `"heuristic"+true`——属行为修复而非分布保持。UI 层：rn 强制档徽标从「家族名 =」变「gpt ≈」（`TokenFormat.sourceBadge` 的 `estimated` 分支，`common/token-format.ts:118`，谎报消除的正确方向）；DB 列无迁移。
3. **对外入口**：`@novel-master/core/tokenizer`、`@novel-master/core/nmtp` 包名不变；`CurrentPromptTokens`/`PromptTokens`/`LastPromptUsage` 符号名不变（位置移 service）。删除的符号（`TokenizerDriver`、旧 `TokenCounter`、`TokenCounterRegistry`、`DefaultTokenCounterRegistry` 旧形态）消费方全部在仓库内（core、两驱动、两 app），本规格内同步改完，无外部包受影响。
4. **Kotlin（C4）**：`countPrompt` / `countPromptCancelable` / `cancelCount` 三个 `@ReactMethod` 的 arity 与语义逐字节不动；本规格对 Kotlin 只有注释修正与一个非桥接死常量的处置；若过程中发现必须新增原生方法，**停下升级提问**，不自行加。
5. **性能红线（C1/C2）**：`encoding-registry`（单例、不 free、TTL 5 分钟）、`ChunkSplitter`/`TokenizerTextCount`（防 O(len²)）、原生整串一次算完（native 档仅 L1）三件事全部原样保留；core/src 新增文件只引 core 内部与类型，无 node 内置依赖。
6. **取消（C3）**：哨兵类型上移 core 后，穿透链（Kotlin reject → 桥抛 → 计数器实现不 catch → manager 不 catch → 读口/service 收空串哨兵）每一段都有既有测试形态可循（`tokenizer-native-cancel` 迭代先例），本规格新增「manager 与家族计数器均不得吞取消」的断言。
7. **顺手不做清单**：不碰资产加载时机与包体取舍（C7）、不动 desktop renderer 估算器（固定 cl100k 是既有拍板）、不动 `EncodingRegistry`/`ChunkSplitter` 机制、不动 `TokenFormat` 显示映射、不动九家族收窄后的家族集合本身。

## 分步骤实现计划

每步独立提交、全量相关测试绿后再进下一步；Step 1/2/3 为双轨期（新旧口并存，任何时刻可构建可回滚）。

- Step 1 — phase-contract — blocking: yes — qa: auto：core 新契约三件（`TokenCounter`+`TokenCountReading`、`TokenizerFamilyRegistry` 端口、`TokenCountCancelledError`）+ `family-registry.manager` 单例（无驱动时预注册字符折算 approximation）+ 新契约版字符折算计数器（与旧同步类同文件并存，旧 `HeuristicTokenCounter` **不动**——它是旧口唯一 core 实现类，改 async 会让 Step 4/6 才退役的同步消费点集体编译失败）；旧口（`TokenCounter`/`TokenCounterRegistry`/`DefaultTokenCounterRegistry`/`TokenizerDriver`/`TokenizerRegistry`）保留双轨，唯撤其死方法 `countMessages`（生产零消费：desktop `withRealFallbackCounter` 适配器与 core/node 测试断言同步收窄），全仓测试绿。
- Step 2 — phase-node-driver — blocking: yes — qa: auto：node 驱动家族化——`tiktoken/web/sentencepiece/approximation` 四计数器实现新契约并在 `register.ts` 注册（register 时携带 `driverName:"node"`）；旧 `PromptLlmInputCounter.count` 改为内部复用新计数器的适配壳（行为逐字节对拍）；`WEB_FAMILIES`/`SP_FAMILIES` 集合删除。
- Step 3 — phase-rn-driver — blocking: yes — qa: auto：rn 驱动同构——`tiktoken-family-counter`（编码名解析单源 + native-first + js 回退）、`native-family-counter`、`approximation-counter` 三件注册（register 时携带 `driverName:"rn"`）；`encoding.ts` 子路径新增 `resolveEncodingNameForModel`；桥哨兵改抛 core `TokenCountCancelledError`（桥协议/arity 零改动）；旧 `count` 改适配壳；**rn 补 cr-tok-1**——tiktoken-family-counter 对「auto 下模型自身解析不出 tiktoken 家族」的强制档置 `estimated:true`（现驱动缺失、`count-prompt-llm-input.ts:293,358` 恒 false，对齐 node 侧 :187-189 语义，见账 10）。
- Step 4 — phase-manager — blocking: yes — qa: auto：manager 编排收口——`PromptLlmInputCount.count` 切家族注册口（拼串+家族解析+L1 上移+计数器调用+counterKind 归一+取消穿透）、`countApproximate` 取代 `countHeuristicOnly`；删 `TokenizerDriver` 口、`registry.manager.ts` 与两驱动的适配壳；`heuristic-token-counter` 旧同步类退役、Step 1 并存的新契约版接班；`public/tokenizer`、`public/nmtp` 导出面更新（入口名不变；`mapVendorModelIdToTiktokenModel` 移 `public/nmtp` 再导出）。
- Step 5 — phase-service — blocking: yes — qa: auto：读口迁 `service/tokenizer`（`CurrentPromptTokens`/`PromptTokens`/`estimateAnchoredDelta`/`LastPromptUsage` 搬家，`public/tokenizer` 再导出指向更新）；`recordUsage` 收口并接 `agent-runner`；压缩触发器改注入 `resolvePromptUsage`、0.85 判定删字符串比对只认 `estimated`；`compaction-factory` 接线。
- Step 6 — phase-apps — blocking: yes — qa: auto：两端切换——mobile/desktop chat-prompt-tokens service 删驱动包直引（EncodingCache/bridge/`withRealFallbackCounter`），fallback 走 `approximation`、取消走 `cancelSessionCounts` 能力槽；mobile estimator 删自抄解析改引驱动子路径；两端 runtime 装配与类型更新、desktop 预热挪进 node 驱动 register；删 `DefaultTokenCounterRegistry` 旧名；新增守卫测试（apps 的 service 层模块图不含驱动包内部子路径，注册入口/native 子路径白名单除外）。
- Step 7 — phase-compat — blocking: yes — qa: auto：落盘兼容——`promptWholeCache` parse 加 `kind`/`estimated` 白名单（旧家族条目作废重算）；构造旧格式载荷的回归用例（含已移除家族名、旧 scope 条目、`prompt_tokens` 旧行）。
- Step 8 — phase-comments — blocking: no — qa: auto：注释与死常量清理——Kotlin `TokenizerModule.kt` llama/mistral、`TokenizerConstants.kt` 旧路径与死常量处置（不碰 @ReactMethod）、RN 驱动兜底口径注释随新文件已重写做一次 grep 复查、core tiktoken 查表注记更新；grep 脚本断言无残留。
- Step 9 — phase-device-smoke — blocking: no — qa: manual_user：真机冒烟——按硬规则从真实路径起 Metro → `adb reverse tcp:8081` → `adb install -r -d`（versionCode=1，禁 uninstall）；验证占用 chip 首帧估算→后台精确升级、侧滑切会话取消（无兜底重算卡顿）、切换模型（glm/gemini 走原生）、压缩阈值行为、实时速率条；发现桥 arity 报错立即停手升级提问。

## 测试策略

- **分层**：契约与 manager 在 `packages/core` jest（新口单元 + 现有 tokenizer 套件迁移改造）；驱动在各自包 jest（node 用真 WASM/词表资产对拍，rn 用 mock 桥 + `__test__` 注入槽——沿用现 `encodingSourceSlot`/`setEncodingSourceForTests` 形态）；apps 在各自 jest（service 层装配与守卫）；真机行为只进 Step 9 手工清单（CI 不可达）。
- **对拍锚点**：所有口径类改动（fallback 链、overhead+L2、counterKind 归一、0.85 判定）都要求「新旧实现同输入对拍、数值/标记一致」的用例锁住，防止收敛漂移。
- **守卫**：apps 不引驱动包内部子路径（模块图断言，注册入口与 `android-native-bridge`/`encoding` 白名单除外）；core/src 无 node 内置 import（沿用既有门禁）；取消穿透断言（任何层 catch 到 `TokenCountCancelledError` 必须重抛）。
- **兼容**：落盘载荷用「手工构造旧格式 JSON」做回归，不依赖真库。

### 测试用例

| 编号 | 映射 Step | 用例 |
|---|---|---|
| T-T1 | Step 1 | 注册中心语义：`registerFamily` 同家族覆盖、`forFamily` 未注册返回 null、未知家族回落 `approximation`、`getTokenizerOverride` 槽透传、`driverName` 注册携带且只读暴露（断言同值 "node"/"rn"）；无驱动时 core 默认 approximation 可用 |
| T-T2 | Step 1 | core 字符折算 approximation 对拍：`countText` 与 `ceil(text.length/3.35)` 逐值一致（3.35 口径不漂移，锁 Kotlin 互指） |
| T-T3 | Step 2 | node tiktoken 精确档：overhead+L2 与整串编码对拍差 ≤1%；两模型共享同一张编码表单例（`enc:` 单键）；模型名不被认识 → cl100k 近似且 `estimated:true`、`counterKind` 归一为 heuristic |
| T-T4 | Step 2 | node web/sp 家族：真计数路径读数与现实现对拍一致；资产加载失败 → cl100k 近似、`estimated:true`、`counterKind:"heuristic"`（不冒充家族精确）；approximation counter 单份（cl100k 优先、表建不起来才字符折算） |
| T-T5 | Step 3 | rn 路由：native 可用走原生（mock 桥断言过桥参数含编码名/家族）、桥不可用落 js-tiktoken、编码名出界（p50k 域）不冒充精确、L1 命中不过桥（桥调用计数为 0） |
| T-T6 | Step 3 | 取消穿透：桥 reject `TOKENIZER_COUNT_CANCELLED` → 计数器抛 `TokenCountCancelledError` 原样上抛；manager 层 catch 到该类型必须重抛（断言无人吞成兜底重算）；取消轮不写 L1 |
| T-T7 | Step 4 | manager 编排：L1 命中早退（计数器零调用）、miss 写回、scope/键形态与现驱动逐字节一致（`driverName` 同值不断源）；对拍断言分两组——①除 tiktoken 强制档外全档 `tokenCount/counterKind/estimated` 与现驱动产出逐值一致；②tiktoken 强制档预期变化单列：node 由 `"tiktoken"+estimated:true` 归一为 `"heuristic"+true`（estimated 不变，见账 10）、rn 经 Step 3 补 cr-tok-1 后同为 `"heuristic"+true`；`countApproximate` 与旧 `countHeuristicOnly` 同输入对拍同值 |
| T-T8 | Step 5 | service 读口：api 命中分支（KKV 值 + 锚点增量）、`preferEstimate` 估算分支、本地分支 `advanceGeneration`/`persistPendingWrites` 落盘推进、`shouldBail` 两检查点位置不变、`recordUsage` 回锚写入可被下次 resolve 读到 |
| T-T9 | Step 5 | 触发器判定：`estimated:true` 读数乘 0.85、`estimated:false` 不乘（无论 counterKind 是什么字符串值）；注入接线后与旧双判定的触发结果在全部现有用例上一致 |
| T-T10 | Step 6 | apps 守卫与等价：模块图断言 service 层不含驱动包内部子路径；mobile estimator 编码名解析与驱动实现同输入同输出（10 组模型名对拍）；desktop/mobile fallback 读数与 approximation counter 同值 |
| T-T11 | Step 7 | 落盘兼容：手工构造含 `llama` 等已移除家族名的 L1 载荷 → parse 丢弃不抛、下次重算；旧 scope 条目 miss；`prompt_tokens` 域旧行照常读出 |
| T-T12 | Step 9 | 真机清单（manual）：chip 首帧估算→精确升级、侧滑取消不卡、glm/gemini 原生路由、压缩触发、速率条；桥 arity 报错即停 |

## 风险与回滚

| # | 风险 | 缓解 | 回滚 |
|---|---|---|---|
| R1 | 契约切换（Step 4）波及面最大，漏改消费方 | Step 1-3 双轨期让新旧口并存、每步全量绿；Step 4 前跑导出面快照（core spec Step 2 先例） | revert Step 4 单提交，双轨仍在，驱动适配壳未删前可回 |
| R2 | 取消链路回归（历史事故，C3） | T-T6 穿透断言 + 桥协议零改动（C4）+ Step 9 真机侧滑项；哨兵只改类型归属不改抛出点 | revert 对应驱动 Step；桥本身不动故真机包无需重出 |
| R3 | 落盘兼容崩读（C5） | T-T11 手工旧载荷用例；parse 白名单是「丢弃」不是「抛错」，最坏退化 = 重算 | 白名单收紧/放宽为单行改动；数据侧无需迁移 |
| R4 | 性能回退：L1 上移 manager 后多一层调用、heuristic delta 改 async | L1 逻辑等价搬移（键/scope/哈希全不变，T-T7 锁）；async 化只发生在既有 async 链，字符折算本体同步算完 | 单提交 revert；`encoding-registry`/分块机制本规格未触碰 |
| R5 | 读数口径漂移引起 UI/阈值跳变 | T-T3/T-T4/T-T7/T-T9 四组对拍锁值；`estimated` 全档数值不变（rn 强制档由 Step 3 补 cr-tok-1 属谎报修复），counterKind 除 tiktoken 强制档外归一后与现驱动分布一致（变化点与预期见兼容性 2 / T-T7 组②） | 对拍用例直接定位漂移源（哪个家族哪条链），按文件粒度 revert |
| R6 | Metro 打包/依赖方向回归（rn 驱动子路径、core 引包） | Step 6 守卫测试 + mobile jest 套件（core/provider mock 不被拖炸的既有形态保留）+ Step 9 真机起包 | 子路径导出为纯新增，revert app 侧改动即可恢复旧 import |
| R7 | Kotlin 死常量处置误伤桥 | 处置范围限定非桥接文件；`@ReactMethod` 三方法 grep 断言签名不变（Step 8 qa 项） | 常量恢复为无成本单行 |

## 验收口径

- 账 1-9 全部闭环：单契约、单清单、读口入 service、字符串比对清零（显示映射的 `counterKind === "heuristic"` 属显示层既定拍板，不在清零范围）、注释一致、旧落盘安全；账 10 的缺口同步闭合（rn 补 cr-tok-1 随 Step 3、上层只认标记与 core 口归一随 Step 4/5，T-T7 锁）。
- `pnpm -r test`（core / 两驱动 / 两 app 相关套件）全绿；Step 9 真机清单过。
- 本规格不完成的（明确出界）：desktop renderer 估算器按模型解析编码、原生 overhead 闭式解耦（rn 驱动 cr2-B-10 已知耦合注释）、九家族集合再增删。
