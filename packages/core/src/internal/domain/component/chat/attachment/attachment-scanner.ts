/**
 * 输入框正文扫描与附件物化（`@路径` / `$技能名`）。
 *
 * 领域服务：正文文本 → 附件值对象；不依赖 UI。
 *
 * @module domain/component/chat/attachment/attachment-scanner
 */

import {Guards} from "@/api/common/util/guards.js";
import {SKILL_NAME_PATTERN} from "@/api/model/skills/skill-name.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import type {PathAttachment, MessageAttachment, SkillAttachment} from "@/api/model/message/message-attachment.schema.js";
import {promptPathSeen} from "@/internal/domain/component/chat/attachment/prompt-path-seen-tracker.js";

type ChatLogicError = AppError<"CHAT_INVALID_ARGUMENT">;

export const AT_PATH_TOKEN_RE = /@([^\s@]+)/g;

export const SKILL_TOKEN_RE = /(?<!\S)\$([^\s$/@]+)/g;

/** 附件领域服务：扫描、物化、按路径或技能名去重。 */
export const AttachmentScanner = {

    /** 技能 seen / 去重 key。 */
    skillKey(name: string): string {
        return `skill:${name}`;
    },

    /** 去重键：技能按名字，文件 / 目录按规范化路径。 */
    dedupeKey(attachment: MessageAttachment): string | null {
        if (attachment.kind === "skill") {
            return attachment.name !== "" ? AttachmentScanner.skillKey(attachment.name) : null;
        }
        if (attachment.kind === "annotate") {
            return null;
        }
        return `path:${promptPathSeen.tryNormalize(attachment.path) ?? attachment.path}`;
    },

    /** 按路径 / 技能名去重合并；已有优先。 */
    mergeByPath(existing: readonly MessageAttachment[], incoming: readonly MessageAttachment[]): MessageAttachment[] {
        const out = [...existing];
        const seen = new Set(existing.map(AttachmentScanner.dedupeKey).filter((key): key is string => key != null));
        for (const item of incoming) {
            const key = AttachmentScanner.dedupeKey(item);
            if (key == null || !seen.has(key)) {
                if (key != null) {
                    seen.add(key);
                }
                out.push(item);
            }
        }
        return out;
    },

    /** 从正文扫描 `@路径`，生成文件 / 图片 / 目录附件（按规范化路径去重）。 */
    scanAtPaths(text: string): PathAttachment[] {
        const seen = new Set<string>();
        const out: PathAttachment[] = [];
        AT_PATH_TOKEN_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = AT_PATH_TOKEN_RE.exec(text)) != null) {
            const raw = match[1]!;
            const seenKey = promptPathSeen.tryNormalize(raw);
            if (raw === "" || seenKey == null || seen.has(seenKey)) {
                continue;
            }
            seen.add(seenKey);
            out.push(AttachmentScanner.attachFromPath(raw, seenKey));
        }
        return out;
    },

    /** 从正文扫描 `$技能名`，生成技能引用附件（按技能名去重）。 */
    scanSkills(text: string): SkillAttachment[] {
        const seen = new Set<string>();
        const out: SkillAttachment[] = [];
        SKILL_TOKEN_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = SKILL_TOKEN_RE.exec(text)) != null) {
            const name = match[1]!;
            if (!SKILL_NAME_PATTERN.test(name) || seen.has(name)) {
                continue;
            }
            seen.add(name);
            out.push({kind: "skill", name});
        }
        return out;
    },

    /** nm-style: keep-public — task 工具 fileAttachment 的唯一物化入口（跨层），路径非法要在落库前挡住。 */
    /** 把一组路径物化成附件并去重；空白或非法路径以 CHAT_INVALID_ARGUMENT 返回。task 工具的 fileAttachment 走这里。 */
    fromPaths(paths: readonly string[]): Result<PathAttachment[], ChatLogicError> {
        const materialized: PathAttachment[] = [];
        for (const raw of paths) {
            if (raw.trim() === "") {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", {descriptor: {key: "error.chat.attachment_path_blank"}, path: raw}));
            }
            const resolved = promptPathSeen.resolve(raw);
            if (!resolved.ok) {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", {detail: resolved.error.message, path: raw}));
            }
            materialized.push(AttachmentScanner.attachFromPath(raw, resolved.value));
        }
        return Result.ok(AttachmentScanner.mergeByPath([], materialized) as PathAttachment[]);
    },

    /** 路径 → 附件：目录带尾斜杠（根目录除外），图片按扩展名认，其余都是文件。 */
    attachFromPath(rawPath: string, seenKey: string): PathAttachment {
        const isDir = promptPathSeen.isDirToken(rawPath);
        const path = isDir && seenKey !== "/" ? `${seenKey}/` : seenKey;
        if (isDir) {
            return {kind: "dir", path};
        }
        if (Guards.isImageFilePath(seenKey) || Guards.isImageFilePath(rawPath)) {
            return {kind: "image", path};
        }
        return {kind: "file", path};
    },
} as const;
