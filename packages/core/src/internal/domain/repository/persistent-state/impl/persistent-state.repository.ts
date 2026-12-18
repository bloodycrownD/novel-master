/**
 * Default {@link PersistentState} backed by internal KKV
 * （工作区指针存取与失效副作用挂点住 manager/persistent-state）。
 *
 * @module domain/repo/persistent-state/persistent-state.repository
 */

import { SavedModelIdFormat } from "@/api/model/provider/saved-model-id-format.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { PROMPT_TOKENS_LAST_USAGE_KEY, SESSION_KKV_DOMAIN_PROMPT_TOKENS } from "@/api/model/session-kkv/session-kkv-domains.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import type { PersistentState } from "../port/persistent-state.port.js";
import { KEY_CURRENT_AGENT_ID, KEY_CURRENT_MODEL_ID, KEY_CURRENT_PROJECT_ID, KEY_CURRENT_PROVIDER_ID, KEY_CURRENT_SESSION_ID, WORKSPACE_STATE_MODULE } from "@/internal/domain/model/kkv/workspace-state-keys.js";

const MODULE = WORKSPACE_STATE_MODULE;

const log = LogFactory.create("persistent-state.pointers");

/** 工作区指针 SSoT：`invalidatesPromptTokens` 决定 set 后是否丢弃当前会话 API 占用。 */
const STATE_KEYS = {
    currentProjectId: { key: KEY_CURRENT_PROJECT_ID, invalidatesPromptTokens: false },
    currentSessionId: { key: KEY_CURRENT_SESSION_ID, invalidatesPromptTokens: false },
    currentProviderId: { key: KEY_CURRENT_PROVIDER_ID, invalidatesPromptTokens: false },
    currentModelId: { key: KEY_CURRENT_MODEL_ID, invalidatesPromptTokens: true },
    currentAgentId: { key: KEY_CURRENT_AGENT_ID, invalidatesPromptTokens: true },
} as const;

type StateKey = keyof typeof STATE_KEYS;

export class PersistentStateRepository implements PersistentState {
    // 构造参数整改：构造清空，kkv / sessionKkv 经取值属性取登记行（行体 () => new 类()）。
    // sessionKkv 行未装配的测试代按引擎容缺读作 undefined，失效退化只清进程内热层——与原
    // 可选形参缺省口径一致。
    private get kkv() { return CoreContainer.get("kkvService"); }
    private get sessionKkv(): SessionKkvService | undefined { return CoreContainer.get("sessionKkv"); }

    getCurrentProjectId(): Promise<Result<string | undefined, AppError>> {
        return this.getPointer("currentProjectId");
    }

    setCurrentProjectId(id: string): Promise<Result<void, AppError>> {
        return this.setPointer("currentProjectId", id);
    }

    resetCurrentProjectId(): Promise<Result<void, AppError>> {
        return this.resetPointer("currentProjectId");
    }

    getCurrentSessionId(): Promise<Result<string | undefined, AppError>> {
        return this.getPointer("currentSessionId");
    }

    setCurrentSessionId(id: string): Promise<Result<void, AppError>> {
        return this.setPointer("currentSessionId", id);
    }

    resetCurrentSessionId(): Promise<Result<void, AppError>> {
        return this.resetPointer("currentSessionId");
    }

    getCurrentProviderId(): Promise<Result<string | undefined, AppError>> {
        return this.getPointer("currentProviderId");
    }

    resetCurrentProviderId(): Promise<Result<void, AppError>> {
        return this.resetPointer("currentProviderId");
    }

    getCurrentModelId(): Promise<Result<string | undefined, AppError>> {
        return this.getPointer("currentModelId");
    }

    async setCurrentModelId(id: string): Promise<Result<void, AppError>> {
        const trimmed = id.trim();
        if (trimmed.includes("/")) return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (legacy path not accepted): ${id}`, modelId: id }));
        if (!SavedModelIdFormat.isFormat(trimmed)) return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (expected UUID): ${id}`, modelId: id }));
        return this.setPointer("currentModelId", trimmed);
    }

    resetCurrentModelId(): Promise<Result<void, AppError>> {
        return this.resetPointer("currentModelId");
    }

    getCurrentAgentId(): Promise<Result<string | undefined, AppError>> {
        return this.getPointer("currentAgentId");
    }

    setCurrentAgentId(id: string): Promise<Result<void, AppError>> {
        return this.setPointer("currentAgentId", id);
    }

    /** nm-style: keep-public — PersistentState 端口方法；agent 删除链单点消费。 */
    resetCurrentAgentId(): Promise<Result<void, AppError>> {
        return this.resetPointer("currentAgentId");
    }

    /** `KKV_NOT_FOUND` 归一为 `undefined`，其余 KKV 失败经 `Result.err` 原样接力。 */
    private async getPointer(name: StateKey): Promise<Result<string | undefined, AppError>> {
        const raw = await this.kkv.get(MODULE, STATE_KEYS[name].key);
        if (!raw.ok && !AppErrorOps.is(raw.error, "KKV_NOT_FOUND")) return Result.err(raw.error);
        return Result.ok(raw.ok ? raw.value : undefined);
    }

    /**
   * 写指针；配置标记 `invalidatesPromptTokens` 时丢弃当前会话陈旧的 API 占用。
   *
   * 双删（进程内热层 + session KKV 行）：只清热层的话，重启后 KKV 里的
   * 旧模型占用会被读回，按 api 口径参与阈值判定（跳掉 heuristic 安全系数）。
   */
    private async setPointer(name: StateKey, value: string): Promise<Result<void, AppError>> {
        const saved = await this.kkv.set(MODULE, STATE_KEYS[name].key, value);
        if (!saved.ok) { return Result.err(saved.error); }
        if (!STATE_KEYS[name].invalidatesPromptTokens) return Result.ok(undefined);
        const sessionId = await this.getPointer("currentSessionId");
        if (!sessionId.ok) return Result.err(sessionId.error);
        if (sessionId.value != null) {
            // 失效双删（SessionApiPromptTokenEntry.invalidate 口径逐字内联——repo 不引
            // repo:tokenizer 的读口，进程内热层经 manager 行 sessionApiPromptTokenCache 取，
            // 类型经常驻行推断）：热层同步清；KKV 行删除失败吞错记 warn（失效是
            // best-effort，残留行靠下一次 completed run 覆盖或会话删除整表清兜底）。
            CoreContainer.get("sessionApiPromptTokenCache").invalidate(sessionId.value);
            if (this.sessionKkv != null) {
                try {
                    const deleted = await this.sessionKkv.delete(sessionId.value, SESSION_KKV_DOMAIN_PROMPT_TOKENS, PROMPT_TOKENS_LAST_USAGE_KEY);
                    if (!deleted.ok) {
                        log.warn(`KKV 删除失败（session=${sessionId.value}）`, { error: deleted.error });
                    }
                } catch (error) {
                    log.warn(`KKV 删除失败（session=${sessionId.value}）`, { error });
                }
            }
        }
        return Result.ok(undefined);
    }

    private async resetPointer(name: StateKey): Promise<Result<void, AppError>> {
        const deleted = await this.kkv.delete(MODULE, STATE_KEYS[name].key);
        return deleted.ok || AppErrorOps.is(deleted.error, "KKV_NOT_FOUND") ? Result.ok(undefined) : Result.err(deleted.error);
    }
}
