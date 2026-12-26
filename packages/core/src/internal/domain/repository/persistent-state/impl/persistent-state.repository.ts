/**
 * Default {@link PersistentState} backed by internal KKV（工作区指针存取）。
 *
 * @module domain/repo/persistent-state/persistent-state.repository
 */

import { ModelIdFormat } from "@/api/model/provider/model-id-format.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { PersistentState } from "../port/persistent-state.port.js";
import { KEY_CURRENT_AGENT_ID, KEY_CURRENT_MODEL_ID, KEY_CURRENT_PROJECT_ID, KEY_CURRENT_PROVIDER_ID, KEY_CURRENT_SESSION_ID, WORKSPACE_STATE_MODULE } from "@/internal/domain/model/kkv/workspace-state-keys.js";

const MODULE = WORKSPACE_STATE_MODULE;

/** 工作区指针 SSoT。 */
const STATE_KEYS = {
    currentProjectId: { key: KEY_CURRENT_PROJECT_ID },
    currentSessionId: { key: KEY_CURRENT_SESSION_ID },
    currentProviderId: { key: KEY_CURRENT_PROVIDER_ID },
    currentModelId: { key: KEY_CURRENT_MODEL_ID },
    currentAgentId: { key: KEY_CURRENT_AGENT_ID },
} as const;

type StateKey = keyof typeof STATE_KEYS;

export class PersistentStateRepository implements PersistentState {
    // 构造参数整改：构造清空，kkv 经取值属性取登记行（行体 () => new 类()）。
    private get kkv() { return CoreContainer.get("kkvService"); }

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
        if (trimmed.includes("/")) return Result.err(new AppError("PROVIDER_INVALID_MODEL_ID", { detail: `Invalid saved model id (legacy path not accepted): ${id}`, modelId: id }));
        if (!ModelIdFormat.isFormat(trimmed)) return Result.err(new AppError("PROVIDER_INVALID_MODEL_ID", { detail: `Invalid saved model id (expected UUID): ${id}`, modelId: id }));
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

    /** `KKV_NOT_FOUND` 归一为 `undefined`，其余 KKV 失败经 `Result.err` 原样接力。 */
    private async getPointer(name: StateKey): Promise<Result<string | undefined, AppError>> {
        const raw = await this.kkv.get(MODULE, STATE_KEYS[name].key);
        if (!raw.ok && !AppErrorOps.is(raw.error, "KKV_NOT_FOUND")) return Result.err(raw.error);
        return Result.ok(raw.ok ? raw.value : undefined);
    }

    private async setPointer(name: StateKey, value: string): Promise<Result<void, AppError>> {
        const saved = await this.kkv.set(MODULE, STATE_KEYS[name].key, value);
        if (!saved.ok) { return Result.err(saved.error); }
        return Result.ok(undefined);
    }

    private async resetPointer(name: StateKey): Promise<Result<void, AppError>> {
        const deleted = await this.kkv.delete(MODULE, STATE_KEYS[name].key);
        return deleted.ok || AppErrorOps.is(deleted.error, "KKV_NOT_FOUND") ? Result.ok(undefined) : Result.err(deleted.error);
    }
}
