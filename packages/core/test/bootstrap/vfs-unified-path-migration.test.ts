import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { Hash } from "../../src/api/common/util/hash.js";
import { AgentYamlCodec } from "@/api/model/agent/agent-yaml-codec.js";
import { CheckpointPayload, type CheckpointPayloadEntry } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";
import { SKILL_NAME_PATTERN } from "@/api/model/skills/skill-name.js";
import { SqliteVfsContentRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { DEFAULT_SUBAGENT_DEFINITION } from "@/api/model/agent/general-agent.js";
import { assertMinimumBaseline, NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SchemaMigrationsTable } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import {
    execLegacyVfsEntryTable,
    execFiveDomainLegacyDdl,
    FIVE_DOMAIN,
    seedFiveDomainLegacyRows,
} from "./helpers/legacy-db-fixtures.js";
import {  freshCore  } from "../helpers/fresh-core.js";

/** 打开一个内存库连接。 */
async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

/** 打开一个灌好五域旧形态数据的内存库（尚未 bootstrap）。 */
async function openLegacyFiveDomainConn(): Promise<TdbcConnection> {
    const conn = await openMemoryConn();
    await execFiveDomainLegacyDdl(conn);
    await seedFiveDomainLegacyRows(conn);
    return conn;
}

/** 便捷计数查询。 */
async function count(conn: TdbcConnection, sql: string, params: readonly unknown[] = []): Promise<number> {
    const rows = await conn.query<{ n: number }>(sql, params);
    return Number(rows[0]?.n ?? 0);
}

/** hash 常量（与夹具同源）。 */
const hashOf = (key: keyof typeof FIVE_DOMAIN.plains): string => Hash.sha256Hex(FIVE_DOMAIN.plains[key]);

/** 整库快照（全部用户表的全行 + 索引/触发器名清单）——T-MIG3 的「保持旧状态」比对面。
 * 随机技能名按 `skill-{6位hex}` 归一化成占位名后再比（两次迁移的随机 name 不同、
 * 结构与映射关系应逐表一致）。 */
async function snapshotDb(conn: TdbcConnection): Promise<string> {
    const tables = (await conn.query<{ name: string }>("SELECT name AS name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((row) => String(row.name));
    const others = (await conn.query<{ name: string }>("SELECT name AS name FROM sqlite_master WHERE type IN ('index', 'trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((row) => String(row.name));
    const parts: string[] = [];
    for (const table of tables) parts.push(`${table}=${JSON.stringify(await conn.query(`SELECT * FROM "${table}"`))}`);
    return JSON.stringify({ others, parts }).replaceAll(/skill-[0-9a-f]{6}/g, "skill-RANDOM");
}

/**
 * 迁移体辖属表的快照（T-MIG2 的「两次独立夹具迁移结果一致」比对面）。随机性归一：
 * 随机技能名与随机 agent 文件名替换成占位名；迁移体经统一写入口落盘的行带
 * Date.now() 的 mtime、随机名派生的 content_hash——这些「内容层随机」列不进比对面，
 * 结构列（path/kind/parent/head、version/path/status/source）逐行比对。bootstrap
 * 启动段 seed 的时变行（llm_provider 等）不在辖属表清单里。
 */
async function snapshotMigrationOwnedTables(conn: TdbcConnection): Promise<string> {
    const normalize = (text: string): string => text.replaceAll(/skill-[0-9a-f]{6}/g, "skill-RANDOM").replaceAll(/agent-[0-9a-f]{8}/g, "agent-RANDOM");
    const entryRows = await conn.query<{ path: string; parent_path: string; entry_kind: string; head_version: number }>(
        "SELECT path AS path, parent_path AS parent_path, entry_kind AS entry_kind, head_version AS head_version FROM vfs_entry ORDER BY path",
    );
    const revisionRows = await conn.query<{ version: number; path: string; status: string; source: string }>(
        "SELECT version AS version, path AS path, status AS status, source AS source FROM vfs_revision ORDER BY version",
    );
    const revNorm = normalize(JSON.stringify(revisionRows));
    const counts: Array<[string, number]> = [];
    // skill_register 注册表已退役（canonical DDL 不再建、skill-register-drop-v1 幂等 DROP），
    // 对账对象换成负清单表 skill_disabled_rule——legacy 链里它不被 DROP（skill-register-v1
    // 因注册表不存在而 no-op），只被 vfs-unified-path-v1 经映射表改写键名。
    for (const table of ["message_checkpoint", "checkpoint_record", "workplace_dir_rule", "workplace_file_rule", "skill_disabled_rule", "vfs_content_blob", "session_file_cache_entry"]) {
        counts.push([table, await count(conn, `SELECT COUNT(*) AS n FROM "${table}"`)]);
    }
    const others = (await conn.query<{ name: string }>("SELECT name AS name FROM sqlite_master WHERE type IN ('index', 'trigger') AND name IN ('idx_vfs_entry_parent', 'idx_vfs_entry_content_hash', 'idx_vfs_revision_path', 'trg_revision_insert_inc_blob_ref', 'trg_revision_delete_dec_blob_ref_v2', 'trg_revision_update_transfer_blob_ref_v2') ORDER BY name")).map((row) => String(row.name));
    // 排序在归一化之后做：ORDER BY path 按真实随机名排序，归一化后同名行的相对顺序
    // 在两次迁移间不稳定（skill-A/skill-Z 的字典序随机）。
    entryRows.sort((x, y) => {
        const byPath = normalize(String(x.path)).localeCompare(normalize(String(y.path)));
        // 同键（归一化后同名，如两个随机改名的 skill-RANDOM/SKILL.md）不能依赖
        // 稳定排序保留 ORDER BY 顺序——真实随机名与技能身份的绑定在两次迁移间
        // 随机，相对顺序会漂移成「两次迁移结果不一致」的假差异；head_version
        // 与身份的绑定是确定的（改名按夹具固定顺序发全局号），用它定序。
        return byPath || Number(x.head_version) - Number(y.head_version);
    });
    return normalize(JSON.stringify({ others, counts, entryRows, revNorm }));
}

/** 迁移后按路径查版本序列（version 升序）。 */
async function versionsOf(conn: TdbcConnection, path: string): Promise<Array<{ version: number; hash: string | null; status: string; source: string }>> {
    const rows = await conn.query<{ version: number; content_hash: string | null; status: string; source: string }>(
        "SELECT version AS version, content_hash AS content_hash, status AS status, source AS source FROM vfs_revision WHERE path = ? ORDER BY version",
        [path],
    );
    return rows.map((row) => ({ version: Number(row.version), hash: row.content_hash == null ? null : String(row.content_hash), status: String(row.status), source: String(row.source) }));
}

/** 深比较前剥掉 undefined 值的键（YAML 编解码往返会带上 model/runtime/tools 的
 * undefined 键位，deepStrictEqual 对「键存在值为 undefined」与「键不存在」不等价）。 */
function stripUndefined(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stripUndefined);
    if (value != null && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [key, v] of Object.entries(value)) {
            if (v !== undefined) out[key] = stripUndefined(v);
        }
        return out;
    }
    return value;
}

describe("vfs-unified-path-v1 存量迁移（T-MIG1 / T-MIG2 / T-MIG3 / T-MIG5 / T-SK2）", () => {
    it("T-MIG5：五域形态过 assertMinimumBaseline（放行不 fail-fast）并完成迁移；更老形态仍被拦", async () => {
        const conn = await openLegacyFiveDomainConn();
        const baseline = await assertMinimumBaseline(conn);
        assert.ok(baseline.ok, "五域形态（scope_key 存在）不触发 baseline fail-fast，放行至 runPending 的迁移");

        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const applied = await SchemaMigrationsTable.listAppliedIds(conn);
        assert.ok(applied.has("vfs-unified-path-v1"), "迁移在 bootstrap 事务内执行并登记");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM pragma_table_info('vfs_entry') WHERE name = 'scope_key'"), 0, "迁移后无 scope_key 列");

        const oldConn = await openMemoryConn();
        await execLegacyVfsEntryTable(oldConn);
        await SchemaMigrationsTable.ensure(oldConn);
        const oldBaseline = await assertMinimumBaseline(oldConn);
        assert.ok(!oldBaseline.ok, "更老形态（path 主键 + 无 baseline 登记）仍被拦");
        await oldConn.close();
        await conn.close();
    });

    it("T-MIG1a：五域路径映射逐条断言（含 /tmp 换算、project-meta 不与 global-meta 撞键、parent_path 派生、根行补种）", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const paths = new Set((await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry")).map((row) => String(row.path)));
        const pid = FIVE_DOMAIN.projectId;
        const sid = FIVE_DOMAIN.sessionId;
        // global 域：域内路径 → /workplace 前缀。
        assert.ok(paths.has("/workplace/笔记.md"), "global /笔记.md → /workplace/笔记.md");
        assert.ok(paths.has("/workplace"), "global 域根 '' → /workplace");
        assert.ok(paths.has("/workplace/故事"), "global /故事 目录行随映射");
        // global:meta 域：表内自带 /meta 段、原样保留。
        assert.ok(paths.has("/meta"), "global:meta /meta 原样落 /meta");
        assert.ok(paths.has("/meta/skills"), "global:meta /meta/skills 原样");
        // project 域。
        assert.ok(paths.has(`/projects/${pid}/workplace/故事/主角.md`), "project 域前拼 /projects/{pid}/workplace");
        // project:meta 域：前拼项目段、不与 global-meta 撞键。
        assert.ok(paths.has(`/projects/${pid}/meta/规范.md`), "project:meta /meta/规范.md → /projects/{pid}/meta/规范.md");
        assert.ok(paths.has(`/projects/${pid}/meta/skills`), "project:meta /meta/skills → /projects/{pid}/meta/skills");
        assert.ok(paths.has("/meta/skills") && paths.has(`/projects/${pid}/meta/skills`), "project-meta 与 global-meta 同形路径并存不撞 UNIQUE(path)");
        // session 域：含 /tmp → workplace/tmp 换算。
        assert.ok(paths.has(`/projects/${pid}/sessions/${sid}/workplace/大纲.md`), "session /大纲.md → 会话 workplace 根下");
        assert.ok(paths.has(`/projects/${pid}/sessions/${sid}/workplace/tmp/scratch.md`), "/tmp/scratch.md → workplace/tmp/scratch.md");
        assert.ok(paths.has(`/projects/${pid}/sessions/${sid}/workplace/空文件.md`), "无 revision 的文件行照样搬入");
        // 孤儿保留版：按指针快照换算落会话 workplace 根。
        assert.ok(paths.has(`/projects/${pid}/sessions/${sid}/workplace/被删文件.md`) === false, "孤儿版本不产生 entry 行（entry 行在才搬）");
        // 补种目录链与根行。
        for (const dir of ["/", "/projects", `/projects/${pid}`, `/projects/${pid}/meta`, `/projects/${pid}/workplace`, `/projects/${pid}/sessions`, `/projects/${pid}/sessions/${sid}`, `/projects/${pid}/sessions/${sid}/meta`, `/projects/${pid}/sessions/${sid}/workplace`, "/meta/agents"]) {
            assert.ok(paths.has(dir), `补种目录行 ${dir}`);
        }
        const root = (await conn.query<{ kind: string; parent: string; head: number }>("SELECT entry_kind AS kind, parent_path AS parent, head_version AS head FROM vfs_entry WHERE path = '/'"))[0]!;
        assert.equal(String(root.kind), "directory");
        assert.equal(String(root.parent), "");
        assert.equal(Number(root.head), 0, "根行口径：directory + parent_path='' + head_version=0");
        // parent_path 派生抽查：第一层 = '/'，深层 = dirname。
        const parentChecks = await conn.query<{ path: string; parent: string }>(
            "SELECT path AS path, parent_path AS parent FROM vfs_entry WHERE path IN ('/workplace/笔记.md', '/projects/proj-1/sessions/sess-1/workplace/tmp/scratch.md', '/meta/skills')",
        );
        const parentByPath = new Map(parentChecks.map((row) => [String(row.path), String(row.parent)]));
        assert.equal(parentByPath.get("/workplace/笔记.md"), "/workplace");
        assert.equal(parentByPath.get("/projects/proj-1/sessions/sess-1/workplace/tmp/scratch.md"), "/projects/proj-1/sessions/sess-1/workplace/tmp");
        assert.equal(parentByPath.get("/meta/skills"), "/meta");
        await conn.close();
    });

    it("T-MIG1b：版本序列经 rev_map 一一对应、content_hash 不变、悬空 head 补头、frontmatter 改写豁免条款", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const pid = FIVE_DOMAIN.projectId;
        const sid = FIVE_DOMAIN.sessionId;

        // 未受改名影响的文件：版本序列一一对应 + content_hash 不变 + source 统一 'user'（存量无来源信息，spec 步骤 3）。
        const notes = await versionsOf(conn, "/workplace/笔记.md");
        assert.deepEqual(notes.map((row) => row.version), [1], "global /笔记.md 版本重编号为全局 1 号");
        assert.equal(notes[0]!.hash, hashOf("g1"));
        assert.equal(notes[0]!.source, "user");
        const outline = await versionsOf(conn, `/projects/${pid}/sessions/${sid}/workplace/大纲.md`);
        assert.deepEqual(outline.map((row) => row.version), [10, 11], "sess-1 /大纲.md 两版本按 mtime 序重编号 10/11");
        assert.deepEqual(outline.map((row) => row.hash), [hashOf("s1a"), hashOf("s1b")], "版本序列内容 hash 不变");
        const scratch = await versionsOf(conn, `/projects/${pid}/sessions/${sid}/workplace/tmp/scratch.md`);
        assert.deepEqual(scratch.map((row) => row.version), [12], "/tmp 版本随统一映射换算到 workplace/tmp 路径");
        const keptOrphan = await versionsOf(conn, `/projects/${pid}/sessions/${sid}/workplace/被删文件.md`);
        assert.deepEqual(keptOrphan.map((row) => row.version), [14], "孤儿有指针引用的版本按快照换算保留并占全局 14 号（路径取 M3-18 定序第一条 = msg-1 的快照，非 msg-2 的 /重命名后的文件.md）");

        // 悬空 head 补头：entry 16 旧 head=5（不存在）→ 补头为该 entry 现存最大新号 7。
        const protagonistHead = Number((await conn.query<{ head: number }>("SELECT head_version AS head FROM vfs_entry WHERE path = ?", [`/projects/${pid}/workplace/故事/主角.md`]))[0]!.head);
        assert.equal(protagonistHead, 7, "悬空 head（旧 5 指向不存在的 version）以现存最大新号 7 补头");
        assert.equal((await versionsOf(conn, `/projects/${pid}/workplace/故事/主角.md`)).length, 1, "补头不产生新版本行");
        // 无任何 revision 的文件行 → head_version=0。
        const emptyHead = Number((await conn.query<{ head: number }>("SELECT head_version AS head FROM vfs_entry WHERE path = ?", [`/projects/${pid}/sessions/${sid}/workplace/空文件.md`]))[0]!.head);
        assert.equal(emptyHead, 0, "无历史文件行置 head_version=0");

        // 孤儿无指针 / 快照 NULL / 会话行已删三类被丢弃：全局号 15 起由迁移体新版本占用
        //（技能改写 3：两域翻译技能 + mixed_dir；智能体 4）——版本只在保存 / 检查点 / 导入 /
        // 整树拷贝时记，启动段 seed 的 agent-config SKILL.md 走 write 不记版本。
        const maxVersion = Number((await conn.query<{ m: number }>("SELECT MAX(version) AS m FROM vfs_revision"))[0]!.m);
        assert.equal(maxVersion, 21, "版本终态 = rev_map 14 + 技能改写 3 + 智能体 4 = 21（启动段 seed 不记版本）");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM vfs_revision"), 21);

        // frontmatter 改写豁免条款：改名技能 head hash = 改写后明文 hash，其余版本不变。
        // 目标锁定「翻译技能」的新目录：两域同名共享同一随机名，先取项目副本目录名
        //（项目域只有翻译技能一个随机改名目录），再查 global 域同名目录。
        const projSkillName = String((await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry WHERE entry_kind = 'directory' AND path LIKE '/projects/%/meta/skills/skill-%'"))[0]!.path).split("/").at(-1)!;
        const renamedSkillMd = `/meta/skills/${projSkillName}/SKILL.md`;
        const renamedVersions = await versionsOf(conn, renamedSkillMd);
        assert.equal(renamedVersions.length, 3, "改名技能 = 旧 2 版本 + frontmatter 改写新版本");
        assert.deepEqual(renamedVersions.slice(0, 2).map((row) => row.hash), [hashOf("skGOld"), hashOf("skG")], "旧版本 hash 原样保留");
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const headPlainResult = await store.queryByHashes([renamedVersions.at(-1)!.hash!]);
        const headPlain = headPlainResult.ok ? headPlainResult.value.get(renamedVersions.at(-1)!.hash!) : undefined;
        assert.ok(headPlain != null);
        assert.equal(Hash.sha256Hex(headPlain), renamedVersions.at(-1)!.hash, "head 版本 hash = 改写后 frontmatter 明文 hash（豁免条款）");
        const entryHead = Number((await conn.query<{ head: number }>("SELECT head_version AS head FROM vfs_entry WHERE path = ?", [renamedSkillMd!]))[0]!.head);
        assert.equal(entryHead, renamedVersions.at(-1)!.version, "entry.head_version 推进到改写新版本（统一写入口自洽）");
        // 改名技能子树的 revision path 与 entry path 一致（步骤 7 同步改写的回归锁）。
        const mismatch = await count(
            conn,
            `SELECT COUNT(*) AS n FROM vfs_entry e WHERE e.entry_kind = 'file' AND e.head_version != 0
         AND (SELECT r.path FROM vfs_revision r WHERE r.version = e.head_version) != e.path`,
        );
        assert.equal(mismatch, 0, "全部文件行的 head revision path 与 entry.path 一致");
        await conn.close();
    });

    it("T-SK2：中文技能随机 name + displayName 保留 + 两域同名映射同一新 name + 禁用清单键改写 + 目录迁就 name", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const pid = FIVE_DOMAIN.projectId;

        // 两域同名的「翻译技能」映射到同一个新随机 name（覆盖合并保持）。
        const globalSkillDir = (await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry WHERE entry_kind = 'directory' AND path LIKE '/meta/skills/skill-%'"))[0]!;
        const projectSkillDir = (await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry WHERE entry_kind = 'directory' AND path LIKE '/projects/%/meta/skills/skill-%'"))[0]!;
        const globalName = String(globalSkillDir.path).split("/").at(-1)!;
        const projectName = String(projectSkillDir.path).split("/").at(-1)!;
        assert.match(globalName, /^skill-[0-9a-f]{6}$/, "随机 name 形如 skill-8f3a2c（spec 示例同型）");
        assert.equal(projectName, globalName, "两域同名映射到同一个新 name");

        // head 解码：frontmatter name = 新随机 name、displayName = 原中文名（$旧中文名 引用的命中基础）。
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        for (const dirPath of [String(globalSkillDir.path), String(projectSkillDir.path)]) {
            const head = Number((await conn.query<{ head: number }>("SELECT head_version AS head FROM vfs_entry WHERE path = ?", [`${dirPath}/SKILL.md`]))[0]!.head);
            const rev = (await conn.query<{ hash: string; path: string }>("SELECT content_hash AS hash, path AS path FROM vfs_revision WHERE version = ?", [head]))[0]!;
            assert.equal(String(rev.path), `${dirPath}/SKILL.md`, "改名技能 head 版本行 path 与 entry 同步（含 project 副本）");
            const plainResult = await store.queryByHashes([String(rev.hash)]);
            const plain = plainResult.ok ? plainResult.value.get(String(rev.hash)) : undefined;
            assert.ok(plain != null);
            const fm = SkillFrontMatterParser.parse(plain);
            assert.equal(fm.valid, true, "改写后的 frontmatter 合法");
            assert.equal(fm.name, globalName, "frontmatter name = 新随机 name（不产生 name≠目录名的 invalid 技能）");
            assert.equal(fm.displayName, "翻译技能", "原中文名写入 displayName");
            assert.ok(SKILL_NAME_PATTERN.test("翻译技能"), "宽字符集口径放行旧中文名 token——$翻译技能 引用经 displayName 仍可命中");
        }

        // name 合规但目录名不一致 → 目录迁就 name（other-legal），okskill 不动。
        const legalPath = (await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry WHERE entry_kind = 'directory' AND path = '/meta/skills/other-legal'"))[0]!;
        assert.ok(legalPath != null, "legal-name 目录迁就 frontmatter name → other-legal");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE '/meta/skills/legal-name%'"), 0, "旧目录 legal-name 不残留");
        assert.ok((await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry WHERE path = '/meta/skills/okskill'"))[0] != null, "合规且一致的 okskill 不动");
        // mixed_dir（含下划线不合规）随机改名。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE path LIKE '/meta/skills/mixed_dir%'"), 0, "不合规目录名 mixed_dir 已改名");
        const mixedRenamed = await count(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind = 'directory' AND path LIKE '/meta/skills/skill-%' AND path != ?", [String(globalSkillDir.path)]);
        assert.equal(mixedRenamed, 1, "mixed_dir 获得独立的随机新目录");

        // 禁用清单键经映射表改写（skill-renamer 只 UPDATE skill_disabled_rule 的键值）：
        // 注册表已退役（canonical DDL 不建 skill_register，skill-register-v1 自检 no-op），
        // 禁用行留在负清单表里——行存在即禁用，旧中文名键不再存在。
        const disabled = (await conn.query<{ name: string }>("SELECT skill_name AS name FROM skill_disabled_rule WHERE scope_key = ?", [`project:${pid}`]))[0]!;
        assert.equal(String(disabled.name), globalName, "负清单键改写为新 name（行存在即禁用，不得重新打开）");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM skill_disabled_rule WHERE skill_name = '翻译技能'"), 0, "旧中文名键不再存在");
        await conn.close();
    });

    it("T-MIG1c：智能体定义文件化——tools 清洗、general 落文件、表退役", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const agentFiles = (await conn.query<{ path: string }>("SELECT path AS path FROM vfs_entry WHERE path LIKE '/meta/agents/%' ORDER BY path")).map((row) => String(row.path));
        assert.equal(agentFiles.length, 4, "3 个 agent 定义 + general.yaml 共 4 个文件");

        // 迁移后无任何定义引用 "agent" 工具名（步骤 8 清洗的回归锁）。
        let denyKeptCurl = false;
        let allowRemovedTools = false;
        for (const filePath of agentFiles) {
            const head = Number((await conn.query<{ head: number }>("SELECT head_version AS head FROM vfs_entry WHERE path = ?", [filePath]))[0]!.head);
            const rev = (await conn.query<{ hash: string }>("SELECT content_hash AS hash FROM vfs_revision WHERE version = ?", [head]))[0]!;
            const plainResult = await store.queryByHashes([String(rev.hash)]);
            const plain = plainResult.ok ? plainResult.value.get(String(rev.hash)) : undefined;
            assert.ok(plain != null);
            assert.ok(!plain.includes('"agent"') && !plain.includes("- agent"), `${filePath} 不再引用退役 agent 工具名`);
            if (plain.includes("curl")) denyKeptCurl = true;
            const decoded = AgentYamlCodec.decode(plain);
            assert.ok(decoded.ok, `${filePath} YAML 可解码`);
            if (decoded.value.tools == null && decoded.value.name === "研究助手") allowRemovedTools = true;
            if (decoded.value.name === "审稿助手") {
                assert.equal(decoded.value.tools?.allow, undefined, "deny 摘 agent 后 allow 键消失");
                assert.deepEqual(decoded.value.tools?.deny, ["curl"], "deny 摘 agent 后保留 curl");
                denyKeptCurl = true;
            }
        }
        assert.ok(denyKeptCurl, "deny 摘除 agent 后非 agent 条目原样保留");
        assert.ok(allowRemovedTools, "allow 摘空后整个 tools 字段删除（回落全部可用）");

        // general.yaml：解码 = 出厂定义；且 entry.head_version 指向 revision 且 path 一致（统一写入口自洽）。
        const generalHead = Number((await conn.query<{ head: number }>("SELECT head_version AS head FROM vfs_entry WHERE path = '/meta/agents/general.yaml'"))[0]!.head);
        const generalRev = (await conn.query<{ hash: string; path: string }>("SELECT content_hash AS hash, path AS path FROM vfs_revision WHERE version = ?", [generalHead]))[0]!;
        assert.equal(String(generalRev.path), "/meta/agents/general.yaml");
        const generalPlainResult = await store.queryByHashes([String(generalRev.hash)]);
        const generalPlain = generalPlainResult.ok ? generalPlainResult.value.get(String(generalRev.hash)) : undefined;
        assert.ok(generalPlain != null);
        const generalDef = AgentYamlCodec.decode(generalPlain);
        assert.ok(generalDef.ok);
        assert.deepEqual(stripUndefined(generalDef.value), stripUndefined(DEFAULT_SUBAGENT_DEFINITION), "general.yaml 内容 = DEFAULT_SUBAGENT_DEFINITION");

        // agent_definition 表退役。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'agent_definition'"), 0, "agent_definition 表已 DROP");
        await conn.close();
    });

    it("T-MIG1d：规则表落位——meta 域无 /meta/meta 双段、global-meta 原样、join 不中丢弃、冗余索引退役", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const pid = FIVE_DOMAIN.projectId;
        const sid = FIVE_DOMAIN.sessionId;
        const dirRules = (await conn.query<{ p: string }>("SELECT dir_path AS p FROM workplace_dir_rule ORDER BY dir_path")).map((row) => String(row.p));
        assert.ok(dirRules.includes("/workplace/正文"), "global /正文 → /workplace/正文");
        assert.ok(dirRules.includes("/meta/skills/大纲循环"), "global:meta /meta/skills/大纲循环 原样落 /meta 下");
        assert.ok(dirRules.includes(`/projects/${pid}/workplace/故事`), "project /故事 → /projects/{pid}/workplace/故事");
        assert.ok(dirRules.includes(`/projects/${pid}/meta/规范`), "project:meta /meta/规范 前拼项目段（而非 /meta/meta）");
        assert.ok(dirRules.includes(`/projects/${pid}/sessions/${sid}/workplace/正文`), "session:{sid} 经 chat_session 补 pid");
        assert.ok(!dirRules.some((path) => path.includes("/meta/meta")), "无 /meta/meta 双段错位行");
        assert.equal(dirRules.length, 5, "已删项目/会话的规则行被丢弃（7 旧行 − 2 丢弃 = 5）");
        const fileRules = (await conn.query<{ p: string }>("SELECT path AS p FROM workplace_file_rule")).map((row) => String(row.p));
        assert.deepEqual(fileRules, ["/workplace/笔记.md"], "file rule 键列改 path 且随域映射");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_skill_disabled_scope'"), 0, "skills 冗余索引已显式 DROP（步骤 11）");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name IN ('idx_workplace_dir_scope', 'idx_workplace_file_scope')"), 0, "workplace 冗余索引随表重建消失");
        await conn.close();
    });

    it("T-MIG1e：检查点紧凑化——payload 反解逐锚点断言、三类剔除计数、指针表退役", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const sid = FIVE_DOMAIN.sessionId;

        const readEntries = async (messageId: string): Promise<readonly CheckpointPayloadEntry[]> => {
            const rows = await conn.query<{ payload: string }>(
                "SELECT cr.payload AS payload FROM message_checkpoint mc JOIN checkpoint_record cr ON cr.record_hash = mc.record_hash WHERE mc.session_id = ? AND mc.message_id = ?",
                [sid, messageId],
            );
            return CheckpointPayload.decode(String(rows[0]!.payload));
        };
        // msg-1：大纲(11) + tmp/scratch(12) + 被删文件(14)，悬空指针 777:9 剔除。
        const msg1 = await readEntries("msg-1");
        assert.deepEqual(msg1.map((entry) => [entry.path, entry.version]), [
            ["大纲.md", 11],
            ["tmp/scratch.md", 12],
            ["被删文件.md", 14],
        ], "msg-1 payload：entry 在按映射 path、孤儿按快照换算（含 /tmp → tmp）、悬空指针剔除");
        // msg-2：快照 NULL 孤儿（9003:1）与悬空指针（888:4）剔除，只余大纲 + M3-18 的
        // 第二锚点条目——同一孤儿 (9001,1) 在本锚点的自身快照 /重命名后的文件.md，
        // payload 反解按各指针自身快照换算、不依赖 rev_map.path 单值（rev_map.path 取
        // msg-1 定序第一条 /被删文件.md，见 T-MIG1a 的孤儿 entry 断言）。
        const msg2 = await readEntries("msg-2");
        assert.deepEqual(msg2.map((entry) => [entry.path, entry.version]), [
            ["大纲.md", 11],
            ["重命名后的文件.md", 14],
        ], "msg-2 payload：NULL 快照与悬空指针剔除、多锚点同孤儿按自身快照反解（M3-18）");
        // msg-s2： sess-2 单条目。
        const msgS2 = await conn.query<{ payload: string }>(
            "SELECT cr.payload AS payload FROM message_checkpoint mc JOIN checkpoint_record cr ON cr.record_hash = mc.record_hash WHERE mc.session_id = ? AND mc.message_id = ?",
            [FIVE_DOMAIN.sessionIdB, "msg-s2"],
        );
        assert.deepEqual(CheckpointPayload.decode(String(msgS2[0]!.payload)).map((entry) => [entry.path, entry.version]), [["章节.md", 13]]);
        // msg-g1：孤儿会话行已删 + 悬空指针全部剔除 → 空 payload 锚点保留。
        const msgG1 = await conn.query<{ payload: string }>(
            "SELECT cr.payload AS payload FROM message_checkpoint mc JOIN checkpoint_record cr ON cr.record_hash = mc.record_hash WHERE mc.session_id = ?",
            [FIVE_DOMAIN.sessionGoneId],
        );
        assert.deepEqual(CheckpointPayload.decode(String(msgG1[0]!.payload)), [], "S-10：锚点会话行已删的条目剔除后锚点保留空记录");

        // 同树去重：msg-1 与 msg-2 树不同（3 条 vs 2 条）各自 record；锚点 4 行。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM message_checkpoint"), 4);
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM checkpoint_record"), 4, "四种不同树状态各存一份 record");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'message_checkpoint_file'"), 0, "指针表已退役");
        // 锚点表形态：record_hash 列存在（重建）。
        const cols = (await conn.query<{ name: string }>("SELECT name AS name FROM pragma_table_info('message_checkpoint')")).map((row) => String(row.name));
        assert.ok(cols.includes("record_hash"), "锚点表带 record_hash 列");
        await conn.close();
    });

    it("T-MIG1f：blob 计数等式与孤儿清理、pack 抽回（被引用成员物化、零引用不物化）、file_cache 清空", async () => {
        const conn = await openLegacyFiveDomainConn();
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        const pid = FIVE_DOMAIN.projectId;
        const sid = FIVE_DOMAIN.sessionId;

        // S-1 精确等式：每 hash ref_count = COUNT(revision)，blob 行存在 ⟺ ref_count>0 或 entry 引用。
        const violations = Number((await conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_content_blob b
         WHERE b.ref_count != (SELECT COUNT(*) FROM vfs_revision r WHERE r.content_hash = b.content_hash)
            OR (b.ref_count <= 0 AND NOT EXISTS (SELECT 1 FROM vfs_entry e WHERE e.content_hash = b.content_hash))`,
        ))[0]!.n);
        assert.equal(violations, 0, "blob ref_count 精确等式与存在性等式成立（计数偏高已被步骤 10 重算归真）");
        // 孤儿丢弃引发的无引用 blob 已清理；被引用 blob 保留。
        for (const key of ["orphanLost", "orphanNull", "orphanSessionGone", "blobOrphan", "unusedPack"] as const) {
            assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM vfs_content_blob WHERE content_hash = ?", [hashOf(key)]), 0, `${key} 的 blob 已按无引用口径清理/未物化`);
        }
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM vfs_content_blob WHERE content_hash = ?", [hashOf("g1")]), 1, "在用 blob 保留");

        // 打包抽回：被引用成员（orphanKept）物化成 blob 且明文可读；pack 两表退役。
        const keptPlainResult = await new SqliteVfsContentRepository(new TdbcTemplate(conn)).queryByHashes([hashOf("orphanKept")]);
        const keptPlain = keptPlainResult.ok ? keptPlainResult.value.get(hashOf("orphanKept")) : undefined;
        assert.ok(keptPlain != null, "pack 内被引用成员已抽回（active 且 blob 缺失由步骤 9 兜住）");
        assert.equal(keptPlain, FIVE_DOMAIN.plains.orphanKept);
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('vfs_content_pack', 'vfs_content_pack_member')"), 0, "pack 两表已 DROP");

        // 版本行数终态对账（校验①的等式，启动段 seed 的 agent-config 走 write 不记版本）：rev_map 14 + 技能改写 3 + 智能体 4 = 21。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM vfs_revision"), 21);
        // 文件行数对账：旧文件行 12 + 智能体落盘 4 + seed 段 agent-config 1 = 17；目录行 = 搬入 ∪ 补种 ∪ /meta/agents ∪ seed 目录链。
        const fileRows = await count(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind = 'file'");
        assert.equal(fileRows, 17, "文件行 = 旧文件行 12 + 智能体定义 4 + seed 段 agent-config 1");
        const dirRows = await count(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind = 'directory'");
        assert.ok(dirRows >= 25, `目录行 ≥ 搬入 16 ∪ 补种集（根/全局/项目/会话链）∪ /meta/agents，实测 ${dirRows}（seed 目录链另加）`);
        // file_cache 已清空（步骤 11），旧相对路径键不再存在。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM session_file_cache_entry"), 0, "file_cache 存量行已清空（重建成本 = 一次重读）");
        // 死列不再存在。
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM pragma_table_info('vfs_entry') WHERE name IN ('content', 'scope_key', 'ref_count')"), 0, "content 死列与 scope_key 不存在");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM pragma_table_info('vfs_revision') WHERE name = 'ref_count'"), 0, "revision 旧 ref_count 列不存在");
        void pid;
        void sid;
        await conn.close();
    });

    it("T-MIG2：新装库迁移 no-op 且登记；已迁移库重跑幂等；两次独立夹具迁移结果一致", async () => {
        // 新装库：bootstrap 全新路径 → 迁移自检 no-op 且登记（种子段种的根行之外，
        // seed 还会建 /meta 链目录行——迁移 no-op 的判据是「无迁移产物形态」而非「只有根行」）。
        const fresh = await openMemoryConn();
        await NovelMasterBootstrap.init(fresh);
        assert.ok((await SchemaMigrationsTable.listAppliedIds(fresh)).has("vfs-unified-path-v1"), "新装库迁移登记");
        const rootRow = (await fresh.query<{ kind: string; parent: string; head: number }>("SELECT entry_kind AS kind, parent_path AS parent, head_version AS head FROM vfs_entry WHERE path = '/'"))[0]!;
        assert.equal(String(rootRow.kind), "directory");
        assert.equal(String(rootRow.parent), "");
        assert.equal(Number(rootRow.head), 0, "新装库根行存在且口径正确（迁移 no-op 不改写）");

        // 两个独立夹具库各自迁移 → 确定性一致。
        const connA = await openLegacyFiveDomainConn();
        const connB = await openLegacyFiveDomainConn();
        await NovelMasterBootstrap.init(connA);
        await NovelMasterBootstrap.init(connB);
        const snapshotA = await snapshotMigrationOwnedTables(connA);
        const snapshotB = await snapshotMigrationOwnedTables(connB);
        assert.equal(snapshotA, snapshotB, "同一夹具两次迁移对迁移体辖属表逐表一致（随机名生成不影响结构一致性——内容层随机名除外）");

        // 已迁移库重跑 bootstrap（快路径 runPending）→ 登记判重 skip，迁移体 no-op 不再改写。
        const beforeRerun = await snapshotMigrationOwnedTables(connA);
        await NovelMasterBootstrap.init(connA);
        assert.equal(await snapshotMigrationOwnedTables(connA), beforeRerun, "已迁移库重跑 no-op");
        // 迁移体对新形态库直跑也是 no-op（幂等自检，不依赖登记判重）。
        await connA.transaction(async (tx) => {
            const { VfsUnifiedPathV1 } = await import("../../src/internal/bootstrap/schema-migrations/vfs-unified-path-v1/index.js");
            await VfsUnifiedPathV1.up(tx);
        });
        assert.equal(await snapshotMigrationOwnedTables(connA), beforeRerun, "迁移体对新形态自检 no-op（可重入）");
        await fresh.close();
        await connA.close();
        await connB.close();
    });

    it("T-MIG3：步骤 9 注入失败 → bootstrap 事务回滚、夹具与迁移前逐表一致；重新执行成功", async () => {
        const conn = await openLegacyFiveDomainConn();
        const before = await snapshotDb(conn);
        // 失败注入走 bootstrap 的显式 hooks 参数（核心层同一份代码要在手机端打包，不能用 node:async_hooks），
        // 调用链把它一路传到迁移体步骤 9 的步骤通知。
        await assert.rejects(
            () => NovelMasterBootstrap.init(conn, {
                onStep: (step) => {
                    if (step === "9") throw new Error("injected-step9-failure");
                },
            }),
            (error: unknown) => error instanceof Error && error.message.includes("injected-step9-failure"),
            "注入的步骤 9 失败沿 bootstrap 冒泡",
        );
        assert.equal(await snapshotDb(conn), before, "回滚后夹具与迁移前逐表一致（表、索引、触发器、全行数据）");

        // 重新执行成功（单事务可重入：重跑从零开始）。
        freshCore(conn); // di 测试改道：bootstrap 种技能经 CoreContainer 取当代 conn 条目，装一代必须先于 init
        await NovelMasterBootstrap.init(conn);
        assert.ok((await SchemaMigrationsTable.listAppliedIds(conn)).has("vfs-unified-path-v1"), "重跑迁移成功并登记");
        assert.equal(await count(conn, "SELECT COUNT(*) AS n FROM pragma_table_info('vfs_entry') WHERE name = 'scope_key'"), 0);
        await conn.close();
    });
});
