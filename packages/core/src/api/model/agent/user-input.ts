/**
 * 用户这一轮提交的输入：正文，加上在输入框里附加的内容（文件、技能引用、批注草稿）。
 * 正文里的引用由输入框那一侧解析成附件；这里收到的附件清单已经是解析结果。
 *
 * @module api/model/agent/user-input
 */

import type {AnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";
import type {MessageAttachment} from "@/api/model/message/message-attachment.schema.js";

export type UserInputAttachment = MessageAttachment | AnnotateDraft;

export class UserInput {
    constructor(readonly text: string, readonly attachments: readonly UserInputAttachment[] = []) {}
}
