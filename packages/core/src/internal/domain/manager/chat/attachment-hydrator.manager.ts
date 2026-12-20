/**
 * 用户消息附件 hydrate 领域服务。
 *
 * `seen`、`workplaceSeen`、`AttachmentBudgetTracker`、技能名解析器是整轮 prepare 共享的可变状态；
 * 因此这里用对象持有状态，而不是继续堆一排把同一组参数传来传去的自由函数。
 */

import type { WorkplaceDisplayStatus } from "@/api/model/workplace/workplace.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { FileCache } from "@/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import { WorkplaceDisplay } from "@/internal/domain/component/workplace/workplace-file-block-formatter.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { VfsPathScopePolicy, type VfsPathPrefixes } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";

/** hydrate 链的 VFS 读窄切片。 */
type HydratorVfs = Pick<VfsManager, "ls" | "read">;
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import type { EffectiveSkill } from "@/api/model/skills/effective-skill.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { SkillQueryParams } from "@/api/model/skills/skill.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** hydrate 链消费的技能读窄切片（SkillService 两读口；接口本体在 service/skills/port）。 */
export interface HydratorSkillServiceSlice {
    queryValidSkillByProjectId(projectId: string): Promise<Result<EffectiveSkill[], AppError>>;
    queryByParams(params: SkillQueryParams): InFlightRequest<import("@/api/model/skills/skill.js").Skill[]>;
}
import { Guards } from "@/api/common/util/guards.js";

import { MessageBodyText } from "@/internal/domain/component/chat/message-body-text-formatter.js";
import { TextBlocks } from "@/api/model/chat/text-blocks.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import { AttachmentBudgetTracker, BINARY_ATTACH_NOTE, OVERSIZED_ATTACH_NOTE } from "../../component/chat/attachment/attachment-budget.tracker.js";
import { AttachmentXmlCodec } from "../../component/chat/attachment/attachment-xml-codec.js";
import { UserVfsActionXmlCodec } from "@/internal/domain/component/vfs/user-vfs-action-xml.codec.js";
import { promptPathSeen } from "../../component/chat/attachment/prompt-path-seen-tracker.js";
import { AttachmentScanner } from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import { DirAttachTreeFormatter } from "../../component/chat/attachment/dir-attach-tree.formatter.js";
import { UserMessageFormatter } from "../../component/chat/prompt/user-message-formatter.js";

/** hydrate 所需的最小运行时依赖。 */
export interface AttachmentHydratorRuntime {
    readonly sessionId: string;
    readonly sessionKkv: SessionKkvService;
    readonly vfs: HydratorVfs;
    /** 智能体链传会话可见前缀：越界的附件按读失败 / 空清单处理；不传不限制。 */
    readonly allowedPaths?: VfsPathPrefixes;
    readonly extraInfo?: string;
    readonly skills?: HydratorSkillServiceSlice;
    readonly projectId?: string;
    /** 规则评估用的会话工作区根；缺省时 workplace 附件回落 full。 */
    readonly workplaceRootPath?: string;
}

/** skillAttach 不存在 / 读盘竞态失败时的一行提示。 */
const SKILL_ATTACH_MISSING_NOTE = "技能不存在或已删除";

async function resolveWorkplaceStatus(path: string, runtime: AttachmentHydratorRuntime): Promise<WorkplaceDisplayStatus> {
    if (runtime.workplaceRootPath != null) {
        const evaluated = await CoreContainer.get("workplaceManager").evaluateRuleView(runtime.workplaceRootPath);
        if (evaluated.ok) {
            const display = evaluated.value.displayByPath.get(path);
            // 旧快照只收非 hidden 条目；未命中或 hidden 回落 full 保持行为一致。
            return display == null || display === "hidden" ? "full" : display;
        }
    }
    return "full";
}

function resolveAttachFileStatus(path: string, type: MessageAttachment["type"]): WorkplaceDisplayStatus {
    if (type === "image" || Guards.isBinaryFilePath(path)) { return "filename"; }
    return "full";
}

