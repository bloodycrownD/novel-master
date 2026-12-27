/**
 * 消息行的选择性更新载荷（`chat_message` UPDATE 的列子集）。
 *
 * 类型落 api/model（nm-tmp-rule §1.6）：仓储端口、消息管理器与服务面读口
 * 共用本载荷，本体住 model 让三方只引 model。
 *
 * @module api/model/message/message-changes
 */
import type { MessageContent, MessageAttachment } from "@/api/model/message/message.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";

/** 一条助手消息落成过程中会改的三样：正文、用量、服务商额外字段（流式写半截内容与收尾共用）。 */
export interface MessageStreamChanges {
    readonly content?: MessageContent;
    readonly usage?: MessageUsage;
    readonly extra?: MessageExtra;
}

/** 消息行的选择性更新：给了哪个字段就写哪个。 */
export interface MessageChanges {
    readonly content?: MessageContent;
    readonly hidden?: boolean;
    readonly attachments?: readonly MessageAttachment[] | null;
    readonly modelName?: string | null;
    /** 给了就写用量 / 耗时列；null 清空这些列。 */
    readonly usage?: MessageUsage | null;
    /** 给了就整列覆盖 `extra_json`。 */
    readonly extra?: MessageExtra;
    /** 给了就覆盖 `checkpoint_record_hash`；null 清掉检查点指针。 */
    readonly checkpointRecordHash?: string | null;
}
