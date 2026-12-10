/**
 * Default prompt assemble service（layer-exports-plan §3.2 chat 行 H1 §4-20）：
 * 方法体一行转调 `PromptAssembler.prepare` 本体——参数原样、返回原对象、
 * 已知失败沿 `Result.err` 通道不变。
 *
 * @module api/service/prompt/impl/prompt-assemble.service
 */

import { PromptAssembler } from "@/internal/domain/manager/chat/prompt-assembler.manager.js";
import type { PromptAssembleService } from "../port/prompt-assemble.port.js";

export class DefaultPromptAssembleService implements PromptAssembleService {
    async assemble(messages: Parameters<PromptAssembleService["assemble"]>[0], runtime: Parameters<PromptAssembleService["assemble"]>[1]) {
        return PromptAssembler.prepare(messages, runtime);
    }
}

/** 无状态组装单例（双端 prompt-input 服务与 agent 链共用同一 manager 本体）。 */
export const PromptAssemble: PromptAssembleService = new DefaultPromptAssembleService();
