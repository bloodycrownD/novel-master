/**
 * `vfs-unified-path-v1` 的事务内一致性校验（步骤 12，差额可解释制）：
 * 任一不可解释即抛错回滚（整个 bootstrap 事务回滚 → 数据库保持迁移前完整状态）。
 *
 * ① 行数对账：文件行 = 旧文件行 + 步骤 8 落盘数；版本行 = rev_map + 步骤 7/8 新增；
 *   目录行 = 搬入目录 ∪ 补种集（expectedDirectoryRows）。
 * ② 正文可读性：active 版本的 content_hash 必须命中 blob（前提步骤 9 已抽回）；
 *   active 且 blob/pack 双缺 = 正文已丢失，同步骤 1 的 fail-fast 先例停旧状态。
 * ③ head 一致性：head_version ≠ 0 的行指向的 revision 存在且 path 与 entry.path 一致
 *   （防 rev_map 路径错位与步骤 7 改名漏同步）；head_version=0 的文件行数 = 无任何
 *   revision 的文件行数（悬空补头数与置 0 数以迁移日志为准、按日志逐项对账）。
 * ④ 逐锚点：payload 条目数 ≥ 旧锚点文件行数 − 剔除条目数（快照 NULL、悬空指针与
 *   锚点会话/项目行已删三类，明细在日志）。
 * ⑤ 规则表行数 ≥ 迁移前 − 被丢弃的孤儿行（project / session join 不中）。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/consistency-verifier
 */

import { assert } from "@/api/common/assert.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { SqlValue } from "@/internal/infra/tdbc/types.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { CheckpointPayload } from "@/internal/domain/component/message-checkpoint/checkpoint-payload.js";
import { LegacyReader } from "./legacy-reader.js";
import type { AnchorBuildStat } from "./legacy-table-rebuild.js";
import type { MigrationStats } from "./migration-stats.js";

export const ConsistencyVerifier = {
    /** 步骤 12 主流程。 */
    // nm-style: keep-public — spec §6.1 步骤 12 的独立校验管线（五项对账任一不可解释即抛错回滚），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async verify(tx: TdbcConnection, parser: SqlTemplateParser, stats: MigrationStats, anchorStats: readonly AnchorBuildStat[]): Promise<void> {
        // ① 行数对账。
        const fileRows = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countFileRows);
        assert(fileRows === stats.oldFileRows + stats.agentFilesWritten, `[校验①] 文件行数 ${fileRows} ≠ 旧文件行 ${stats.oldFileRows} + 智能体落盘 ${stats.agentFilesWritten}`);
        const dirRows = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countDirectoryRows);
        assert(dirRows === stats.expectedDirectoryRows, `[校验①] 目录行数 ${dirRows} ≠ 搬入目录 ${stats.oldDirectoryRows} ∪ 补种集（期望 ${stats.expectedDirectoryRows}）`);
        const revisionRows = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countRevisionRows);
        assert(revisionRows === stats.revMapRows + stats.skillVersionsAdded + stats.agentVersionsAdded, `[校验①] 版本行数 ${revisionRows} ≠ rev_map ${stats.revMapRows} + 技能新增 ${stats.skillVersionsAdded} + 智能体新增 ${stats.agentVersionsAdded}`);

        // ② 正文可读性（NULL 分支理论上被 CHECK 拦、双写防呆）。
        const activeMissing = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countActiveMissingBlob);
        assert(activeMissing === 0, `[校验②] active 且 blob 缺失 ${activeMissing} 行（正文已丢失或步骤 9 抽回失败）`);

        // ③ head 一致性（悬空补头与置 0 的行数已在 stats 分项，终态口径在此闭合）。
        const headBroken = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countBrokenHeads);
        assert(headBroken === 0, `[校验③] head_version ≠ 0 且 revision 缺失或 path 错位的文件行 ${headBroken} 行`);
        const headZeroFiles = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countZeroHeadFiles);
        assert(headZeroFiles === stats.fileRowWithoutHistory, `[校验③] head_version=0 文件行 ${headZeroFiles} ≠ 无任何 revision 的文件行 ${stats.fileRowWithoutHistory}`);

        // ④ 逐锚点对账。
        for (const anchor of anchorStats) {
            const rows = await TdbcTemplate.query<{ payload: SqlValue }>(tx, parser, VfsUnifiedPathMigrationSql.findAnchorRecordPayload, { sessionId: anchor.sessionId, messageId: anchor.messageId });
            const payload = rows[0]?.payload == null ? "" : String(rows[0].payload);
            const entryCount = CheckpointPayload.decode(payload).length;
            assert(entryCount >= anchor.oldCount - anchor.removed, `[校验④] 锚点 ${anchor.sessionId}/${anchor.messageId} 条目 ${entryCount} < 旧指针 ${anchor.oldCount} − 剔除 ${anchor.removed}`);
        }

        // ⑤ 规则表行数对账（join 不中的孤儿行已丢弃，差额可解释）。
        const dirRules = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countDirRuleRows);
        assert(dirRules >= stats.oldDirRuleRows - stats.ruleDroppedProjectGone - stats.ruleDroppedSessionGone, `[校验⑤] dir_rule 行数 ${dirRules} 与迁移前 ${stats.oldDirRuleRows} − 丢弃差额不符`);
        const fileRules = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countFileRuleRows);
        assert(fileRules >= stats.oldFileRuleRows - stats.ruleDroppedProjectGone - stats.ruleDroppedSessionGone, `[校验⑤] file_rule 行数 ${fileRules} 与迁移前 ${stats.oldFileRuleRows} − 丢弃差额不符`);
    },
} as const;