function isBinaryOrImageAttach(attachment: MessageAttachment): boolean {
    if (attachment.type === "image" || attachment.type === "dir") { return attachment.type === "image"; }
    const path = attachment.path ?? "";
    return Guards.isBinaryFilePath(path);
}

/** {@link fileRefAction} 入参：来源/路径/展示档与正文，可选字段为正文口径开关（原 FileRefActionOpts 展平）。 */
type FileRefActionParams = {
    /** 附件来源：workplace → workplaceChange，attach → userAttach。 */
    readonly source: "attach" | "workplace";
    /** 会话内逻辑路径（XML path 字段）。 */
    readonly logicalPath: string;
    /** 展示档（full / filename 等，透传进 XML display）。 */
    readonly display: WorkplaceDisplayStatus;
    /** 原始正文（未经行号重排的明文或已渲染正文）。 */
    readonly rawContent: string;
    /** 替代正文（二进制占位文案等）：非空时直接作正文，跳过渲染。 */
    readonly noteText?: string;
    /** 正文已渲染（legacy `<file>` 外壳剥出的行号正文）：跳过重排。 */
    readonly bodyIsRendered?: boolean;
    /** 超预算降级：正文换 OVERSIZED_ATTACH_NOTE 且压到 filename 档。 */
    readonly oversized?: boolean;
};

/**
 * 文件附件的唯一 action XML 出口：正文口径（行号正文 / 二进制文案 / 超限降级）
 * 全部集中于此，避免各分支各写一份 `buildFileRefActionXml` 走形。
 */
function fileRefAction(p: FileRefActionParams): string {
    const action = p.source === "workplace" ? ("workplaceChange" as const) : ("userAttach" as const);
    if (p.noteText != null) {
        return AttachmentXmlCodec.encodeFileRef({ action, path: p.logicalPath, content: p.noteText, display: p.display });
    }
    if (p.oversized === true) {
        return AttachmentXmlCodec.encodeFileRef({
            action,
            path: p.logicalPath,
            content: OVERSIZED_ATTACH_NOTE,
            display: "filename",
        });
    }
    const lineBody = p.bodyIsRendered === true ? p.rawContent : WorkplaceDisplay.renderFileBlockBody({ logicalPath: p.logicalPath, display: p.display, content: p.rawContent });
    return AttachmentXmlCodec.encodeFileRef({ action, path: p.logicalPath, content: lineBody, display: p.display });
}

function isOversizedAttach(attachment: MessageAttachment, plainLength: number, budget: AttachmentBudgetTracker): boolean {
    if (attachment.source === "workplace") { return false; }
    if (isBinaryOrImageAttach(attachment)) { return false; }
    return !budget.tryConsume(plainLength);
}

/** attach 源 `filename` 档的正文占位文案；workplace 源保留目录规则的 `1|basename`。 */
function attachBinaryNote(attachment: MessageAttachment, status: WorkplaceDisplayStatus): string | undefined {
    if (attachment.source === "workplace") { return undefined; }
    return status === "filename" ? BINARY_ATTACH_NOTE : undefined;
}

/** 旧 `<file>` / `<dir>` 外壳只剥一层；返回内层正文与是否命中。 */
function unwrapLegacyBody(content: string, tag: "file" | "dir"): { body: string; wrapped: boolean } {
    const trimmed = content.trim();
    if (!trimmed.startsWith(`<${tag} `) || !trimmed.endsWith(`</${tag}>`)) { return { body: trimmed, wrapped: false }; }
    const firstNl = trimmed.indexOf("\n");
    const lastNl = trimmed.lastIndexOf("\n");
    if (firstNl >= 0 && lastNl > firstNl) { return { body: trimmed.slice(firstNl + 1, lastNl), wrapped: true }; }
    const body = trimmed.replace(new RegExp(`^<${tag}\\b[^>]*>\\s*`, "i"), "").replace(new RegExp(`\\s*</${tag}>\\s*$`, "i"), "");
    return { body, wrapped: true };
}

