/**
 * `vfs-unified-path-v1` 的技能名迁移（步骤 7）：扫描两域 `meta/skills/` 一级目录，
 * 建「旧 name → 新 name」改名映射；不合规名生成随机 `skill-xxxxxx` 并把原中文名
 * 写入 frontmatter `displayName`；两域同名（旧 name 相同）映射到**同一个**新随机
 * name（`EffectiveSkillsCalculator.compute` 靠 name 相同实现 project 副本覆盖 global，各自
 * 随机会让两副本并存生效、破坏 PRD「项目层同名覆盖」）；name 合规但目录名不一致
 * 的存量 → 目录迁就 name；`skill_disabled_rule.skill_name` 经映射表同步改写。
 *
 * **目录改名必须同步改写该子树的 `vfs_revision` 行 path**（entry 前缀改写 + revision
 * 前缀改写同批）——这是迁移期数据映射，与运行期「改名断历史」语义无关；只改 entry
 * 不改 revision，步骤 12 ③「head 指向的 revision path 与 entry.path 一致」必炸。
 * frontmatter 改写后的 SKILL.md **经统一写入口落盘**（content_store.put + 全局发号
 * + revision 行 `source='user'`）并推进 entry.head_version / content_hash——不发
 * 新版本只改 entry 会造出「entry.content_hash ≠ head revision.content_hash」的新
 * 模型从未有过的形态；新增版本行数计入迁移日志供校验 ① 另账。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/skill-renamer
 */

import type { TdbcConnection, SqlValue } from "@/api/driver/tdbc.js";
import { assert } from "@/api/common/util/assert.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { Path } from "@/api/common/util/path.js";
import { Random } from "@/api/common/util/random.js";
import { SkillFrontMatterParser } from "@/internal/domain/component/skills/skill-front-matter.parser.js";
import { SkillFrontMatterRewriter } from "@/internal/domain/component/skills/skill-front-matter.rewriter.js";
import { SKILL_ID_PATTERN } from "@/api/model/skills/skill-name.js";
import { LegacyPackCodec } from "./legacy-pack-codec.js";
import { SqliteVfsContentRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Pickup } from "@/api/registry/core-container.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { LegacyPathMapping } from "./legacy-path-mapping.js";
import type { MigrationStats } from "./migration-stats.js";

/** 迁移事务范围取件口直接用到的行：仓储取件口与 VFS 管理器。 */
type MigrationTxRowName = "repositoryManager" | "vfsManager";

