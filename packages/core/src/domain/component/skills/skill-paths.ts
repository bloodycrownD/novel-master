/**
 * 技能文件路径合成（domain 级单源）。
 *
 * `/meta/skills` 根前缀、入口文件缺省值与相对路径受控解析原先只在
 * service 层（skills.service.ts），tool 层的同路径串行化分类器需要同一
 * 套口径——抽到这里供两层共用，防止出现第二份路径逻辑。
 *
 * @module domain/component/skills/skill-paths
 */

import type { AppError } from "@/errors/app-error.js";
import { Path } from "@/common/path.js";

/** 两域技能的逻辑根前缀。 */
export const SKILLS_ROOT = "/meta/skills";

/** 技能入口文件（path 缺省值）。 */
export const SKILL_ENTRY_FILE = "SKILL.md";

/**
 * 两域技能的绝对根前缀（变更点 29：global `/meta/skills`、project
 * `/projects/{pid}/meta/skills`）。统一路径模型下路径本身编码域归属。
 */
export const skillRootFor = (domain: "global" | "project", projectId?: string): string => domain === "global" ? SKILLS_ROOT : `/projects/${projectId ?? ""}/meta/skills`;

/** 相对路径解析失败原因（service 层据此映射报错文案）。 */
type SkillRelPathInvalidReason = "empty" | "dotdot" | "escape";

/** {@link SkillPaths.resolveRelPathCore} 结果：ok 时带相对技能目录的归一化路径；`cross_root` 携带底层 AppError 原样透传（正常技能名不可达）。 */
type SkillRelPathResolution =
    | { readonly ok: true; readonly rel: string }
    | { readonly ok: false; readonly reason: SkillRelPathInvalidReason }
    | { readonly ok: false; readonly reason: "cross_root"; readonly error: AppError };

export const SkillPaths = {
    /**
   * 把技能内相对路径解析为受控形态：缺省 SKILL.md，禁 `..` 段，
   * 归一化后必须仍在 `/meta/skills/{name}/` 内。
   *
   * 纯函数不抛错——service 层包装成 AppError，tool 层分类器拿失败
   * 结果保守放弃串行化（该调用会被 schema/服务层拒绝）。
   */
    resolveRelPathCore(name: string, path: string | undefined): SkillRelPathResolution {
        // 反斜杠与 Path.normalize 同口径按分隔符处理，否则 `..\..\x` 会绕过下面的
        // `..` 段拦截，进而在 Path.normalize 里以 VFS_INVALID_PATH 的 AppError 抛错（本函数承诺不抛）。
        const raw = (path ?? SKILL_ENTRY_FILE).replace(/\\/g, "/");
        if (raw.trim().length === 0) {
            return { ok: false, reason: "empty" };
        }
        // Path.normalize 会把 `..` 消化成目录回溯而不是拒绝，这里必须先显式拦截，
        // 否则 `notes/../../other/SKILL.md` 会被静默解析进隔壁技能目录。
        if (raw.split("/").includes("..")) {
            return { ok: false, reason: "dotdot" };
        }
        const dirPrefix = `${SKILLS_ROOT}/${name}/`;
        // `..` 段已在上面全部拒绝，dirPrefix 又以 `/meta/skills/` 起头，Path.normalize
        // 的 Err（越过根）在正常技能名下不可达；仍按迁移前的透传口径携带原错误，时机不变。
        // 剩余失败只有“归一化后跑到技能目录外”。
        const logical = Path.normalize(`${dirPrefix}${raw}`);
        if (!logical.ok) return { ok: false, reason: "cross_root", error: logical.error };
        if (!logical.value.startsWith(dirPrefix)) {
            return { ok: false, reason: "escape" };
        }
        return { ok: true, rel: logical.value.slice(dirPrefix.length) };
    },
} as const;