/** skillAttach 不存在提示行 XML（不写 seen：技能后续创建可自愈重附全文）。 */
function buildSkillAttachMissingXml(name: string): string {
    return UserVfsActionXmlCodec.build("skillAttach", { name, missing: true, note: SKILL_ATTACH_MISSING_NOTE });
}

/** 一轮 prepare 独占的附件 hydrate 运行上下文（构造参数整改：原构造参数收成 hydrateMessage 的方法参数，AttachmentHydrator 登记内部行 attachmentHydrator——类本体无状态）。 */
export interface AttachmentHydratorRound {
    /** hydrate 运行时依赖与每 run 数据（sessionId / sessionKkv / vfs / extraInfo / skills / projectId）。 */
    readonly runtime: AttachmentHydratorRuntime;
    /** attach 去重 seen（S0 对齐的 full 档集合，prepare 每轮新建）。 */
    readonly seen: Set<string>;
    /** workplace 省略判定集合（全量可见档，prepare 每轮新建）。 */
    readonly workplaceSeen: Set<string>;
    /** attach 正文预算（prepare 每轮新建）。 */
    readonly budget: AttachmentBudgetTracker;
    /** 生效技能清单快照（惰性一次；双名归一的数据源）。 */
    skillSnapshot: Promise<readonly EffectiveSkill[]> | null;
}

/** 一轮 prepare 独占的附件 hydrate 状态。 */
export class AttachmentHydrator {
    /** 对单条非 hidden 用户输入消息做附件 hydrate 与 wrap。 */
    /** nm-style: keep-local — 单条消息管线，状态全部来自 round 参数。 */
    async hydrateMessage(message: ChatMessageData, isLatestUser: boolean, round: AttachmentHydratorRound): Promise<ChatMessageData> {
        if (message.hidden) { return message; }
        const effectiveExtraInfo = isLatestUser ? round.runtime.extraInfo : undefined;
        const attachments = message.attachments ?? [];
        const hasExtraInfo = typeof effectiveExtraInfo === "string" && effectiveExtraInfo.trim().length > 0;
        if (attachments.length === 0 && !hasExtraInfo) { return message; }

        const hydrated = [...attachments];
        // 单条内固定 attach → workplace；保持落库数组序，只改各自内容。
        for (let i = 0; i < attachments.length; i++) {
            const attachment = attachments[i]!;
            if (attachment.source === "attach") { hydrated[i] = await this.hydrateAttach(attachment, round); }
        }
        for (let i = 0; i < attachments.length; i++) {
            const attachment = attachments[i]!;
            if (attachment.source !== "workplace") { continue; }
            const rawPath = attachment.path;
            if (rawPath == null || rawPath === "") { continue; }
            const logicalPath = promptPathSeen.tryNormalize(rawPath);
            if (logicalPath == null) { continue; }
            if (round.seen.has(logicalPath) || round.workplaceSeen.has(logicalPath)) {
                hydrated[i] = { ...attachment, path: logicalPath, action: "workplaceChange", content: "" };
                continue;
            }
            round.seen.add(logicalPath);
            hydrated[i] = await this.hydrateFileFull({ ...attachment, path: logicalPath }, logicalPath, round);
        }

        const plainText = MessageBodyText.fromBlocks(message.content.blocks);
        return {
            ...message,
            content: TextBlocks.of(UserMessageFormatter.wrapForLlm(plainText, hydrated, effectiveExtraInfo)),
            attachments: hydrated,
        };
    }

