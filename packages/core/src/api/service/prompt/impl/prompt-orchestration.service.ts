/**
 * 提示词编排挂载（登记表 promptOrchestration 行的类，方案行表
 * 「promptOrchestration 行补成类 PromptOrchestration：构造时完成挂载——挂到
 * prompt 行与内部行 promptTokenUsage 上，仍是每代一行、取到即挂」）。
 *
 * 装配体来自原 mountPromptOrchestration（api/factory/tokenizer/，工厂目录退役
 * 后先行内联进 promptOrchestration 行体）：R6 预览九步链与 R7 会话提示词输入
 * 组装两个编排管理器现造后，经 mountOrchestration 挂到 prompt 行实例（常驻行
 * ——挂载状态跨 install 换代保留，与原 PromptService 模块级单例一致）；会话
 * token 用量编排依赖经 mountSessionDeps 挂到内部行 promptTokenUsage 实例
 * （消费方 compactionConditions / promptUsage 行间取同一实例）。管理器自身的
 * 宿主切片（agentRun / 消息 / VFS / workplace / skills 读口）已随对象装配收进
 * 各管理器类内取值属性（拍板②），这里只做「现造 + 挂载」。行缓存保证一代只挂
 * 一次（桌面取、手机不取的口径不变）。
 *
 * @module service/prompt/impl/prompt-orchestration
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionPromptInputManager } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";

export class PromptOrchestration {
    // —— 依赖取值属性（对象装配拍板②）：条目与行在用的时候才经 CoreInternal 取 ——

    private get conn() { return CoreInternal.get("conn"); }
    private get sessions() { return CoreInternal.get("sessions"); }
    private get messages() { return CoreInternal.get("messages"); }
    private get providerModels() { return CoreInternal.get("providerModels"); }
    private get state() { return CoreInternal.get("state"); }
    private get sessionKkv() { return CoreInternal.get("sessionKkv"); }
    private get prompt() { return CoreInternal.get("prompt"); }
    private get promptTokenUsage() { return CoreInternal.get("promptTokenUsage"); }

    /** 行值对外形状与原行体返回值一致（桌面组装根取行只触挂载，不读成员）。 */
    readonly mounted = true as const;

    constructor() {
        // 装配（agentRun 组装、SkillsManager 本体读口、workplaceAt 内部直构、偏好 / repo 窄切片）
        // 已收进 SessionPromptInputManager / PromptPreviewManager 类内取值属性（对象装配拍板②）。
        const sessionPromptInput = new SessionPromptInputManager();
        const preview = new PromptPreviewManager();
        this.prompt.mountOrchestration({ preview, sessionPromptInput });
        this.promptTokenUsage.mountSessionDeps({
            // build 闭包到 manager 本体（而非服务壳）：shouldBail 判据要
            // 透传进 build 分段弃权检查点，壳签名只收 scope 装不下。
            sessionPromptInput: { build: (scope, definition, options) => sessionPromptInput.build(scope, definition, options) },
            sessions: { getSessionAgentConfig: (id) => this.sessions.getSessionAgentConfig(id) },
            providerModels: {
                getTokenCounterMode: (savedModelId) => this.providerModels.getTokenCounterMode(savedModelId),
                getContextWindow: (savedModelId) => this.providerModels.getContextWindow(savedModelId),
            },
            savedModels: new SqliteSavedModelRepository(this.conn),
            sessionKkv: this.sessionKkv,
            messages: { listBySession: (sessionId) => this.messages.listBySession(sessionId) },
            workspaceModel: { getCurrentModelId: () => this.state.getCurrentModelId() },
        });
    }
}
