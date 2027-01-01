/**
 * Agent run resolve helper for mobile and desktop runtimes.
 *
 * @module domain/manager/agent/agent-resolve
 */

import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ErrorKey } from "@/api/common/errors/error-codes.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Session } from "@/api/model/session/session.js";

/**
 * run 解析链的已知失败集合（AGENT_NOT_CONFIGURED / AGENT_NOT_FOUND /
 * AGENT_MODEL_NOT_SET）。
 *
 * R16 归一进核心：真源随本管理器下沉，`api/service/agent` 出口与
 * 应用层拼会话智能体标签的「智能体已删除」 归一判定都从这一份取。
 *
 * 形态收 namespace（对象装配守卫①不许模块级导出实例，`export const X = new Set`
 * 即红）：集合本体退到模块私有了，出口只留消费面用到的 has 读口——消费方
 * （会话 meta 归一判定）只调 has，Set 的其余成员从来没人用。
 */
const AGENT_RUN_RESOLVE_KEY_SET: ReadonlySet<ErrorKey> = new Set<ErrorKey>(["AGENT_NOT_CONFIGURED", "AGENT_NOT_FOUND", "AGENT_MODEL_NOT_SET"]);

/** run 解析链已知失败的归一判定读口（命名空间对象字面量，装配守卫放行形态）。 */
export const AGENT_RUN_RESOLVE_KEYS = {
    has(key: ErrorKey): boolean {
        return AGENT_RUN_RESOLVE_KEY_SET.has(key);
    },
} as const;

/**
 * Agent run 共享的 resolve 语义集合（mobile / desktop runtime 共用，登记内部行
 * agentResolveManager）：依赖经类内取值属性取，无内存状态。
 */
export class AgentResolveManager extends BaseManager {
    protected readonly row = "agentResolveManager";

    /** 当代 state 行（getCurrentAgentId / getCurrentModelId 两读口切片，PersistentState 结构满足）。 */
    private get persistentStateRepository() { return this.container.get("persistentStateRepository"); }

    /** 两层清单窄切片（agentManager 行：项目层覆盖全局）。 */
    private get agentManager() { return this.container.get("agentManager"); }

    /** 会话当前模型读口（modelManager 行：queryBySession 唯一实现所在）。 */
    private get modelManager() { return this.container.get("modelManager"); }

    /** Resolves current agent id from state or registry fallback；state 读取失败沿 `Result.err` 回传。projectId 缺省时回落链只看全局层（无项目上下文的视图）。 */
    async resolveCurrentId(projectId?: string): Promise<Result<string | undefined, AppError>> {
        const fromState = await this.persistentStateRepository.getCurrentAgentId();
        if (!fromState.ok) {
            return Result.err(fromState.error);
        }
        if (fromState.value != null && fromState.value !== "") {
            return Result.ok(fromState.value);
        }
        // 没配指针就是默认的 general：先看项目层，项目层没有再看全局层。
        const fromProject = await this.agentManager.queryAgentFromProject(projectId ?? "", GENERAL_AGENT_ID);
        if (!fromProject.ok) {
            return Result.err(fromProject.error);
        }
        if (fromProject.value != null) {
            return Result.ok(GENERAL_AGENT_ID);
        }
        const fromGlobal = await this.agentManager.queryAgentFromGlobal(GENERAL_AGENT_ID);
        if (!fromGlobal.ok) {
            return Result.err(fromGlobal.error);
        }
        return Result.ok(fromGlobal.value != null ? GENERAL_AGENT_ID : undefined);
    }

    /** Loads agent definition for the current agent pointer；未配置/找不到 agent 沿 `Result.err` 回传（repository 未知异常仍走 throw 通道）。带 projectId 时项目层定义优先于全局层同名身份。 */
    // nm-style: keep-public — resolve 语义族成员（resolveCurrentId / resolveCurrentDefinition / resolveApplicationModelIdForRun 同族）：api 门面（agent-parts.service，mobile agents.service 经其消费），是多消费方的跨层单一入口。
    async resolveCurrentDefinition(projectId?: string): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        const resolvedId = await this.resolveCurrentId(projectId);
        if (!resolvedId.ok) {
            return Result.err(resolvedId.error);
        }
        const agentId = resolvedId.value;
        if (agentId == null || agentId === "") {
            return Result.err(new AppError("AGENT_NOT_CONFIGURED"));
        }
        const definition = await this.agentManager.queryMergedById(projectId, agentId);
        if (!definition.ok) {
            return Result.err(definition.error);
        }
        return Result.ok({ agentId, definition: definition.value });
    }

    /**
     * 解析本次运行的模型：会话上生效的模型（智能体定义 pin 的优先，会话记录的兜底）加上工作区当前模型。
     * `workspaceModelId` 只给下游压缩评估透传，不参与 `savedModelId` 的解析优先级。
     * 五期门⑦：state / model 的 `Result` 失败与「模型未设置」沿 `Result.err` 回传，由 turn loop（mapResolveError）收口。
     */
    // nm-style: keep-public — 一轮运行的前奏（agentTurnManager）是唯一调用方，失败在那里喂统一收口漏斗；两个管理器（state、model）的取值在这里汇成一个结果，属 resolve 语义族成员。
    async resolveApplicationModelIdForRun(session: Session): Promise<Result<ResolvedRunModelIds, AppError>> {
        const currentModel = await this.persistentStateRepository.getCurrentModelId();
        if (!currentModel.ok) {
            return Result.err(currentModel.error);
        }
        const model = await this.modelManager.queryBySession(session);
        if (!model.ok) {
            return Result.err(model.error);
        }
        if (model.value.id === "") {
            return Result.err(new AppError("AGENT_MODEL_NOT_SET"));
        }
        return Result.ok({ savedModelId: model.value.id, workspaceModelId: currentModel.value ?? "" });
    }

}

/** {@link AgentResolveManager.resolveApplicationModelIdForRun} 的解析结果：savedModelId 参与请求，workspaceModelId 供压缩评估透传。 */
type ResolvedRunModelIds = { savedModelId: string; workspaceModelId: string };