    /** attach 源：目录每次树；文本首次全文 / 其后短提示；image/binary 不套短提示仍计 seen。 */
    /** nm-style: keep-local — attach 分派阶段，分支共享本对象的 seen/budget。 */
    private async hydrateAttach(attachment: MessageAttachment, round: AttachmentHydratorRound): Promise<MessageAttachment> {
        if (attachment.action === "skillAttach") { return this.hydrateSkill(attachment, round); }
        const rawPath = attachment.path;
        if (rawPath == null || rawPath === "") { return attachment; }
        const logicalPath = promptPathSeen.tryNormalize(rawPath);
        if (logicalPath == null) { return attachment; }

        if (attachment.type === "dir") {
            let out: MessageAttachment;
            if (attachment.content != null) {
                if (attachment.content.includes("<action ")) {
                    out = { ...attachment, path: logicalPath, action: attachment.action ?? "userAttach" };
                } else {
                    const { body } = unwrapLegacyBody(attachment.content, "dir");
                    out = {
                        ...attachment,
                        path: logicalPath,
                        action: "userAttach",
                        content: AttachmentXmlCodec.encodeDirTree(logicalPath, body),
                    };
                }
            } else {
                // 目录树取数在管理器侧完成（render 只收已取到的条目）：list Err（目录
                // 不存在）按空清单传入，渲染仍输出根行，便于 prompt 侧感知路径。
                const root = DirAttachTreeFormatter.normalizeRoot(logicalPath);
                const scoped = VfsPathScopePolicy.check(root, "read", round.runtime.allowedPaths);
                const listed = scoped.ok ? await round.runtime.vfs.ls(scoped.value) : null;
                const entries = listed?.ok ? VfsPathScopePolicy.filterEntries(listed.value, round.runtime.allowedPaths) : [];
                const tree = DirAttachTreeFormatter.render({rootDir: root, entries});
                out = {
                    ...attachment,
                    path: logicalPath,
                    action: "userAttach",
                    content: AttachmentXmlCodec.encodeDirTree(logicalPath, tree),
                };
            }
            round.seen.add(logicalPath);
            return out;
        }

        const alreadySeen = round.seen.has(logicalPath);
        round.seen.add(logicalPath);
        if (isBinaryOrImageAttach(attachment)) { return this.hydrateFileFull({ ...attachment, path: logicalPath }, logicalPath, round); }
        if (alreadySeen) {
            return {
                ...attachment,
                path: logicalPath,
                action: "userAttach",
                content: UserVfsActionXmlCodec.build("userAttach", { path: logicalPath, alreadyReferenced: true }),
            };
        }
        return this.hydrateFileFull({ ...attachment, path: logicalPath }, logicalPath, round);
    }

    /** skillAttach：双名归一到身份 name；skill:{name} 命名空间 seen；首次全文 / 非首次短标记 / 缺失提示。 */
    /** nm-style: keep-local — skillAttach 管线，读盘与 seen/budget 同属本对象。 */
    private async hydrateSkill(attachment: MessageAttachment, round: AttachmentHydratorRound): Promise<MessageAttachment> {
        const ref = attachment.skillName;
        if (typeof ref !== "string" || ref === "") { return attachment; }
        if (round.runtime.skills == null || round.runtime.projectId == null) { return attachment; }
        const projectId = round.runtime.projectId;
        const skills = round.runtime.skills;
        if (round.skillSnapshot == null) {
            const load = async () => {
                const effective = await skills.queryValidSkillByProjectId(projectId);
                // 清单读取失败（已知失败）与旧 catch 同款兜底：按空清单收口，走「不存在提示」。
                return effective.ok ? effective.value : [];
            };
            round.skillSnapshot = load();
        }
        const effectiveSkills = await round.skillSnapshot;
        // 双名归一：先按展示名精确匹配、再按 name 匹配，
        // 归一目标 name 与 seen 去重键同键——否则迁移后 `$中文名` 引用在
        // hydration 报「技能不存在」。未命中统一报「技能不存在」。
        const resolved = EffectiveSkillsCalculator.resolveRef(effectiveSkills, ref);
        if (resolved.name == null) {
            return { ...attachment, action: "skillAttach", content: buildSkillAttachMissingXml(ref) };
        }
        const name = resolved.name;
        const key = AttachmentScanner.skillKey(name);
        if (round.seen.has(key)) {
            return {
                ...attachment,
                skillName: name,
                action: "skillAttach",
                content: UserVfsActionXmlCodec.build("skillAttach", { name, alreadyReferenced: true }),
            };
        }
        // 读盘竞态兜底（判定存在但读取抛错）：Err 分支与 throw 透传都按
        // 「不存在提示」收口，不写 seen——与 Result 化前的 catch-all 同语义。
        let content: string;
        try {
            const entry = effectiveSkills.find((s) => s.name === name);
            if (entry == null) {
                return { ...attachment, action: "skillAttach", content: buildSkillAttachMissingXml(ref) };
            }
            const params: SkillQueryParams = entry.domain === "project" ? { domain: "project", projectId, name } : { domain: "global", name };
            const found = await skills.queryByParams(params).result;
            if (found.kind !== "completed" || found.value[0]?.source == null) {
                return { ...attachment, action: "skillAttach", content: buildSkillAttachMissingXml(ref) };
            }
            content = found.value[0].source;
        } catch {
            return { ...attachment, action: "skillAttach", content: buildSkillAttachMissingXml(ref) };
        }
        round.seen.add(key);
        const oversized = !round.budget.tryConsume(content.length);
        return {
            // 附件字段同步归一为身份 name：agent-runner 每步把 skillAttach 的
            // skillName 回填进 referencedNames，归一后 $ 引用与 load 天然共享 seen。
            ...attachment,
            skillName: name,
            action: "skillAttach",
            content: UserVfsActionXmlCodec.build("skillAttach", {
                name,
                content: oversized ? OVERSIZED_ATTACH_NOTE : content,
                ...(resolved.ambiguous ? { ambiguousDisplayName: ref } : {}),
                ...(oversized ? { display: "filename" as const } : {}),
            }),
        };
    }

