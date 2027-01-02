/**
 * 异步 hydrate + wrap 用户消息附件；LLM / 预览 / token 的唯一拼装入口。
 *
 * 按可见序共享「已出现路径」：常驻前缀 S0 → 附件（跨消息抢单）。文本附件非首次 → alreadyReferenced 短提示。
 * `seenPaths` 是常驻前缀 path 集合 S0，只有真正全文注入提示词的路径才有资格抑制附件的全文。
 * 技能引用走 `skill:{name}` 命名空间 seen：首次注入 SKILL.md 全文（不进 session file_cache，直接读 SkillService）；
 * 不存在时给一行提示且不写 seen（技能后续创建可自愈重附全文）。
 * 增量统一成 `<action name="userAttach|skillAttach|annotate">` + JSON（行号正文；无 mtime/createdAt）。
 * `runtime.extraInfo`（来自 agent 配置 customAttach）非空时，仅对本次请求里最新一条非隐藏 user 输入消息生效——
 * wrap 阶段在 `</user-ops>` 后注入 `<extra-info>` 纯文本块；历史 user 消息不再注入。
 *
 * @module domain/manager/chat/prompt-assembler
 */

import {CoreContainer} from "@/api/registry/core-container.js";
import {AttachmentScanner} from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import {promptPathSeen} from "../../component/chat/attachment/prompt-path-seen-tracker.js";
import {ChatMessageClassifier} from "../../component/message/chat-message.classifier.js";
import type {NovelMasterChatMessage} from "@/api/model/message/message.js";
import {AttachmentBudgetTracker} from "../../component/chat/attachment/attachment-budget.tracker.js";
import {type AttachmentHydratorRound, type AttachmentHydratorRuntime} from "./attachment-hydrator.manager.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";

/** 与 `domain/tool/builtin/skill-tool.ts` 注册名同字符串（方向 B 扫描用）。 */
const SKILL_TOOL_NAME = "skill";

/** {@link PromptAssembler.prepare} 运行时依赖与可选初始 seen。 */
export interface PrepareUserMessagesForPromptRuntime extends AttachmentHydratorRuntime {
    /**
     * 常驻前缀 path 集合 S0（已或未规范化均可）；prepare 内再规范化后写入 seen。
     * 通常来自 `assembleWorkplaceDisplay().prefixPaths`。
     *
     * v1.5.30 起**只收 `status === "full"` 的条目**（assemble 侧已收窄）——只有真正
     * 全文注入提示词的路径才有资格抑制 attach 的全文。
     */
    readonly seenPaths?: readonly string[];
    /** 宏展开（如 `{{$workplace...}}`）评估规则用的会话工作区根。 */
    readonly workplaceRootPath?: string;
    /** 宏展开所需的当前时间（默认取 new Date()）。 */
    readonly now?: Date;
    /** 回合快照的 `{{$filetree}}` 预渲染结果；传入时优先于实时渲染。 */
    readonly filetree?: string;
}

/**
 * 用户消息附件拼装入口（原 PromptAssembler 静态对象补成类，登记内部行 promptAssembler）。
 *
 * 宏展开失败（`PROMPT_INVALID_MACRO`）走返回值通道，由调用方接力决定
 * （错误通道迁移四期门：throw x.error 清零）——prepare 不再原样上抛。
 */
export class PromptAssembler {
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get dynamicMacrosExpansion() { return CoreContainer.get("dynamicMacrosExpansion"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get attachmentHydrator() { return CoreContainer.get("attachmentHydrator"); }

    /** `referencedSkills` 由本方法填：本轮消息里引用到的技能名，供 skill 工具判断「全文已注入」。 */
    async prepare(messages: readonly NovelMasterChatMessage[], runtime: PrepareUserMessagesForPromptRuntime, referencedSkills: Set<string>): Promise<Result<NovelMasterChatMessage[], AppError>> {
        const seen = promptPathSeen.createSet(runtime.seenPaths);
        const attachBudget = new AttachmentBudgetTracker();
        // 可见历史里 assistant 已通过 skill 工具 load 过的技能预填 seen：
        // load 的全文以 tool_result 留在可见历史，后续 `$` 引用走短提示。
        for (const message of messages) {
            if (message.role !== "assistant" || message.hidden) { continue; }
            for (const block of message.content) {
                if (block.type !== "tool_use" || block.name !== SKILL_TOOL_NAME) { continue; }
                if (block.input?.action === "load" && typeof block.input?.name === "string" && block.input.name !== "") {
                    seen.add(AttachmentScanner.skillKey(block.input.name));
                }
            }
        }
        // customAttach 宏每轮展开一次，同一轮所有 user 消息复用同一份文本。
        const extraInfoRaw = runtime.extraInfo;
        const hasExtraInfo = typeof extraInfoRaw === "string" && extraInfoRaw.trim().length > 0;
        const macroContext = {now: runtime.now, workplaceRootPath: runtime.workplaceRootPath, filetree: runtime.filetree};
        const extraInfoResolved = hasExtraInfo ? await this.dynamicMacrosExpansion.expand(extraInfoRaw, macroContext) : undefined;
        if (extraInfoResolved !== undefined && !extraInfoResolved.ok) {
            return Result.err(extraInfoResolved.error);
        }
        const resolvedRuntime = extraInfoResolved === undefined ? runtime : {...runtime, extraInfo: extraInfoResolved.value};
        // extra info 只对最新一条非隐藏 user 输入消息生效。
        let latestUserInputIndex = -1;
        for (let i = messages.length - 1; i >= 0; i--) {
            const message = messages[i]!;
            if (message.role === "user" && !message.hidden && ChatMessageClassifier.isUserInput(message)) {
                latestUserInputIndex = i;
                break;
            }
        }
        const hydrator = this.attachmentHydrator;
        const round: AttachmentHydratorRound = {runtime: resolvedRuntime, seen, budget: attachBudget, referencedSkills, skillSnapshot: null};

        const out: NovelMasterChatMessage[] = [];
        for (let i = 0; i < messages.length; i++) {
            const message = messages[i]!;
            if (message.role !== "user") {
                out.push(message);
                continue;
            }
            // tool_result 等非用户输入的 user 消息直接透传；wrap 会拍平 block 导致 tool 配对错误。
            if (!ChatMessageClassifier.isUserInput(message)) {
                out.push(message);
                continue;
            }
            out.push(await hydrator.hydrateMessage(message, i === latestUserInputIndex, round));
        }
        return Result.ok(out);
    }
}

