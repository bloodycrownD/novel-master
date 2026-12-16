/**
 * 提示词编排挂载（登记表 promptOrchestration 行的类，方案行表
 * 「promptOrchestration 行补成类 PromptOrchestration：构造时完成挂载——挂到
 * prompt 行与内部行 promptTokenUsage 上，仍是每代一行、取到即挂」）。
 *
 * 装配体来自原 mountPromptOrchestration（api/factory/tokenizer/，工厂目录退役
 * 后先行内联进 promptOrchestration 行体）：R7 会话提示词输入组装的会话 token
 * 用量编排依赖经 mountSessionDeps 挂到内部行 promptTokenUsage 实例（消费方
 * compactionConditions / promptUsage 行间取同一实例）。R6 预览九步链与 R7
 * 组装两个编排管理器本就住内部行（promptPreviewManager / sessionPromptInputManager，
 * 行缓存同代一份），prompt 行的两个编排成员改类内取值属性直取——「挂到 prompt 行」
 * 的装配步骤随之退役（服务层边界守卫④：服务调另一服务的挂载接缝清偿，2026-12-12）。
 * 管理器自身的宿主切片（agentRun / 消息 / VFS / workplace / skills 读口）已随对象
 * 装配收进各管理器类内取值属性（拍板②），这里只做「挂载」。行缓存保证一代只挂
 * 一次（桌面取、手机不取的口径不变）。
 *
 * @module service/prompt/impl/prompt-orchestration
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";

export class PromptOrchestration {
    // —— 依赖取值属性（对象装配拍板②）：条目与行在用的时候才经 CoreContainer 取 ——

    private get sessions() { return CoreContainer.get("sessionRuntimeService"); }
    private get messages() { return CoreContainer.get("messageRuntimeService"); }
    // nm-style: keep-local — 跨域读口改打管理器行（服务层边界守卫④清偿：providerModels 行是服务形态，providerModelManager 行是管理器形态，读口签名一致）。
    private get providerModelManager(): ProviderModelManager { return CoreContainer.get("providerModelManager"); }
    // nm-style: keep-local — 工作区模型指针改打仓储行（同上清偿：state 行是服务形态，persistentState 行是仓储读口，getCurrentModelId 签名一致）。不写显式类型标注：类型经行表推断为仓储读口 PersistentState——service-no-storage ① 禁 api/service 引 internal/domain/repository 类型（type-only 同算），服务层边界守卫①禁跨域互引，仓储读口两侧都放行。
    private get persistentState() { return CoreContainer.get("persistentStateRepository"); }
    private get promptTokenUsage() { return CoreContainer.get("promptUsageManager"); }

    /** 行值对外形状与原行体返回值一致（桌面组装根取行只触挂载，不读成员）。 */
    readonly mounted = true as const;

    constructor() {
        // 两个编排管理器住内部行（sessionPromptInputManager / promptPreviewManager，行缓存
        // 同代一份）；装配（agentRun 组装、SkillsManager 本体读口、workplaceManager 内部行、
        // 偏好 / repo 窄切片）已收进各类内取值属性（对象装配拍板②）。prompt 行的 R6/R7
        // 编排成员改类内取值属性直取这两行，不再经 mountOrchestration 挂载。
        const sessionPromptInput = CoreContainer.get("sessionPromptInputManager");
        this.promptTokenUsage.mountSessionDeps({
            // build 闭包到 manager 本体（而非服务壳）：shouldBail 判据要
            // 透传进 build 分段弃权检查点，壳签名只收 scope 装不下。
            sessionPromptInput: { build: (scope, definition, options) => sessionPromptInput.build(scope, definition, options) },
            sessions: { getSessionAgentConfig: (id) => this.sessions.getSessionAgentConfig(id) },
            providerModels: {
                getTokenCounterMode: (savedModelId) => this.providerModelManager.getTokenCounterMode(savedModelId),
                getContextWindow: (savedModelId) => this.providerModelManager.getContextWindow(savedModelId),
            },
            // savedModels 不在挂载清单：已保存模型仓储由用量管理器自己经内部行 repos 现取
            //（同 promptPreviewManager 口径），服务不再造仓储。sessionKkv 同款：用量管理器
            // 经内部行 sessionKkv 自取，挂载清单不再收。
            messages: { listBySession: (sessionId) => this.messages.listBySession(sessionId) },
            workspaceModel: { getCurrentModelId: () => this.persistentState.getCurrentModelId() },
        });
    }
}