    /** 首次全文 hydrate（文本 / workplace / filename 档）→ action XML。 */
    private async hydrateFileFull(attachment: MessageAttachment, logicalPath: string, round: AttachmentHydratorRound): Promise<MessageAttachment> {
        const action = attachment.source === "workplace" ? ("workplaceChange" as const) : ("userAttach" as const);
        if (attachment.content != null) {
            if (attachment.content.includes("<action ")) {
                return {
                    ...attachment,
                    path: logicalPath,
                    action: attachment.action ?? action,
                }; }
            const status = attachment.source === "workplace" ? await resolveWorkplaceStatus(logicalPath, round.runtime) : resolveAttachFileStatus(logicalPath, attachment.type);
            const { body: fileBody, wrapped: wasLegacyFile } = unwrapLegacyBody(attachment.content, "file");
            let plainLength = fileBody.length;
            if (wasLegacyFile) {
                plainLength = 0;
                for (const line of fileBody.split("\n")) { plainLength += line.replace(/^\d+\|/, "").length; }
            }
            const oversized = isOversizedAttach(attachment, plainLength, round.budget);
            const noteText = attachBinaryNote(attachment, status);
            const content = fileRefAction({ source: attachment.source === "workplace" ? "workplace" : "attach", logicalPath, display: status, rawContent: fileBody, bodyIsRendered: wasLegacyFile || undefined, oversized, noteText });
            return { ...attachment, path: logicalPath, action, content };
        }

        const status = attachment.source === "workplace" ? await resolveWorkplaceStatus(logicalPath, round.runtime) : resolveAttachFileStatus(logicalPath, attachment.type);
        const cacheRequest = {
            sessionId: round.runtime.sessionId,
            vfs: round.runtime.vfs,
            allowedPaths: round.runtime.allowedPaths,
            path: logicalPath,
            status,
        };
        const cached = await FileCache.loadOrFill(cacheRequest);
        const noteText = attachBinaryNote(attachment, status);
        return {
            ...attachment,
            path: logicalPath,
            action,
            content: fileRefAction({
                source: attachment.source === "workplace" ? "workplace" : "attach",
                logicalPath,
                display: status,
                rawContent: cached.body,
                oversized: isOversizedAttach(attachment, cached.body.length, round.budget),
                noteText,
            }),
        };
    }
}
