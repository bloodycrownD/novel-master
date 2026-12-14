/**
 * Default prompt assemble service（layer-exports-plan §3.2 chat 行 H1 §4-20）：
 * 方法体一行转调内部行 promptAssembler 的 `prepare` 本体（PromptAssembler 随
 * 对象装配补成类，装配本体在管理器类内取值属性）——参数原样、返回原对象、
 * 已知失败沿 `Result.err` 通道不变；模块级单例 PromptAssemble 已删，实例经
 * 登记表 promptAssemble 行取（常驻行，无状态纯转调与原进程级单例一致）。
 *
 * @module api/service/prompt/impl/prompt-assemble.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { PromptAssembleService } from "../port/prompt-assemble.port.js";

export class DefaultPromptAssembleService implements PromptAssembleService {
    async assemble(messages: Parameters<PromptAssembleService["assemble"]>[0], runtime: Parameters<PromptAssembleService["assemble"]>[1]) {
        return CoreContainer.get("promptAssembler").prepare(messages, runtime);
    }
}

