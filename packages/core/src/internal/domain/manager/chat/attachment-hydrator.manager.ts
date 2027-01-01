/**
 * 用户消息附件 hydrate 领域服务。
 *
 * `seen`、`AttachmentBudgetTracker`、技能清单快照是整轮 prepare 共享的可变状态，所以用对象持有状态。
 * 附件本身只记「引用了什么」；给模型看的 action XML 每轮现算，不写回附件。
 */

import type {AppError} from "@/api/common/errors/app-error.js";
import type {Result} from "@/api/common/errors/result.js";
import {Guards} from "@/api/common/util/guards.js";
import type {SessionKkvPort} from "@/api/model/session-kkv/session-kkv.js";
import {EffectiveSkillsCalculator} from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import type {Skill, SkillLocationFilter} from "@/api/model/skills/skill.js";
import type {PathAttachment, RefAttachment} from "@/api/model/message/message-attachment.schema.js";
import {TextBlocks} from "@/api/model/message/text-blocks.js";
import type {NovelMasterChatMessage} from "@/api/model/message/message.js";
import {MessageBodyText} from "@/internal/domain/component/message/message-body-text-formatter.js";
import {AttachmentBudgetTracker, BINARY_ATTACH_NOTE, OVERSIZED_ATTACH_NOTE} from "../../component/chat/attachment/attachment-budget.tracker.js";
import {AttachmentXmlCodec} from "../../component/chat/attachment/attachment-xml-codec.js";
import {UserVfsActionXmlCodec} from "@/internal/domain/component/vfs/user-vfs-action-xml.codec.js";
import {promptPathSeen} from "../../component/chat/attachment/prompt-path-seen-tracker.js";
import {AttachmentScanner} from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import {DirAttachTreeFormatter} from "../../component/chat/attachment/dir-attach-tree.formatter.js";
import {WorkplaceDisplay} from "@/internal/domain/component/workplace/workplace-file-block-formatter.js";
import {UserMessageFormatter} from "../../component/chat/prompt/user-message-formatter.js";
import {VfsPathScopePolicy, type VfsPathPrefixes} from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import type {VfsManager} from "@/internal/domain/manager/vfs/vfs.manager.js";
import {FileCache} from "@/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";

/** hydrate 链的 VFS 读窄切片。 */
type HydratorVfs = Pick<VfsManager, "ls" | "read">;

/** hydrate 链消费的技能读窄切片（SkillService 两读口；接口本体在 service/skills/port）。 */
export interface HydratorSkillServiceSlice {
    queryValidSkillByProjectId(projectId: string): Promise<Result<Skill[], AppError>>;
    queryByLocation(location: SkillLocationFilter): Promise<Result<Skill[], AppError>>;
}

/** hydrate 所需的最小运行时依赖。 */
export interface AttachmentHydratorRuntime {
    readonly sessionId: string;
    readonly sessionKkv: SessionKkvPort;
    readonly vfs: HydratorVfs;
    /** 智能体链传会话可见前缀：越界的附件按读失败 / 空清单处理；不传不限制。 */
    readonly allowedPaths?: VfsPathPrefixes;
    readonly extraInfo?: string;
    readonly skills?: HydratorSkillServiceSlice;
    readonly projectId?: string;
}

/** 一轮 prepare 独占的附件 hydrate 运行上下文（AttachmentHydrator 登记内部行 attachmentHydrator——类本体无状态）。 */
export interface AttachmentHydratorRound {
    readonly runtime: AttachmentHydratorRuntime;
    /** 已出现过全文的路径与技能（prepare 每轮新建）。 */
    readonly seen: Set<string>;
    /** 附件正文预算（prepare 每轮新建）。 */
    readonly budget: AttachmentBudgetTracker;
    /** 本轮消息里引用到的技能名（归一后的身份名；解析不到的是原引用名）。 */
    readonly referencedSkills: Set<string>;
    /** 生效技能清单快照（惰性一次；双名归一的数据源）。 */
    skillSnapshot: Promise<readonly Skill[]> | null;
}

/** skillAttach 不存在 / 读盘竞态失败时的一行提示。 */
const SKILL_ATTACH_MISSING_NOTE = "技能不存在或已删除";

/** 一轮 prepare 独占的附件 hydrate 状态。 */
export class AttachmentHydrator {
    /** 对单条非 hidden 用户输入消息做附件 hydrate 与 wrap。 */
    /** nm-style: keep-local — 单条消息管线，状态全部来自 round 参数。 */
    async hydrateMessage(message: NovelMasterChatMessage, isLatestUser: boolean, round: AttachmentHydratorRound): Promise<NovelMasterChatMessage> {
        if (message.hidden) { return message; }
        const extraInfo = isLatestUser ? round.runtime.extraInfo : undefined;
        const attachments = message.attachments ?? [];
        const hasExtraInfo = typeof extraInfo === "string" && extraInfo.trim().length > 0;
        if (attachments.length === 0 && !hasExtraInfo) { return message; }

        // 顺序钉死：引用（文件 / 目录 / 技能）→ 批注。
        const refActions: string[] = [];
        for (const ref of attachments.filter((a): a is RefAttachment => a.kind !== "annotate")) {
            const action = ref.kind === "skill" ? await this.hydrateSkill(ref.name, round) : await this.hydratePath(ref, round);
            if (action != null) {
                refActions.push(action);
            }
        }
        const annotateActions = attachments.filter((a) => a.kind === "annotate").map(AttachmentXmlCodec.encodeAnnotate);

        const plainText = MessageBodyText.fromBlocks(message.content);
        return {...message, content: TextBlocks.fromText(UserMessageFormatter.wrapForLlm(plainText, [...refActions, ...annotateActions], extraInfo))};
    }

