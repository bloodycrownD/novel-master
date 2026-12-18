/**
 * skill-register-gc：技能注册表孤儿行清理（手动「数据清理」链的一步）。
 *
 * skill_register 是纯开关表（无行 = 启用），目录里消失的技能的行会残留成
 * 孤儿行——agent 直删目录 / 直改目录名不经 SkillService，没有连带清理；
 * 项目删除只做软删标记，removeScope 随手动清理链的 purgeDeletedSoft 清，本步骤只兜底扫描。
 * 清两类行：技能目录里已没有对应名字的行、范围已不存在的行（项目已删/
 * 软删——无恢复通道，软删项目的行本就由 purge 接手）。只删行、绝不改任何
 * enabled；无孤儿零写入。挂 db-maintenance 的 runDatabaseMaintenance，
 * 不进 BackgroundPurge 调度（低频、用户显式触发才跑）。
 *
 * @module domain/manager/maintenance/skill-register-gc
 */

import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { SqliteProjectRepository } from "@/internal/domain/repository/project/impl/sqlite-project.repository.js";
import { SqliteSkillRegisterRepository } from "@/internal/domain/repository/skills/impl/sqlite-skill-register.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * 清一轮孤儿行（db-maintenance 手动链调用；原对象字面量补成类，对象装配
 * 「对象字面量补成类」口径，登记内部行 skillRegisterGc；开事务与取仓储经
 * 内部行 repos——红线「管理器不碰连接」，事务入口迁移）。
 */
export class SkillRegisterGc extends BaseManager {
    protected readonly row = "skillRegisterGc";

    /** 事务入口（红线「管理器不碰连接」）：取仓储与开事务经内部行 repos。 */
    private get repos() { return this.container.get("repositoryManager"); }

    // nm-style: keep-public — 孤儿行清理是技能注册表域的维护逻辑（scope 换算、目录探测都跟
    // skill_register 数据模型走），按域归属住独立 manager；db-maintenance 是清理链编排层
    // （FileCacheGcTask 同款先例），内联会把技能域实现搬进 db 编排文件。
    async purgeOrphanRows(): Promise<Result<void, AppError>> {
        const rows = await this.repos.get(SqliteSkillRegisterRepository).listAllRows();
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        const entryRepo = this.repos.get(SqliteVfsEntryRepository);
        // 在用项目全集（list 只出未删行）：project 范围的行按「项目仍在」决定探测与否。
        const projects = await this.repos.get(SqliteProjectRepository).queryBy({ deleted: false });
        if (!projects.ok) {
            return Result.err(projects.error);
        }
        const aliveProjectIds = new Set(projects.value.map((project) => project.id));
        const victims: Array<{ scopeKey: string; skillName: string }> = [];
        for (const row of rows.value) {
            // 行 → 技能目录绝对前缀（换算复用 VfsRoots.skillRoot）：global 走全局根；
            // project 范围须项目仍在；范围已不存在或 scope 形态未知 → 前缀为 null，
            // 行按孤儿收走。
            let prefix: string | null = null;
            if (row.scopeKey === "global") {
                prefix = `${VfsRoots.skillRoot("global")}/${row.skillName}`;
            } else if (row.scopeKey.startsWith("project:")) {
                const projectId = row.scopeKey.slice("project:".length);
                if (aliveProjectIds.has(projectId)) {
                    prefix = `${VfsRoots.skillRoot("project", projectId)}/${row.skillName}`;
                }
            }
            if (prefix != null) {
                const entries = await entryRepo.queryByPrefix({ pathPrefix: prefix });
                if (!entries.ok) {
                    return Result.err(entries.error);
                }
                if (entries.value.some((entry) => entry.path === prefix || entry.path.startsWith(`${prefix}/`))) {
                    continue;
                }
            }
            victims.push({ scopeKey: row.scopeKey, skillName: row.skillName });
        }
        // 注册表行数极小（只有被拨过开关的技能有行）：单事务批量删。
        if (victims.length > 0) {
            const out = await this.transactional(async (self) => {
                const register = self.container.get("repositoryManager").get(SqliteSkillRegisterRepository);
                for (const victim of victims) {
                    const removed = await register.removeRow(victim.scopeKey, victim.skillName);
                    if (!removed.ok) {
                        return Result.err(removed.error);
                    }
                }
                return Result.ok(undefined);
            });
            if (!out.ok) {
                return Result.err(out.error);
            }
        }
        return Result.ok(undefined);
    }
}
