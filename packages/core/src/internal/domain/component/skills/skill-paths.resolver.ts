/**
 * 技能文件路径合成（domain 级单源）。
 *
 * `/meta/skills` 根前缀、入口文件缺省值与相对路径受控解析由
 * 工具层的同路径串行化分类器共用——单源在此，防止出现第二份路径逻辑。
 *
 * @module domain/component/skills/skill-paths.resolver
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-entry-file.js";
import { SKILLS_ROOT } from "@/api/model/vfs/vfs-roots.js";

export const SkillPathsResolver = {
    /**
     * 把技能内相对路径解析为受控形态：缺省 SKILL.md，禁 `..` 段，
     * 归一化后必须仍在 `/meta/skills/{name}/` 内。
     */
    resolveRelPath(name: string, path: string | undefined): Result<string, AppError> {
        // 反斜杠与 Path.normalize 同口径按分隔符处理，否则 `..\..\x` 会绕过下面的
        // `..` 段拦截，进而在 Path.normalize 里以 VFS_INVALID_PATH 的 AppError 抛错（本函数承诺不抛）。
        const raw = (path ?? SKILL_ENTRY_FILE).replace(/\\/g, "/");
        if (raw.trim().length === 0) {
            return Result.err(new AppError("SKILL_INVALID_PATH", { descriptor: { key: "error.skill.invalid_path.empty" }, path: raw }));
        }
        // Path.normalize 会把 `..` 消化成目录回溯而不是拒绝，这里必须先显式拦截，
        // 否则 `notes/../../other/SKILL.md` 会被静默解析进隔壁技能目录。
        if (raw.split("/").includes("..")) {
            return Result.err(new AppError("SKILL_INVALID_PATH", { descriptor: { key: "error.skill.invalid_path.dotdot" }, path: raw }));
        }
        const dirPrefix = `${SKILLS_ROOT}/${name}/`;
        // `..` 段已在上面全部拒绝，dirPrefix 又以 `/meta/skills/` 起头，Path.normalize
        // 的 Err（越过根）在正常技能名下不可达；仍按迁移前的透传口径携带原错误，时机不变。
        // 剩余失败只有“归一化后跑到技能目录外”。
        const logical = Path.normalize(`${dirPrefix}${raw}`);
        if (!logical.ok) {
            return Result.err(logical.error);
        }
        if (!logical.value.startsWith(dirPrefix)) {
            return Result.err(new AppError("SKILL_INVALID_PATH", { descriptor: { key: "error.skill.invalid_path.escape" }, path: raw }));
        }
        return Result.ok(logical.value.slice(dirPrefix.length));
    },
} as const;
