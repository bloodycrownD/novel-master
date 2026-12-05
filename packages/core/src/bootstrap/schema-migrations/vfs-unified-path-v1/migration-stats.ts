/**
 * `vfs-unified-path-v1` 的迁移日志账本：脏数据按清洗口径分项计数，
 * 差额在日志可解释（spec §6.1 步骤 12 一致性校验的前提）。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/migration-stats
 */

/** 迁移全程的分项计数（步骤 12 按「迁移前基线 − 清洗差额 = 迁移后终态」逐项对账）。 */
export interface MigrationStats {
    /** 旧 vfs_entry 文件/目录行数；旧 vfs_revision 行数（含孤儿）。 */
    oldFileRows: number;
    oldDirectoryRows: number;
    /** 目录行终态期望 = 搬入目录 ∪ 补种集（步骤 4 算好，步骤 8 落盘前的口径）。 */
    expectedDirectoryRows: number;
    oldRevisionRows: number;
    oldAnchorRows: number;
    oldPointerRows: number;
    /** rev_map 行数 = 保留版本数。 */
    revMapRows: number;
    /** 孤儿版本丢弃分项：无指针引用 / 快照 NULL / 锚点会话行已删（S-10）。 */
    orphanDroppedNoPointer: number;
    orphanDroppedNullSnapshot: number;
    orphanDroppedSessionGone: number;
    /** 同一孤儿版本被多锚点以不同快照引用的冲突数（M3-18 定序取首条）。 */
    orphanSnapshotConflicts: number;
    /** 悬空 head 补头行数 / 无任何 revision 置 0 的文件行数。 */
    danglingHeadRepaired: number;
    fileRowWithoutHistory: number;
    /** 检查点指针剔除分项：悬空指针 / 孤儿已丢弃（快照 NULL 或会话行已删）。 */
    pointerDroppedDangling: number;
    pointerDroppedOrphan: number;
    pointerDroppedSessionGone: number;
    /** 规则表行数与丢弃分项（project / session JOIN 不中）。 */
    oldDirRuleRows: number;
    oldFileRuleRows: number;
    ruleDroppedProjectGone: number;
    ruleDroppedSessionGone: number;
    /** 步骤 7：目录改名总数 / 其中随机改名 / frontmatter 改写数 / 改写发出的新版本行数。 */
    skillRenames: number;
    skillRandomRenames: number;
    skillFrontmatterRewrites: number;
    skillVersionsAdded: number;
    /** 步骤 8：定义文件落盘数 / tools 清洗数 / 发出的新版本行数 / 毒行跳过数。 */
    agentFilesWritten: number;
    agentToolPolicyCleaned: number;
    agentVersionsAdded: number;
    agentRowsSkippedCorrupt: number;
    /** 步骤 9：物化 pack 成员数 / 零引用未物化成员数；步骤 10：blob 清理行数。 */
    packMembersMaterialized: number;
    packMembersUnusedSkipped: number;
    blobRowsPruned: number;
}

export const MigrationStats = {
    /** 全零账本（账本字段全集与接口声明同文件同源，新增分项两处一起改）。 */
    // nm-style: keep-public — 账本的唯一初始形态：31 项分项的置零口必须与接口声明同文件（新增分项同步改），index.ts 编排层单点调用是账本结构使然，不是可内联的薄包装。
    empty(): MigrationStats {
        return {
            oldFileRows: 0,
            oldDirectoryRows: 0,
            expectedDirectoryRows: 0,
            oldRevisionRows: 0,
            oldAnchorRows: 0,
            oldPointerRows: 0,
            revMapRows: 0,
            orphanDroppedNoPointer: 0,
            orphanDroppedNullSnapshot: 0,
            orphanDroppedSessionGone: 0,
            orphanSnapshotConflicts: 0,
            danglingHeadRepaired: 0,
            fileRowWithoutHistory: 0,
            pointerDroppedDangling: 0,
            pointerDroppedOrphan: 0,
            pointerDroppedSessionGone: 0,
            oldDirRuleRows: 0,
            oldFileRuleRows: 0,
            ruleDroppedProjectGone: 0,
            ruleDroppedSessionGone: 0,
            skillRenames: 0,
            skillRandomRenames: 0,
            skillFrontmatterRewrites: 0,
            skillVersionsAdded: 0,
            agentFilesWritten: 0,
            agentToolPolicyCleaned: 0,
            agentVersionsAdded: 0,
            agentRowsSkippedCorrupt: 0,
            packMembersMaterialized: 0,
            packMembersUnusedSkipped: 0,
            blobRowsPruned: 0,
        };
    },

    /** 迁移收尾的一行总账（清洗差额全部在此可解释）。 */
    // nm-style: keep-public — 总账的唯一出口：分项文案与接口声明同文件（新增分项同步进总账），index.ts 编排层单点调用是账本结构使然，不是可内联的薄包装。
    summarize(stats: MigrationStats): string {
        return `迁移完成：孤儿丢弃 无指针 ${stats.orphanDroppedNoPointer} / 快照NULL ${stats.orphanDroppedNullSnapshot} / 会话行已删 ${stats.orphanDroppedSessionGone}；` +
            `指针剔除 悬空 ${stats.pointerDroppedDangling} / 孤儿 ${stats.pointerDroppedOrphan} / 会话已删 ${stats.pointerDroppedSessionGone}；` +
            `悬空 head 补头 ${stats.danglingHeadRepaired}、无历史置 0 ${stats.fileRowWithoutHistory}；` +
            `规则丢弃 项目已删 ${stats.ruleDroppedProjectGone} / 会话已删 ${stats.ruleDroppedSessionGone}；` +
            `技能改名 ${stats.skillRenames}（随机 ${stats.skillRandomRenames}、改写 ${stats.skillFrontmatterRewrites}、新版本 ${stats.skillVersionsAdded}）；` +
            `智能体落盘 ${stats.agentFilesWritten}（清洗 ${stats.agentToolPolicyCleaned}、毒行跳过 ${stats.agentRowsSkippedCorrupt}、新版本 ${stats.agentVersionsAdded}）；` +
            `pack 物化 ${stats.packMembersMaterialized} / 零引用跳过 ${stats.packMembersUnusedSkipped}、blob 清理 ${stats.blobRowsPruned}`;
    },
} as const;