    /** 文件 / 图片 / 目录 → action XML：目录每次给树；文本首次全文 / 其后短提示；图片与二进制只给文件名。路径非法返回 null。 */
    /** nm-style: keep-local — 路径分派阶段，分支共享本对象的 seen/budget。 */
    private async hydratePath(attachment: PathAttachment, round: AttachmentHydratorRound): Promise<string | null> {
        const logicalPath = promptPathSeen.tryNormalize(attachment.path);
        if (logicalPath == null) { return null; }
        const alreadySeen = round.seen.has(logicalPath);
        round.seen.add(logicalPath);

        if (attachment.kind === "dir") {
            // 目录树取数在管理器侧完成（render 只收已取到的条目）：list Err（目录不存在）
            // 按空清单传入，渲染仍输出根行，便于 prompt 侧感知路径。
            const root = DirAttachTreeFormatter.normalizeRoot(logicalPath);
            const scoped = VfsPathScopePolicy.check(root, "read", round.runtime.allowedPaths);
            const listed = scoped.ok ? await round.runtime.vfs.ls(scoped.value) : null;
            const entries = listed?.ok ? VfsPathScopePolicy.filterEntries(listed.value, round.runtime.allowedPaths) : [];
            return AttachmentXmlCodec.encodeDirTree(logicalPath, DirAttachTreeFormatter.render({rootDir: root, entries}));
        }
        const binaryOnly = attachment.kind === "image" || Guards.isBinaryFilePath(logicalPath);
        if (!alreadySeen || binaryOnly) {
            const cached = await FileCache.loadOrFill({sessionId: round.runtime.sessionId, vfs: round.runtime.vfs, allowedPaths: round.runtime.allowedPaths, path: logicalPath, status: binaryOnly ? "filename" : "full"});
            if (binaryOnly) {
                return AttachmentXmlCodec.encodeFileRef({path: logicalPath, content: BINARY_ATTACH_NOTE, display: "filename"});
            }
            if (!round.budget.tryConsume(cached.body.length)) {
                return AttachmentXmlCodec.encodeFileRef({path: logicalPath, content: OVERSIZED_ATTACH_NOTE, display: "filename"});
            }
            return AttachmentXmlCodec.encodeFileRef({path: logicalPath, content: WorkplaceDisplay.renderFileBlockBody({logicalPath, display: "full", content: cached.body}), display: "full"});
        }
        return UserVfsActionXmlCodec.build("userAttach", {path: logicalPath, alreadyReferenced: true});
    }

    /** 技能引用：双名归一到身份 name；skill:{name} 命名空间 seen；首次全文 / 非首次短标记 / 缺失提示。没有技能读口时返回 null。 */
    /** nm-style: keep-local — 技能管线，读盘与 seen/budget 同属本对象。 */
    private async hydrateSkill(ref: string, round: AttachmentHydratorRound): Promise<string | null> {
        // nm-style: keep-branch — 技能读口缺失的前置守卫，翻转会把整条技能管线再包一层。
        if (round.runtime.skills == null || round.runtime.projectId == null) { return null; }
        const projectId = round.runtime.projectId;
        const skills = round.runtime.skills;
        if (round.skillSnapshot == null) {
            // 清单读取失败（已知失败）按空清单收口，走「不存在提示」。
            round.skillSnapshot = skills.queryValidSkillByProjectId(projectId).then((effective) => (effective.ok ? effective.value : []));
        }
        const effectiveSkills = await round.skillSnapshot;
        // 双名归一：先按展示名精确匹配、再按 name 匹配，归一目标 name 与 seen 去重键同键；未命中统一报「技能不存在」。
        const resolved = EffectiveSkillsCalculator.resolveRef(effectiveSkills, ref);
        if (resolved.name == null) {
            round.referencedSkills.add(ref);
            return UserVfsActionXmlCodec.build("skillAttach", {name: ref, missing: true, note: SKILL_ATTACH_MISSING_NOTE});
        }
        const name = resolved.name;
        // 引用名同步归一为身份 name：agent 每步把 referencedSkills 回填给 skill 工具，$ 引用与 load 天然共享 seen。
        round.referencedSkills.add(name);
        const key = AttachmentScanner.skillKey(name);
        if (round.seen.has(key)) {
            return UserVfsActionXmlCodec.build("skillAttach", {name, alreadyReferenced: true});
        }
        // 读盘竞态兜底（判定存在但读取抛错）：Err 分支与 throw 透传都按「不存在提示」收口，不写 seen。
        let content: string;
        try {
            const entry = effectiveSkills.find((s) => s.name === name);
            if (entry == null) {
                return UserVfsActionXmlCodec.build("skillAttach", {name: ref, missing: true, note: SKILL_ATTACH_MISSING_NOTE});
            }
            const location: SkillLocationFilter = entry.domain === "project" ? {domain: "project", projectId, name} : {domain: "global", name};
            const found = await skills.queryByLocation(location);
            if (!found.ok || found.value[0]?.source == null) {
                return UserVfsActionXmlCodec.build("skillAttach", {name: ref, missing: true, note: SKILL_ATTACH_MISSING_NOTE});
            }
            content = found.value[0].source;
        } catch {
            return UserVfsActionXmlCodec.build("skillAttach", {name: ref, missing: true, note: SKILL_ATTACH_MISSING_NOTE});
        }
        round.seen.add(key);
        const oversized = !round.budget.tryConsume(content.length);
        return UserVfsActionXmlCodec.build("skillAttach", {name, content: oversized ? OVERSIZED_ATTACH_NOTE : content, ...(resolved.ambiguous ? {ambiguousDisplayName: ref} : {}), ...(oversized ? {display: "filename" as const} : {})});
    }
}