export const SkillRenamer = {
    /** 步骤 7 主流程。 */
    // nm-style: keep-public — spec §6.1 步骤 7 的独立 IO 管线阶段（改名映射 + 子树前缀改写 + 统一写入口落盘），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async migrate(tx: TdbcConnection, stats: MigrationStats): Promise<Result<void, AppError>> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const contentStore = new SqliteVfsContentRepository(tdbcTemplate);
        // 扫描两域 meta/skills 的一级目录（绝对路径已统一：global /meta/skills、project /projects/{pid}/meta/skills）。
        // 目录行自身无 content_hash，SKILL.md 的哈希逐目录点查文件行补齐。
        const dirs = await tdbcTemplate.query<{ path: string }>(VfsUnifiedPathMigrationSql.listSkillDirectories, { skillsRangeEnd: Path.subtreeRangeEnd("/meta/skills") });
        const skillDirs: Array<{ oldPath: string; oldName: string; skillMdHash: string | null }> = [];
        for (const row of dirs) {
            const path = String(row.path);
            const rest = path.startsWith("/meta/skills/") ? path.slice("/meta/skills/".length) : path.slice("/projects/".length).split("/meta/skills/")[1] ?? "";
            if (rest === "" || rest.includes("/")) {
                continue;
            }
            const mdRows = await tdbcTemplate.query<{ contentHash: string | null }>(VfsUnifiedPathMigrationSql.findSkillMdHash, { skillMdPath: `${path}/SKILL.md` });
            const skillMdHash = mdRows[0]?.contentHash == null ? null : String(mdRows[0].contentHash);
            skillDirs.push({ oldPath: path, oldName: rest, skillMdHash });
        }
        if (skillDirs.length !== 0) {

            // 建改名映射：两域同名（旧目录名相同）共享同一新名（覆盖合并保持）；映射键为旧
            // 目录名，改写稿**按旧路径**记——同名技能的 global/project 副本正文不同，按目录名
            // 记会让后扫到的副本覆盖先扫到的、把全局技能的正文静默换成项目副本的。
            const occupied = new Set(skillDirs.map((dir) => dir.oldName));
            const renameMap = new Map<string, string>();
            const rewrittenDocs = new Map<string, string>(); // 旧目录路径 → 改写后的 SKILL.md 全文
            for (const dir of skillDirs) {
                // 取 SKILL.md 明文：blob 优先，pack 兜底（head 内容可能在 pack 内）。
                let doc: string | null = null;
                if (dir.skillMdHash != null) {
                    const inBlob = await contentStore.queryByHashes([dir.skillMdHash]);
                    const inBlobDoc = inBlob.ok ? inBlob.value.get(dir.skillMdHash) : undefined;
                    if (inBlobDoc != null) {
                        doc = inBlobDoc;
                    } else {
                        const row = (await tdbcTemplate.query<{ format: SqlValue; bytes: SqlValue; offset: SqlValue; length: SqlValue }>(VfsUnifiedPathMigrationSql.findPackMemberByHash, { contentHash: dir.skillMdHash }))[0];
                        if (row != null) {
                            const decoded = LegacyPackCodec.decodeMembers(String(row.format), LegacyPathMapping.toBytes(row.bytes), [{ offset: Number(row.offset), length: Number(row.length) }]);
                            if (decoded.ok) {
                                doc = new TextDecoder().decode(decoded.value[0]!);
                            }
                        }
                    }
                }
                const parsed = doc == null ? null : SkillFrontMatterParser.parse(doc);
                const fmName = parsed?.name ?? null;
                if (fmName != null && SKILL_ID_PATTERN.test(fmName)) {
                    // name 合规但目录名不一致 → 目录迁就 name（PRD 已决「以技能名为准」）；一致则不动。
                    if (fmName !== dir.oldName) {
                        renameMap.set(dir.oldName, fmName);
                    }
                    continue;
                }
                // 名称不合规 → 随机 name + 原中文名转 displayName（原中文名取 frontmatter name，
                // 缺省取目录名）；两域同名时复用先入库的新名，不再随机第二个。随机名 8 次重试
                // 生成并占位（`skill-xxxxxx` hex 小写；spec 示例 skill-8f3a2c 同型）。
                const existing = renameMap.get(dir.oldName);
                let newName = existing;
                for (let attempt = 0; newName == null && attempt < 8; attempt++) {
                    const candidate = `skill-${Random.uuid().replaceAll("-", "").slice(0, 6)}`;
                    if (!occupied.has(candidate)) {
                        occupied.add(candidate);
                        newName = candidate;
                    }
                }
                assert(newName != null, "[vfs-unified-path-v1] 随机技能名生成连续撞名（不可能形态，防御）");
                renameMap.set(dir.oldName, newName);
                stats.skillRandomRenames += 1;
                if (doc != null && parsed != null) {
                    rewrittenDocs.set(dir.oldPath, SkillFrontMatterRewriter.rewrite(doc, { name: newName, displayName: parsed.name ?? dir.oldName }));
                    stats.skillFrontmatterRewrites += 1;
                }
            }

            // 执行改名：entry 双列前缀改写（含根自身等值分支）+ revision 子树 path 同批改写。
            // 统一写入口（vfs 行）只认取件口：迁移体握的是迁移事务的裸连接，
            // 就地包一个只管本连接的取件口视图（仓储在视图 get 里按需构造）。
            const txRepos: TxRepositories = {
                get: (ctor, ...rest) => {
                    // 条件类型 rest 经 unknown 桥接（repository-manager.scopedTo 同款）。
                    return new ctor(tdbcTemplate, ...(rest as unknown as never[])) as never;
                },
            };
            // 迁移体握的是迁移事务的裸连接：用事务连接现造一个范围取件口，让 VFS 管理器行绑定该连接。
            const txContainer: Pickup = {
                get: ((name: MigrationTxRowName) => {
                    if (name !== "repositoryManager") {
                        const scoped = CoreContainer.openScoped(name, txContainer, tx);
                        return scoped ?? CoreContainer.get(name);
                    }
                    return txRepos;
                }) as Pickup["get"],
            };
            const vfs = CoreContainer.openScoped("vfsManager", txContainer, tx)!;
            const entryRepo = new SqliteVfsEntryRepository(tdbcTemplate);
            for (const dir of skillDirs) {
                const newName = renameMap.get(dir.oldName);
                if (newName == null || newName === dir.oldName) {
                    continue;
                }
                const newRoot = `${dir.oldPath.slice(0, dir.oldPath.length - dir.oldName.length)}${newName}`;
                const rangeEnd = Path.subtreeRangeEnd(dir.oldPath);
                await tdbcTemplate.execute(VfsUnifiedPathMigrationSql.renameRevisionSubtreePrefix, { oldPrefix: dir.oldPath, newPrefix: newRoot, rangeEnd });
                // entry 双列前缀改写（含根自身等值分支与 parent_path 同 UPDATE 派生）；
                // 失败为幽灵路径 NOT_FOUND，迁移事务内解包成抛错回滚。
                const renamedEntries = await entryRepo.updateByPrefix(dir.oldPath, newRoot);
                if (!renamedEntries.ok) {
                    return Result.err(renamedEntries.error);
                }
                stats.skillRenames += 1;
                // frontmatter 改写经统一写入口落盘并推进 entry.head_version /
                // content_hash（统一写入口自洽，head 有 revision 行）。
                const doc = rewrittenDocs.get(dir.oldPath);
                if (doc == null) {
                    continue;
                }
                const written = await vfs.save(`${newRoot}/SKILL.md`, doc);
                if (!written.ok) {
                    return Result.err(written.error);
                }
                if (written.value.changed) {
                    stats.skillVersionsAdded += 1;
                }
            }

            // 负清单键值经映射表同步改写（skill_disabled_rule 表不重建，只 UPDATE 值）。
            for (const [oldName, newName] of renameMap) {
                if (oldName === newName) {
                    continue;
                }
                await tdbcTemplate.execute(VfsUnifiedPathMigrationSql.updateSkillDisabledName, { oldName, newName });
            }
        }
        return Result.ok(undefined);
    },
} as const;
