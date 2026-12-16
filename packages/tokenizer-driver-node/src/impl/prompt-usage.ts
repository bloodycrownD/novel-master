/**
 * 驱动计数用的 promptUsage 窄口持有位：原各 impl 模块级 `CoreServices.get("promptUsageService")`
 * 随驱动系统整改废除（驱动不取核心包服务登记表），改为装配方挂载时经 register 入口
 * {@link usePromptUsage} 注入一次、计数路径只读。
 *
 * 未注入时的兜底直接由 core/common 同源零件搭出（`TokenizerTextCount.count` /
 * `OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage`——core promptUsage 行
 * 的这两个方法本身就是对它们的逐字转调），行为与整改前一致；生产装配恒注入，不走兜底。
 *
 * @module tokenizer-driver-node/impl/prompt-usage
 */
import { OpenAiStyleMessageCount, TokenizerTextCount } from "@novel-master/core/common";
import type { TokenizerPromptUsage } from "@novel-master/core/driver/nmtp";

// nm-style: keep-top-let — 「装配方挂载时递进一次、计数路径只读」的持有者形态：模块级可变槽
// 由 usePromptUsage 在驱动 register 时装入，不存在更早的初始化时点（api/registry/core-container 同款）。
let injected: TokenizerPromptUsage | undefined;

/** 装配注入（desktop runtime 的 TokenizerRegistry.mount 调用点递进；进程内一次）。 */
export function usePromptUsage(value: TokenizerPromptUsage): void {
    injected = value;
}

/** 驱动计数读取口（api/registry/core-container 同款持有位形状：写入位裸函数、读取位对象方法——多个导出裸函数共用模块级槽位会判 OOP 候选）。 */
export const PromptUsage = {
    /** 计数路径读取：优先装配注入值，缺省走 core/common 同源零件兜底（行为同 core promptUsage 行）。 */
    get(): TokenizerPromptUsage {
        if (injected != null) {
            return injected;
        }
        return {
            countText: (encode, text) => TokenizerTextCount.count(encode, text),
            wrapSerializedPromptAsSystemMessage: (serialized) => OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage(serialized),
        };
    },
};
