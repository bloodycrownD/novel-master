/**
 * promptRepository 仓储实现（同层依赖整改：原「core prompt 常驻行直通」落成真仓储类，
 * 行名不变）：core PromptService 实例经取值属性现取（核心常驻行 prompt），逐成员
 * 一行转调，仓储不持单例。
 *
 * @module lib/repository/prompt/impl/prompt.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {PromptService} from '@novel-master/core/service/prompt';
import type {PromptRepositoryPort} from '../port/prompt.port';

/** promptRepository 行的仓储类：依赖经取值属性现取（核心常驻行 prompt）。 */
export class PromptRepository implements PromptRepository {
    /** core 提示词服务（核心常驻行 prompt）。 */
    private get promptCoreService(): CoreRows['promptService'] {
        return CoreServices.get('promptService');
    }

    /** 工具入参 JSON 的格子预览（core PromptService.formatToolUsePreviewJson 一行转调）。 */
    formatToolUsePreviewJson(inputJson: string): string {
        return this.promptCoreService.formatToolUsePreviewJson(inputJson);
    }

    /** 真实提示词预览九步链（R6 编排住核心管理器；AssertionError 弃权通道住管理器）。（入参/返回的契约类型不进公开出口，签名经索引透传。） */
    previewRealTurns(...args: Parameters<PromptService['previewRealTurns']>): ReturnType<PromptService['previewRealTurns']> {
        return this.promptCoreService.previewRealTurns(...args);
    }

    /** 会话提示词输入组装（R7 编排住核心管理器；弃权是空值不是异常——裁决 A）。（契约类型经索引透传。） */
    buildSessionPromptInput(...args: Parameters<PromptService['buildSessionPromptInput']>): ReturnType<PromptService['buildSessionPromptInput']> {
        return this.promptCoreService.buildSessionPromptInput(...args);
    }
}
