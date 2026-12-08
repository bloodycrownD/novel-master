/**
 * vfs-unified-path-v1 真机库副本迁移验证（spec §6.2，Step 18 / T-MIG4 / T-RB1b）。
 *
 * .perf.ts 不入常规套件，tsx 手动运行：
 *   npx tsx --tsconfig tsconfig.test.json test/vfs-migration-verify.perf.ts verify <正本库路径>
 *   npx tsx --tsconfig tsconfig.test.json test/vfs-migration-verify.perf.ts crash <库副本路径> <中断步骤号>
 *
 * verify 模式全程不写正本：自己把正本三件（主文件 + wal + shm）复制到 tmp/vfs-mig-verify/
 * 下，迁移走真实 bootstrap 链路（NovelMasterBootstrap.init，含慢路径 DDL → runPending
 * → align → 索引收口 → seed → 事务外 seed 与启动维护段）。比对预期（rev_map 重编号、
 * 分域路径映射、检查点反解、规则表映射）按 spec §6.1 步骤 2/4/5/6 的口径在本脚本内
 * 独立重建，不 import 迁移体实现——避免「用被测物的映射函数验证被测物」的循环论证。
 *
 * 启动维护段（Maintenance.runAllAtStartup）与事务外 seed 是 bootstrap 全链路的一部分：
 * version-cleanup 可能收走「非当前且不被存活锚点引用」的版本、checkpoint-backfill 可能
 * 给无锚点会话补点、BuiltinSkills.seed 可能换掉 agent-config 模板——这三类差异在比对中
 * 单独归因计数，不与迁移体缺陷混报。
 *
 * @module performance/vfs-migration-verify
 */

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { TdbcOpen } from "@/internal/infra/tdbc/index.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap } from "@/internal/bootstrap/novel-master-bootstrap.js";
import { MessageCheckpointFactory } from "@/api/factory/message-checkpoint/message-checkpoint-factory.js";
import { CheckpointPayload } from "@/internal/domain/component/message-checkpoint/checkpoint-payload.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { SKILL_ID_PATTERN } from "@/api/model/skills/skill-name.js";
import { SkillFrontMatter } from "@/internal/domain/component/skills/parse-skill-front-matter.js";
import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { SerializationDecode } from "@/api/common/serialization/decode.js";
import { agentDefinitionSchema } from "@/internal/domain/model/agent/agent-definition.schema.js";
import { DEFAULT_SUBAGENT_DEFINITION } from "@/api/model/agent/general-agent.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { LegacyPackCodec } from "@/internal/bootstrap/schema-migrations/vfs-unified-path-v1/legacy-pack-codec.js";

/** 验证工作目录（相对 packages/core；正本副本 / crash 副本 / 空库 / 报告都在这里）。 */
const WORK_DIR = "../../tmp/vfs-mig-verify";
/** 每会话最多抽验的检查点数（最早 + 最近 + 中间均布）。 */
const ROLLBACK_ANCHORS_PER_SESSION = 5;
/** 回滚抽验会话数：fork/copy 派生优先（可得时）+ 补足普通会话。 */
const ROLLBACK_SESSIONS = 3;

/**
 * fork/copy 派生会话判定（与生产写入链同源）：fork 会话由 message.service 写入
 * `{原标题}_ckpt_{n}` 标题且 parentSessionId=null（P2-13），copy 会话带
 * copy_source_session_id；`parent_session_id` 非空是 subagent 子会话（createSubSession
 * 链写入），不是 fork 派生——旧报告曾把它误标为 fork，此处以写入链为准。
 */
const derivedKind = (session: { title: string; copySource: string | null }): "fork" | "copy" | null => {
    if (session.copySource != null) return "copy";
    if (/_ckpt_\d+$/.test(session.title)) return "fork";
    return null;
};

type Row = Record<string, unknown>;
type CheckResult = { id: string; ok: boolean; detail: string };

const num = (v: unknown): number => Number(v);
const orNull = (v: unknown): string | null => (v == null ? null : String(v));

async function openDb(dbPath: string): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME, filename: dbPath });
}

const q = async <T extends Row>(conn: TdbcConnection, sql: string, params: readonly unknown[] = []): Promise<T[]> => conn.query<T>(sql, [...params]);

/** blob 优先、pack 兜底取明文（旧库 SKILL.md 可能仍在 pack 内，迁移体 readPlainByHash 同口径）。 */
async function readPlainByHash(conn: TdbcConnection, store: SqliteVfsContentStore, hash: string): Promise<string | null> {
    const inBlob = await store.get(hash);
    if (inBlob.ok) return inBlob.value;
    const pack = (await q<Row>(conn, "SELECT p.format AS format, p.bytes AS bytes, m.offset AS offset, m.length AS length FROM vfs_content_pack_member m JOIN vfs_content_pack p ON p.pack_id = m.pack_id WHERE m.content_hash = ?", [hash]))[0];
    if (pack == null) return null;
    const decoded = LegacyPackCodec.decodeMembers(String(pack.format), toBytes(pack.bytes), [{ offset: num(pack.offset), length: num(pack.length) }]);
    return decoded.ok ? new TextDecoder().decode(decoded.value[0]!) : null;
}

function toBytes(value: unknown): Uint8Array {
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return new Uint8Array(value as number[]);
    throw new Error("blob bytes 的 driver 返回类型不可识别");
}

/** 子树范围扫描上界：对「前缀 + /」整体取末字节 +1（spec §3.1 后继公式，'/ch' → '/ch0'）。 */
const rangeEnd = (prefix: string): string => prefix + "0";

// ---------------------------------------------------------------------------
// 基线导出（spec §6.2 步骤 2）
// ---------------------------------------------------------------------------

type BaseEntry = { entryId: number; scopeKey: string; path: string; entryKind: string; contentHash: string | null; headVersion: number; mtimeMs: number };
type BaseRev = { entryId: number; version: number; contentHash: string | null; status: string; mtimeMs: number };
type BasePtr = { sessionId: string; messageId: string; entryId: number; version: number; snapshot: string | null };

interface Baseline {
    dbPath: string;
    userVersion: number;
    entries: BaseEntry[];
    revisions: BaseRev[];
    anchors: { sessionId: string; messageId: string; createdAtMs: number }[];
    pointers: BasePtr[];
    dirRules: Row[];
    fileRules: Row[];
    disabledSkills: Row[];
    agentRows: { agentId: string; promptsJson: string }[];
    blobs: { contentHash: string; refCount: number }[];
    packMemberCount: number;
    sessionProjects: Map<string, string>;
    sessions: Map<string, { pid: string; title: string; parentSid: string | null; copySource: string | null }>;
    /** 消息 id → seq（回滚 mode 的 prior 锚点定位用）。 */
    messageSeq: Map<string, number>;
    sizeBefore: { main: number; wal: number; shm: number };
}

async function exportBaseline(dbPath: string, conn: TdbcConnection): Promise<Baseline> {
    const uv = await q<{ user_version: number }>(conn, "PRAGMA user_version");
    const sessionRows = await q<{ id: string; projectId: string; title: string; parentSid: string | null; copySource: string | null }>(
        conn, "SELECT id, project_id AS projectId, title, parent_session_id AS parentSid, copy_source_session_id AS copySource FROM chat_session",
    );
    const sizeOf = (p: string): number => { try { return statSync(p).size; } catch { return 0; } };
    return {
        dbPath,
        userVersion: num(uv[0]?.user_version),
        entries: (await q<Row>(conn, "SELECT entry_id AS entryId, scope_key AS scopeKey, path, entry_kind AS entryKind, content_hash AS contentHash, head_version AS headVersion, mtime_ms AS mtimeMs FROM vfs_entry"))
            .map((r) => ({ entryId: num(r.entryId), scopeKey: String(r.scopeKey), path: String(r.path), entryKind: String(r.entryKind), contentHash: orNull(r.contentHash), headVersion: num(r.headVersion), mtimeMs: num(r.mtimeMs) })),
        revisions: (await q<Row>(conn, "SELECT entry_id AS entryId, version, content_hash AS contentHash, status, mtime_ms AS mtimeMs FROM vfs_revision"))
            .map((r) => ({ entryId: num(r.entryId), version: num(r.version), contentHash: orNull(r.contentHash), status: String(r.status), mtimeMs: num(r.mtimeMs) })),
        anchors: (await q<Row>(conn, "SELECT session_id AS sessionId, message_id AS messageId, created_at_ms AS createdAtMs FROM message_checkpoint"))
            .map((r) => ({ sessionId: String(r.sessionId), messageId: String(r.messageId), createdAtMs: num(r.createdAtMs) })),
        pointers: (await q<Row>(conn, "SELECT session_id AS sessionId, message_id AS messageId, entry_id AS entryId, revision_version AS version, path AS snapshot FROM message_checkpoint_file"))
            .map((r) => ({ sessionId: String(r.sessionId), messageId: String(r.messageId), entryId: num(r.entryId), version: num(r.version), snapshot: orNull(r.snapshot) })),
        dirRules: await q<Row>(conn, "SELECT scope_key AS scopeKey, logical_path AS logicalPath, rule_enabled AS ruleEnabled, sort_field AS sortField, sort_order AS sortOrder, head_count AS headCount, tail_count AS tailCount, fill_policy AS fillPolicy FROM workplace_dir_rule"),
        fileRules: await q<Row>(conn, "SELECT scope_key AS scopeKey, logical_path AS logicalPath, inclusion_mode AS inclusionMode FROM workplace_file_rule"),
        disabledSkills: await q<Row>(conn, "SELECT scope_key AS scopeKey, skill_name AS skillName FROM skill_disabled_rule"),
        agentRows: (await q<Row>(conn, "SELECT agent_id AS agentId, prompts_json AS promptsJson FROM agent_definition"))
            .map((r) => ({ agentId: String(r.agentId), promptsJson: String(r.promptsJson) })),
        blobs: (await q<Row>(conn, "SELECT content_hash AS contentHash, ref_count AS refCount FROM vfs_content_blob"))
            .map((r) => ({ contentHash: String(r.contentHash), refCount: num(r.refCount) })),
        packMemberCount: num((await q<Row>(conn, "SELECT COUNT(*) AS n FROM vfs_content_pack_member"))[0]?.n),
        sessionProjects: new Map(sessionRows.map((r) => [r.id, r.projectId])),
        sessions: new Map(sessionRows.map((r) => [r.id, { pid: r.projectId, title: r.title, parentSid: r.parentSid, copySource: r.copySource }])),
        messageSeq: new Map((await q<Row>(conn, "SELECT id, seq FROM chat_message")).map((r) => [String(r.id), num(r.seq)])),
        sizeBefore: { main: sizeOf(dbPath), wal: sizeOf(`${dbPath}-wal`), shm: sizeOf(`${dbPath}-shm`) },
    };
}

// ---------------------------------------------------------------------------
// 独立预期重建（spec §6.1 步骤 2/4/5/6 口径）
// ---------------------------------------------------------------------------

/** spec §6.1 步骤 2 分域映射规则（本脚本的独立实现，口径来自 spec 文本）。 */
function mapDomainPathOf(scopeKey: string, domainPath: string): string {
    const suffix = domainPath === "" || domainPath === "/" ? "" : domainPath;
    if (scopeKey === "global") return `/workplace${suffix}`;
    if (scopeKey === "global:meta") return suffix === "" ? "/meta" : domainPath;
    const pm = scopeKey.match(/^project:([^:]+):meta$/);
    if (pm) return `/projects/${pm[1]!}${domainPath}`;
    const p = scopeKey.match(/^project:([^:]+)$/);
    if (p) return `/projects/${p[1]!}/workplace${suffix}`;
    const s = scopeKey.match(/^session:([^:]+):([^:]+)$/);
    if (s) return `/projects/${s[1]!}/sessions/${s[2]!}/workplace${suffix}`;
    throw new Error(`不可识别的 scope_key: ${scopeKey}`);
}

/** 绝对路径的父目录（根行折叠空串，第一层为 /）。 */
function parentPathOf(abs: string): string {
    if (abs === "/") return "";
    const cut = abs.lastIndexOf("/");
    return cut <= 0 ? "/" : abs.slice(0, cut);
}

type ExpRev = { entryId: number; oldVersion: number; newVersion: number; path: string; hash: string | null; status: string; mtimeMs: number };
type ExpAnchor = { entries: { path: string; version: number }[]; removed: number };
type SkillDir = { oldPath: string; oldName: string };

interface Expectation {
    revByKey: Map<string, ExpRev>;
    expRevs: ExpRev[];
    orphanDropped: { noPointer: number; nullSnapshot: number; sessionGone: number };
    entryMap: Map<number, { path: string; contentHash: string | null; headVersion: number; entryKind: string }>;
    danglingHeadRepaired: number;
    fileRowWithoutHistory: number;
    dirSet: Set<string>;
    anchors: Map<string, ExpAnchor>;
    anchorCreatedAt: Map<string, number>;
    /** 被剔除指针的相对路径（按会话）——版本行已丢失的脏指针，回滚残留属可解释差额。 */
    droppedPathsBySession: Map<string, Set<string>>;
    dirRules: Map<string, Row>;
    fileRules: Map<string, Row>;
    ruleDropped: { project: number; session: number };
    skillDirs: SkillDir[];
    agentDefs: Map<string, unknown>;
    maxExpVersion: number;
}

function buildExpectation(b: Baseline): Expectation {
    const entryById = new Map(b.entries.map((e) => [e.entryId, e] as const));
    const revExisting = new Set(b.revisions.map((r) => `${r.entryId}:${r.version}`));

    // 孤儿入选重建：有指针行引用 + 锚点会话在册 + 快照非 NULL；多锚点不同快照按
    // (session_id, message_id) 字符串定序取第一条（spec M3-18，迁移体 SQL 同序）。
    const orphanIds = new Set(b.revisions.filter((r) => !entryById.has(r.entryId)).map((r) => `${r.entryId}:${r.version}`));
    const orphanFirstPtr = new Map<string, BasePtr>();
    const orderedPtrs = [...b.pointers].sort((x, y) => (x.sessionId < y.sessionId || (x.sessionId === y.sessionId && x.messageId <= y.messageId) ? -1 : 1));
    for (const p of orderedPtrs) {
        const key = `${p.entryId}:${p.version}`;
        if (!orphanIds.has(key) || orphanFirstPtr.has(key)) continue;
        orphanFirstPtr.set(key, p);
    }

    const orphanDropped = { noPointer: 0, nullSnapshot: 0, sessionGone: 0 };
    const pending: { entryId: number; oldVersion: number; mtimeMs: number; path: string; hash: string | null; status: string }[] = [];
    for (const r of b.revisions) {
        const key = `${r.entryId}:${r.version}`;
        const entry = entryById.get(r.entryId);
        if (entry != null) {
            pending.push({ entryId: r.entryId, oldVersion: r.version, mtimeMs: r.mtimeMs, path: mapDomainPathOf(entry.scopeKey, entry.path), hash: r.contentHash, status: r.status });
            continue;
        }
        const first = orphanFirstPtr.get(key);
        if (first == null) { orphanDropped.noPointer += 1; continue; }
        const pid = b.sessionProjects.get(first.sessionId);
        if (pid == null) { orphanDropped.sessionGone += 1; continue; }
        if (first.snapshot == null) { orphanDropped.nullSnapshot += 1; continue; }
        const root = mapDomainPathOf(`session:${pid}:${first.sessionId}`, "");
        pending.push({ entryId: r.entryId, oldVersion: r.version, mtimeMs: r.mtimeMs, path: `${root}/${first.snapshot.replace(/^\//, "")}`, hash: r.contentHash, status: r.status });
    }
    // 时间序全局重编号（spec 步骤 2：ORDER BY mtime_ms, entry_id, version）。
    pending.sort((x, y) => x.mtimeMs - y.mtimeMs || x.entryId - y.entryId || x.oldVersion - y.oldVersion);
    const expRevs: ExpRev[] = pending.map((item, i) => ({ ...item, newVersion: i + 1 }));
    const revByKey = new Map(expRevs.map((r) => [`${r.entryId}:${r.oldVersion}`, r] as const));
    const maxNewOf = (entryId: number): number => {
        let max = 0;
        for (const r of expRevs) if (r.entryId === entryId && r.newVersion > max) max = r.newVersion;
        return max;
    };

    // entry 映射与目录补种集（spec 步骤 4：head 换号 / 悬空补头 / 无历史置 0 / 目录一律 0）。
    const entryMap = new Map<number, { path: string; contentHash: string | null; headVersion: number; entryKind: string }>();
    const movedDirs = new Set<string>();
    const skillDirs: SkillDir[] = [];
    let danglingHeadRepaired = 0;
    let fileRowWithoutHistory = 0;
    for (const e of b.entries) {
        const mappedPath = mapDomainPathOf(e.scopeKey, e.path);
        if (e.entryKind === "directory") {
            movedDirs.add(mappedPath);
            // 技能一级目录清单（spec 步骤 7 扫描对象：两域 meta/skills 下一级目录行）。
            const m = e.scopeKey === "global:meta" || e.scopeKey.endsWith(":meta") ? e.path.match(/^\/meta\/skills\/([^/]+)$/) : null;
            if (m) skillDirs.push({ oldPath: mappedPath, oldName: m[1]! });
            entryMap.set(e.entryId, { path: mappedPath, contentHash: e.contentHash, headVersion: 0, entryKind: "directory" });
            continue;
        }
        const mapped = revByKey.get(`${e.entryId}:${e.headVersion}`);
        let headVersion = 0;
        if (mapped != null) headVersion = mapped.newVersion;
        else {
            const repaired = maxNewOf(e.entryId);
            if (repaired > 0) { headVersion = repaired; danglingHeadRepaired += 1; }
            else fileRowWithoutHistory += 1;
        }
        entryMap.set(e.entryId, { path: mappedPath, contentHash: e.contentHash, headVersion, entryKind: e.entryKind });
    }
    const dirSet = new Set<string>(["/", "/meta", "/meta/agents", "/workplace", "/projects"]);
    for (const d of movedDirs) {
        dirSet.add(d);
        let cursor = parentPathOf(d);
        while (cursor !== "") { dirSet.add(cursor); if (cursor === "/") break; cursor = parentPathOf(cursor); }
    }
    for (const pid of new Set([...b.sessions.values()].map((s) => s.pid))) {
        dirSet.add(`/projects/${pid}`);
        dirSet.add(`/projects/${pid}/meta`);
        dirSet.add(`/projects/${pid}/workplace`);
        dirSet.add(`/projects/${pid}/sessions`);
    }
    for (const [sid, pid] of b.sessionProjects) {
        dirSet.add(`/projects/${pid}/sessions/${sid}`);
        dirSet.add(`/projects/${pid}/sessions/${sid}/meta`);
        dirSet.add(`/projects/${pid}/sessions/${sid}/workplace`);
    }

    // 锚点 payload 预期（spec 步骤 5 反解口径：entry 在 → live 映射 path 剥锚点会话
    // workplace 根；孤儿保留版 → 指针自身快照；悬空 / 已丢弃 / 补不出路径 → 剔除）。
    const pointersByAnchor = new Map<string, BasePtr[]>();
    for (const p of b.pointers) {
        const key = `${p.sessionId}\u0000${p.messageId}`;
        const list = pointersByAnchor.get(key) ?? [];
        list.push(p);
        pointersByAnchor.set(key, list);
    }
    const anchors = new Map<string, ExpAnchor>();
    const anchorCreatedAt = new Map<string, number>();
    for (const a of b.anchors) {
        const key = `${a.sessionId}\u0000${a.messageId}`;
        anchors.set(key, { entries: [], removed: 0 });
        anchorCreatedAt.set(key, a.createdAtMs);
    }
    // 被剔除指针的路径集合（按会话）：悬空 / 孤儿丢弃条目的版本行已丢失，迁移前同样
    // 恢复不出——回滚后这类路径残留 live 属可解释差额，回滚抽验按此归因。
    const droppedPathsBySession = new Map<string, Set<string>>();
    const markDropped = (sessionId: string, relPath: string | null): void => {
        if (relPath == null) return;
        const set = droppedPathsBySession.get(sessionId) ?? new Set<string>();
        set.add(relPath);
        droppedPathsBySession.set(sessionId, set);
    };
    for (const [key, ptrs] of pointersByAnchor) {
        const bucket = anchors.get(key) ?? { entries: [], removed: 0 };
        anchors.set(key, bucket);
        const sessionId = key.split("\u0000")[0]!;
        const pid = b.sessionProjects.get(sessionId);
        for (const p of ptrs) {
            const revKey = `${p.entryId}:${p.version}`;
            if (!revExisting.has(revKey)) {
                bucket.removed += 1;
                const legacy0 = entryById.get(p.entryId);
                markDropped(sessionId, legacy0 != null && pid != null && mapDomainPathOf(legacy0.scopeKey, legacy0.path).startsWith(`${mapDomainPathOf(`session:${pid}:${sessionId}`, "")}/`)
                    ? mapDomainPathOf(legacy0.scopeKey, legacy0.path).slice(mapDomainPathOf(`session:${pid}:${sessionId}`, "").length + 1)
                    : p.snapshot?.replace(/^\//, "") ?? null);
                continue;
            }
            const mapped = revByKey.get(revKey);
            if (mapped == null) {
                bucket.removed += 1;
                markDropped(sessionId, p.snapshot?.replace(/^\//, "") ?? null);
                continue;
            }
            let relPath: string | null = null;
            if (orphanIds.has(revKey)) {
                if (p.snapshot != null) relPath = p.snapshot.replace(/^\//, "");
            } else if (pid != null) {
                const root = mapDomainPathOf(`session:${pid}:${sessionId}`, "");
                if (mapped.path.startsWith(`${root}/`)) relPath = mapped.path.slice(root.length + 1);
                else if (p.snapshot != null) relPath = p.snapshot.replace(/^\//, "");
            }
            if (relPath == null) {
                bucket.removed += 1;
                markDropped(sessionId, null);
                continue;
            }
            bucket.entries.push({ path: relPath, version: mapped.newVersion });
        }
    }

    // 规则表映射（spec 步骤 6：session:{sid} 两段键 JOIN 补 pid；project-meta 前拼 pid；
    // project/session JOIN 不中丢弃）。同 path 规则行保留首条（迁移体 INSERT OR IGNORE 同口径）。
    const projectIds = new Set([...b.sessions.values()].map((s) => s.pid));
    const ruleDropped = { project: 0, session: 0 };
    const mapRulePath = (scopeKey: string, logicalPath: string): { path: string | null; droppedBy: "project" | "session" | null } => {
        const suffix = logicalPath === "/" ? "" : logicalPath;
        if (scopeKey === "global") return { path: `/workplace${suffix}`, droppedBy: null };
        if (scopeKey === "global:meta") return { path: logicalPath, droppedBy: null };
        const pm = scopeKey.match(/^project:([^:]+):meta$/);
        if (pm) return projectIds.has(pm[1]!) ? { path: `/projects/${pm[1]!}${logicalPath}`, droppedBy: null } : { path: null, droppedBy: "project" };
        const p = scopeKey.match(/^project:([^:]+)$/);
        if (p) return projectIds.has(p[1]!) ? { path: `/projects/${p[1]!}/workplace${suffix}`, droppedBy: null } : { path: null, droppedBy: "project" };
        const s = scopeKey.match(/^session:([^:]+)$/);
        if (s) {
            const pid = b.sessionProjects.get(s[1]!);
            return pid == null ? { path: null, droppedBy: "session" } : { path: `/projects/${pid}/sessions/${s[1]!}/workplace${suffix}`, droppedBy: null };
        }
        const sp = scopeKey.match(/^session:([^:]+):([^:]+)$/);
        if (sp) return { path: `/projects/${sp[1]!}/sessions/${sp[2]!}/workplace${suffix}`, droppedBy: null };
        return { path: null, droppedBy: "session" };
    };
    const dirRules = new Map<string, Row>();
    for (const r of b.dirRules) {
        const mapped = mapRulePath(String(r.scopeKey), String(r.logicalPath));
        if (mapped.path == null) { ruleDropped[mapped.droppedBy!] += 1; continue; }
        if (!dirRules.has(mapped.path)) dirRules.set(mapped.path, { ...r, path: mapped.path });
    }
    const fileRules = new Map<string, Row>();
    for (const r of b.fileRules) {
        const mapped = mapRulePath(String(r.scopeKey), String(r.logicalPath));
        if (mapped.path == null) { ruleDropped[mapped.droppedBy!] += 1; continue; }
        if (!fileRules.has(mapped.path)) fileRules.set(mapped.path, { ...r, path: mapped.path });
    }

    // 智能体定义预期（spec 步骤 8：清洗 tools 对退役 agent 工具名的引用后落盘）。
    const agentDefs = new Map<string, unknown>();
    for (const row of b.agentRows) {
        const decoded = SerializationDecode.decode(JSON.parse(row.promptsJson) as unknown, agentDefinitionSchema);
        if (!decoded.ok) continue;
        const def = decoded.value as { tools?: { allow?: string[]; deny?: string[] } | null };
        if (def.tools != null) {
            const allow = def.tools.allow ?? [];
            const deny = def.tools.deny ?? [];
            if (allow.includes("agent") && allow.filter((t) => t !== "agent").length === 0) def.tools = undefined;
            else if (allow.includes("agent") || deny.includes("agent")) def.tools = { allow: allow.filter((t) => t !== "agent"), deny: deny.filter((t) => t !== "agent") };
        }
        agentDefs.set(row.agentId, def);
    }

    return {
        revByKey, expRevs, orphanDropped, entryMap, danglingHeadRepaired, fileRowWithoutHistory,
        dirSet, anchors, anchorCreatedAt, droppedPathsBySession, dirRules, fileRules, ruleDropped, skillDirs, agentDefs,
        maxExpVersion: expRevs.length,
    };
}

// ---------------------------------------------------------------------------
// 迁移执行（真实 bootstrap 链路 + 步骤级计时钩子）
// ---------------------------------------------------------------------------

async function runMigration(conn: TdbcConnection): Promise<{ totalMs: number; stepMs: [string, number][] }> {
    const stepMarks: [string, number][] = [];
    let last = performance.now();
    const t0 = last;
    await NovelMasterBootstrap.init(conn, {
        onStep: (step) => {
            const now = performance.now();
            stepMarks.push([step, now - last]);
            last = now;
        },
    });
    return { totalMs: performance.now() - t0, stepMs: stepMarks };
}

// ---------------------------------------------------------------------------
// 技能改名反推与核验（spec 步骤 7；随机名不可预言，按「displayName == 旧中文名」反查）
// ---------------------------------------------------------------------------

type SkillMdInfo = { name: string | null; display: string | null };
const mdCache = new Map<string, SkillMdInfo>();

async function readNewSkillMd(conn: TdbcConnection, store: SqliteVfsContentStore, skillRoot: string): Promise<SkillMdInfo | null> {
    const row = (await q<Row>(conn, "SELECT content_hash AS h FROM vfs_entry WHERE path = ?", [`${skillRoot}/SKILL.md`]))[0];
    if (row?.h == null) return null;
    const text = await readPlainByHash(conn, store, String(row.h));
    if (text == null) return null;
    const parsed = SkillFrontMatter.parse(text);
    // rewrite 写出的是 YAML 引号形态（displayName: "自动大纲"）——剥引号后再比对。
    const stripQuotes = (v: string): string => (v.length >= 2 && (v.startsWith('"') && v.endsWith('"') || v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v);
    const dm = text.match(/^displayName:\s*(.+)$/m);
    return { name: parsed?.name ?? null, display: dm?.[1] != null ? stripQuotes(dm[1].trim()) : parsed?.name ?? null };
}

async function inferSkillRenames(conn: TdbcConnection, exp: Expectation): Promise<Map<string, string>> {
    const renameMap = new Map<string, string>();
    if (exp.skillDirs.length === 0) return renameMap;
    const store = new SqliteVfsContentStore(conn);
    // 新库两域 meta/skills 一级目录 + 各自 SKILL.md 的 frontmatter 信息。
    const roots = new Set<string>(["/meta/skills"]);
    for (const e of exp.entryMap.values()) if (e.path.endsWith("/meta/skills")) roots.add(e.path);
    const newDirs: { root: string; name: string }[] = [];
    for (const root of roots) {
        for (const r of await q<Row>(conn, "SELECT path FROM vfs_entry WHERE entry_kind='directory' AND path >= ? AND path < ?", [`${root}/`, rangeEnd(root)])) {
            const name = String(r.path).slice(root.length + 1);
            if (!name.includes("/")) newDirs.push({ root: String(r.path), name });
        }
    }
    for (const d of newDirs) {
        const info = await readNewSkillMd(conn, store, d.root);
        if (info != null) mdCache.set(d.root, info);
    }
    for (const dir of exp.skillDirs) {
        const parent = dir.oldPath.slice(0, dir.oldPath.length - dir.oldName.length);
        // 旧 SKILL.md frontmatter name（「name 合规但目录名不一致 → 目录迁就 name」的预言用；
        // 旧版本 blob 由迁移保留，按基线 hash 直接读迁移后库）。
        const oldMdFile = [...exp.entryMap.values()].find((e) => e.path === `${dir.oldPath}/SKILL.md`);
        const oldText = oldMdFile?.contentHash == null ? null : await readPlainByHash(conn, store, oldMdFile.contentHash);
        const fmName = oldText == null ? null : SkillFrontMatter.parse(oldText)?.name ?? null;
        const hit = newDirs.find((d) => {
            if (SKILL_ID_PATTERN.test(dir.oldName)) {
                // 合规旧名：原样保留（name==目录名）或目录迁就 frontmatter name。
                return d.root === `${parent}${dir.oldName}` || (fmName != null && SKILL_ID_PATTERN.test(fmName) && d.root === `${parent}${fmName}`);
            }
            // 不合规旧名：新随机名 + displayName=原中文名（frontmatter name 缺省时取目录名）。
            return mdCache.get(d.root)?.display === dir.oldName;
        });
        if (hit != null) renameMap.set(dir.oldPath, hit.root);
    }
    return renameMap;
}

const mapAfterRename = (renameMap: Map<string, string>, path: string): string => {
    for (const [oldRoot, newRoot] of renameMap) {
        if (path === oldRoot || path.startsWith(`${oldRoot}/`)) return `${newRoot}${path.slice(oldRoot.length)}`;
    }
    return path;
};

// ---------------------------------------------------------------------------
// 迁移后核验（§6.2 步骤 4 比对 + 步骤 6 体积 + 步骤 8 遗留物与一致性）
// ---------------------------------------------------------------------------

async function verifyPostMigration(conn: TdbcConnection, b: Baseline, exp: Expectation, results: CheckResult[]): Promise<{ counts: MigCounts }> {
    const add = (id: string, ok: boolean, detail: string): void => { results.push({ id, ok, detail }); };
    const one = async (sql: string): Promise<number> => num((await q<Row>(conn, sql))[0]?.n);

    // ---- §6.2 步骤 8：遗留物 ----
    const entryCols = (await q<{ name: string }>(conn, "SELECT name FROM pragma_table_info('vfs_entry')")).map((r) => r.name);
    add("8.1 vfs_entry 无 scope_key/content 列", !entryCols.includes("scope_key") && !entryCols.includes("content"), `列=${entryCols.join(",")}`);
    const revCols = (await q<{ name: string }>(conn, "SELECT name FROM pragma_table_info('vfs_revision')")).map((r) => r.name);
    add("8.2 vfs_revision 无 ref_count 列", !revCols.includes("ref_count"), `列=${revCols.join(",")}`);
    const tables = new Set((await q<{ name: string }>(conn, "SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name));
    const gone = ["vfs_content_pack", "vfs_content_pack_member", "message_checkpoint_file", "agent_definition"].filter((t) => tables.has(t));
    add("8.3 pack 两表/指针表/agent_definition 已删", gone.length === 0, gone.length === 0 ? "全部不存在" : `残留=${gone.join(",")}`);
    const idxNames = new Set((await q<{ name: string }>(conn, "SELECT name FROM sqlite_master WHERE type='index'")).map((r) => r.name));
    const deadIdx = ["idx_workplace_dir_scope", "idx_workplace_file_scope", "idx_skill_disabled_scope"].filter((i) => idxNames.has(i));
    add("8.4 三个冗余索引已删", deadIdx.length === 0, deadIdx.length === 0 ? "全部不存在" : `残留=${deadIdx.join(",")}`);
    const missingIdx = ["idx_vfs_entry_parent", "idx_vfs_revision_path", "idx_vfs_entry_content_hash"].filter((i) => !idxNames.has(i));
    add("8.5 三条服务索引已建", missingIdx.length === 0, missingIdx.length === 0 ? "三条齐全" : `缺失=${missingIdx.join(",")}`);
    const triggers = (await q<{ name: string }>(conn, "SELECT name FROM sqlite_master WHERE type='trigger'")).map((r) => r.name);
    add("8.6 三个 blob 触发器已重建", triggers.filter((t) => t.toLowerCase().includes("blob")).length >= 3, `触发器=${triggers.join(",")}`);
    const uvAfter = num((await q<Row>(conn, "PRAGMA user_version"))[0]?.user_version);
    add("8.7 user_version=23", uvAfter === 23, `实际=${uvAfter}`);
    const migApplied = (await q<{ id: string }>(conn, "SELECT id FROM schema_migrations")).map((r) => r.id);
    add("8.8 迁移已登记", migApplied.includes("vfs-unified-path-v1"), `登记=${migApplied.join(",")}`);

    // ---- §6.2 步骤 8：blob 计数精确等式与存在性等式（S-1）----
    const countEqViol = await one("SELECT COUNT(*) AS n FROM vfs_content_blob b WHERE b.ref_count <> (SELECT COUNT(*) FROM vfs_revision r WHERE r.content_hash = b.content_hash)");
    const blobCount = await one("SELECT COUNT(*) AS n FROM vfs_content_blob");
    add("8.9 blob 计数精确等式", countEqViol === 0, `违例=${countEqViol}（blob ${blobCount} 行）`);
    const existViolBlobNoRef = await one("SELECT COUNT(*) AS n FROM vfs_content_blob b WHERE NOT (b.ref_count > 0 OR EXISTS (SELECT 1 FROM vfs_entry e WHERE e.content_hash = b.content_hash))");
    const existViolRefNoBlob = await one("SELECT COUNT(*) AS n FROM (SELECT content_hash AS h FROM vfs_revision WHERE content_hash IS NOT NULL UNION SELECT content_hash FROM vfs_entry WHERE content_hash IS NOT NULL) x WHERE NOT EXISTS (SELECT 1 FROM vfs_content_blob b WHERE b.content_hash = x.h)");
    add("8.10 blob 存在性等式（⟺）", existViolBlobNoRef === 0 && existViolRefNoBlob === 0, `blob存在但无引用=${existViolBlobNoRef}，被引用但无blob=${existViolRefNoBlob}`);

    // ---- 正文可读性（spec 校验②同款）----
    const activeMissing = await one("SELECT COUNT(*) AS n FROM vfs_revision WHERE status='active' AND (content_hash IS NULL OR content_hash NOT IN (SELECT content_hash FROM vfs_content_blob))");
    add("4.0 active 版本正文全部命中 blob", activeMissing === 0, `缺失=${activeMissing}`);

    // ---- 版本行比对（§6.2 步骤 4：每文件版本序列经 rev_map 一一对应、内容 hash 不变）----
    const newRevs = (await q<Row>(conn, "SELECT version, path, content_hash AS contentHash, status, mtime_ms AS mtimeMs FROM vfs_revision"))
        .map((r) => ({ version: num(r.version), path: String(r.path), hash: orNull(r.contentHash), status: String(r.status), mtimeMs: num(r.mtimeMs) }));
    const newRevByVersion = new Map(newRevs.map((r) => [r.version, r] as const));
    // 启动维护 version-cleanup 只许收走「非当前 ∧ 不被存活锚点引用」的版本——差集按此放行。
    const alivePayloads = (await q<Row>(conn, "SELECT payload FROM checkpoint_record WHERE record_hash IN (SELECT DISTINCT record_hash FROM message_checkpoint)")).map((r) => String(r.payload));
    const aliveVersions = new Set<number>(alivePayloads.flatMap((p) => CheckpointPayload.decode(p).map((e) => e.version)));
    const headVersions = new Set((await q<Row>(conn, "SELECT head_version AS h FROM vfs_entry WHERE head_version <> 0")).map((r) => num(r.h)));

    let revMatch = 0;
    let revCleaned = 0;
    const revWrong: string[] = [];
    for (const er of exp.expRevs) {
        const actual = newRevByVersion.get(er.newVersion);
        if (actual == null) {
            if (!headVersions.has(er.newVersion) && !aliveVersions.has(er.newVersion)) revCleaned += 1;
            else revWrong.push(`v${er.newVersion}（${er.entryId}:${er.oldVersion}）缺失且仍被引用`);
            continue;
        }
        if (actual.hash !== er.hash || actual.status !== er.status || actual.mtimeMs !== er.mtimeMs) {
            revWrong.push(`v${er.newVersion} 期望(hash=${er.hash?.slice(0, 8)},${er.status},${er.mtimeMs}) 实际(hash=${actual.hash?.slice(0, 8)},${actual.status},${actual.mtimeMs})`);
            continue;
        }
        revMatch += 1;
    }
    add("4.1 版本行一一对应（内容/状态/mtime 不变）", revWrong.length === 0, `命中 ${revMatch}/${exp.expRevs.length}，启动维护合法收走 ${revCleaned}，违例 ${revWrong.length}${revWrong.length ? "：" + revWrong.slice(0, 5).join("；") : ""}`);

    let orderViol = 0;
    for (let i = 1; i < exp.expRevs.length; i++) {
        const a = exp.expRevs[i - 1]!;
        const c = exp.expRevs[i]!;
        if (a.mtimeMs > c.mtimeMs || (a.mtimeMs === c.mtimeMs && (a.entryId > c.entryId || (a.entryId === c.entryId && a.oldVersion >= c.oldVersion)))) orderViol += 1;
    }
    add("4.2 版本重编号时间序", orderViol === 0, `乱序 ${orderViol}（预期全局号 1..${exp.maxExpVersion}）`);

    // ---- 文件/目录行比对（§6.2 步骤 4：路径映射 + head 换号 + content_hash 不变）----
    const newEntries = (await q<Row>(conn, "SELECT path, parent_path AS parentPath, entry_kind AS entryKind, content_hash AS contentHash, head_version AS headVersion FROM vfs_entry"))
        .map((r) => ({ path: String(r.path), parentPath: String(r.parentPath), kind: String(r.entryKind), hash: orNull(r.contentHash), head: num(r.headVersion) }));
    const newEntryByPath = new Map(newEntries.map((e) => [e.path, e] as const));
    const renameMap = await inferSkillRenames(conn, exp);
    let entryMatch = 0;
    const entryWrong: string[] = [];
    const cfgWrong: string[] = [];
    let skillHeadExempt = 0;
    const renamedSkillMdPaths = new Set([...renameMap.values()].map((newRoot) => `${newRoot}/SKILL.md`));
    for (const [entryId, ee] of exp.entryMap) {
        const expectedPath = mapAfterRename(renameMap, ee.path);
        const actual = newEntryByPath.get(expectedPath);
        if (actual == null) { entryWrong.push(`entry ${entryId} 期望路径 ${expectedPath} 不存在`); continue; }
        // spec 步骤 4 豁免条款：步骤 7 改写 frontmatter 的改名技能，其 SKILL.md head
        // content_hash = 新 frontmatter 内容 hash（随机稿不可独立预言）——改断言为
        // 「head 自洽（指向的 revision hash == entry hash）且旧 hash 仍在版本历史中」。
        if (renamedSkillMdPaths.has(expectedPath)) {
            const headRev = newRevByVersion.get(actual.head);
            const oldHashAlive = [...newRevByVersion.values()].some((r) => r.path === expectedPath && r.hash === ee.contentHash);
            if (headRev == null || headRev.hash !== actual.hash || !oldHashAlive) {
                entryWrong.push(`entry ${entryId}(${expectedPath}) head 豁免断言失败：head(hash=${actual.hash?.slice(0, 8)}) 自洽=${headRev?.hash === actual.hash}，旧 hash(${ee.contentHash?.slice(0, 8)}) 保留=${oldHashAlive}`);
                continue;
            }
            skillHeadExempt += 1;
            entryMatch += 1;
            continue;
        }
        if (actual.hash !== ee.contentHash || actual.head !== ee.headVersion || actual.kind !== ee.entryKind) {
            const wrong = `entry ${entryId}(${expectedPath}) 期望(hash=${ee.contentHash?.slice(0, 8)},head=${ee.headVersion},${ee.entryKind}) 实际(hash=${actual.hash?.slice(0, 8)},head=${actual.head},${actual.kind})`;
            if (expectedPath.startsWith("/meta/skills/agent-config")) cfgWrong.push(wrong);
            else entryWrong.push(wrong);
            continue;
        }
        if (actual.parentPath !== parentPathOf(actual.path)) { entryWrong.push(`entry ${entryId}(${actual.path}) parent_path 派生错(${actual.parentPath})`); continue; }
        entryMatch += 1;
    }
    add("4.3 文件/目录行映射与 head 换号", entryWrong.length === 0, `命中 ${entryMatch}/${exp.entryMap.size}（含改名技能 SKILL.md head 豁免 ${skillHeadExempt}），违例 ${entryWrong.length}${entryWrong.length ? "：" + entryWrong.slice(0, 5).join("；") : ""}`);

    const expectedDirs = new Set([...exp.dirSet].map((d) => mapAfterRename(renameMap, d)));
    const actualDirs = newEntries.filter((e) => e.kind === "directory").map((e) => e.path);
    const missDirs = [...expectedDirs].filter((d) => !actualDirs.includes(d));
    const extraDirs = actualDirs.filter((d) => !expectedDirs.has(d));
    add("4.4 目录行集合（搬入 ∪ 补种）", missDirs.length === 0 && extraDirs.length === 0, `期望 ${expectedDirs.size} 实际 ${actualDirs.length}，缺失 ${missDirs.length}${missDirs.length ? "：" + missDirs.slice(0, 5).join(",") : ""}，多余 ${extraDirs.length}${extraDirs.length ? "：" + extraDirs.slice(0, 5).join(",") : ""}`);

    // ---- 检查点比对（§6.2 步骤 4：每条旧指针 ↔ 新记录条目，剔除对账）----
    const newAnchors = (await q<Row>(conn, "SELECT session_id AS sid, message_id AS mid, created_at_ms AS at, record_hash AS rh FROM message_checkpoint"))
        .map((r) => ({ sid: String(r.sid), mid: String(r.mid), at: num(r.at), rh: String(r.rh) }));
    const newAnchorByKey = new Map(newAnchors.map((a) => [`${a.sid}\u0000${a.mid}`, a] as const));
    const recordRows = new Map((await q<Row>(conn, "SELECT record_hash AS rh, payload FROM checkpoint_record")).map((r) => [String(r.rh), String(r.payload)] as const));
    let anchorMatch = 0;
    let removedTotal = 0;
    let entryTotal = 0;
    const anchorWrong: string[] = [];
    for (const [key, ea] of exp.anchors) {
        const actual = newAnchorByKey.get(key);
        if (actual == null) { anchorWrong.push(`锚点 ${key.replace("\u0000", "/")} 迁移后消失`); continue; }
        if (actual.at !== exp.anchorCreatedAt.get(key)) { anchorWrong.push(`锚点 ${key.replace("\u0000", "/")} created_at 漂移`); continue; }
        const expectHash = CheckpointPayload.encode(ea.entries).recordHash;
        if (actual.rh !== expectHash) { anchorWrong.push(`锚点 ${key.replace("\u0000", "/")} record_hash 不符`); continue; }
        const payload = recordRows.get(actual.rh);
        if (payload == null) { anchorWrong.push(`锚点 ${key.replace("\u0000", "/")} record 行缺失`); continue; }
        const actualEntries = CheckpointPayload.decode(payload);
        const same = ea.entries.length === actualEntries.length && ea.entries.every((e) => actualEntries.some((o) => o.path === e.path && o.version === e.version));
        if (!same) { anchorWrong.push(`锚点 ${key.replace("\u0000", "/")} 条目 期望${ea.entries.length} 实际${actualEntries.length}（${diffEntries(ea.entries, actualEntries)}）`); continue; }
        anchorMatch += 1;
        removedTotal += ea.removed;
        entryTotal += ea.entries.length;
    }
    add("4.5 检查点条目逐锚点对应", anchorWrong.length === 0, `锚点 ${anchorMatch}/${exp.anchors.size}，条目 ${entryTotal}，剔除 ${removedTotal}，违例 ${anchorWrong.length}${anchorWrong.length ? "：" + anchorWrong.slice(0, 3).join("；") : ""}`);
    const backfillCount = newAnchors.length - exp.anchors.size;
    add("4.6 锚点行集合", backfillCount >= 0, `迁移前 ${exp.anchors.size}，迁移后 ${newAnchors.length}，新增 ${backfillCount >= 0 ? backfillCount : `丢失 ${-backfillCount}`}（新增归启动段 checkpoint-backfill 补点）`);
    const expRecordHashes = new Set([...exp.anchors.values()].map((ea) => CheckpointPayload.encode(ea.entries).recordHash));
    const recordMatch = [...expRecordHashes].filter((h) => recordRows.has(h)).length;
    // 多出的 record 归启动段 checkpoint-backfill 补点（新锚点 capture 当前树产生新树状态）。
    const extraRecords = recordRows.size - recordMatch;
    add("4.7 record 去重落库", recordMatch === expRecordHashes.size && extraRecords >= 0 && extraRecords <= backfillCount,
        `迁移预期去重 ${expRecordHashes.size} 全部命中 ${recordMatch}，多出 ${extraRecords}（≤ backfill 补点锚点 ${backfillCount}，归启动段 capture）`);

    // ---- agent-config 观察项（bootstrap 事务外 BuiltinSkills.seed 的升级换模板行为，非迁移体改动）----
    add("4.8 agent-config seed 重种观察", true, cfgWrong.length === 0 ? "content_hash 未被 seed 段改动（或无该技能）" : `${cfgWrong.length} 行 content_hash 被启动段 seed 换模板（升级换模板语义，历史版本保留）`);

    // ---- 规则表比对 ----
    const newDirRules = (await q<Row>(conn, "SELECT dir_path AS p, rule_enabled AS en, sort_field AS sf, sort_order AS so, head_count AS hc, tail_count AS tc, fill_policy AS fp FROM workplace_dir_rule"))
        .map((r) => `${r.p}|${num(r.en)}|${r.sf}|${r.so}|${num(r.hc)}|${num(r.tc)}|${r.fp}`).sort();
    const expDirRules = [...exp.dirRules.values()].map((r) => `${r.path}|${num(r.ruleEnabled)}|${r.sortField}|${r.sortOrder}|${num(r.headCount)}|${num(r.tailCount)}|${r.fillPolicy}`).sort();
    const newFileRules = (await q<Row>(conn, "SELECT path AS p, inclusion_mode AS im FROM workplace_file_rule")).map((r) => `${r.p}|${r.im}`).sort();
    const expFileRules = [...exp.fileRules.values()].map((r) => `${r.path}|${r.inclusionMode}`).sort();
    const dirDiff = newDirRules.filter((v) => !expDirRules.includes(v));
    const fileDiff = newFileRules.filter((v) => !expFileRules.includes(v));
    add("4.9 规则表行映射", dirDiff.length === 0 && fileDiff.length === 0 && newDirRules.length === expDirRules.length && newFileRules.length === expFileRules.length,
        `dir 期望 ${expDirRules.length} 实际 ${newDirRules.length}（丢弃 项目已删 ${exp.ruleDropped.project}/会话已删 ${exp.ruleDropped.session}），file 期望 ${expFileRules.length} 实际 ${newFileRules.length}${dirDiff.length + fileDiff.length > 0 ? `，不一致 dir ${dirDiff.length}/file ${fileDiff.length}：${[...dirDiff, ...fileDiff].slice(0, 3).join("；")}` : ""}`);

    // ---- 技能注册表搬行核验（v25 skill-register-v1：本脚本 bootstrap 会连带跑它）----
    // 基线导出在迁移前读旧表 skill_disabled_rule（当时它还存在）；迁移后旧表被 DROP、
    // 禁用行以 enabled=0 搬入 skill_register，键名经步骤 7 改名映射。
    const oldRegisterGone = (await one("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='skill_disabled_rule'")) === 0;
    const registerRows = (await q<Row>(conn, "SELECT scope_key AS scopeKey, skill_name AS skillName, enabled FROM skill_register"))
        .map((r) => ({ scopeKey: String(r.scopeKey), skillName: String(r.skillName), enabled: num(r.enabled) }));
    const nameMap = new Map([...renameMap.entries()].map(([oldRoot, newRoot]) => [oldRoot.split("/").pop()!, newRoot.split("/").pop()!] as const));
    const expectedRegister = b.disabledSkills.map((row) => ({ scopeKey: String(row.scopeKey), skillName: nameMap.get(String(row.skillName)) ?? String(row.skillName), enabled: 0 }));
    const missingRegister = expectedRegister.filter((e) => !registerRows.some((a) => a.scopeKey === e.scopeKey && a.skillName === e.skillName && a.enabled === 0));
    add("4.9b 技能注册表搬行（v25）", oldRegisterGone && missingRegister.length === 0,
        `旧表已 DROP=${oldRegisterGone}，基线禁用行 ${expectedRegister.length} 条全部以 enabled=0 在 skill_register（键名经改名映射）=${missingRegister.length === 0}${missingRegister.length > 0 ? `，缺失 ${JSON.stringify(missingRegister.slice(0, 3))}` : ""}，注册表现有 ${registerRows.length} 行（多出归启动段差额）`);

    // ---- 技能改名核验（含步骤 7 子树 revision 同步改写与 SKILL.md head 豁免）----
    await verifySkillRenames(conn, exp, renameMap, results, headVersions, aliveVersions);

    // ---- 智能体定义落盘比对 ----
    await verifyAgentFiles(conn, b, exp, results);

    // ---- 正文可读性抽样（读明文）----
    const store = new SqliteVfsContentStore(conn);
    for (const p of ["/meta/agents/general.yaml", "/meta/skills/agent-config/SKILL.md"]) {
        const e = newEntryByPath.get(p);
        if (e == null || e.hash == null) { add(`4.x 抽读 ${p}`, false, "文件行或 hash 缺失"); continue; }
        const got = await store.get(e.hash);
        add(`4.x 抽读 ${p}`, got.ok && got.value.length > 0, got.ok ? `${got.value.length} 字符可读` : "读取失败");
    }

    // ---- §6.2 步骤 6：体积 ----
    const recordBytes = await one("SELECT COALESCE(SUM(LENGTH(payload)),0) AS n FROM checkpoint_record");
    const recordCount = await one("SELECT COUNT(*) AS n FROM checkpoint_record");
    add("6.1 checkpoint_record ≤ 2MB", recordBytes <= 2 * 1024 * 1024, `总字节 ${recordBytes}（${recordCount} 行；去重前锚点 ${newAnchors.length}）`);
    add("6.2 体积观察（非验收项）", true, `record=${recordBytes}B；迁移前指针表 ${b.pointers.length} 行 + 锚点 ${b.anchors.length} 行`);

    return {
        counts: {
            entries: newEntries.length,
            revisions: newRevs.length,
            anchors: newAnchors.length,
            records: recordRows.size,
            recordBytes,
            blobs: blobCount,
        },
    };
}

type MigCounts = { entries: number; revisions: number; anchors: number; records: number; recordBytes: number; blobs: number };

async function verifySkillRenames(conn: TdbcConnection, exp: Expectation, renameMap: Map<string, string>, results: CheckResult[], headVersions: Set<number>, aliveVersions: Set<number>): Promise<void> {
    const add = (id: string, ok: boolean, detail: string): void => { results.push({ id, ok, detail }); };
    if (exp.skillDirs.length === 0) { add("4.10 技能改名", true, "旧库无技能目录"); return; }
    const unmapped = exp.skillDirs.filter((d) => !renameMap.has(d.oldPath));
    add("4.10a 技能目录一一对应", unmapped.length === 0, `${exp.skillDirs.length} 个旧目录，反查命中 ${renameMap.size}，未命中 ${unmapped.length}${unmapped.length ? "：" + unmapped.map((d) => d.oldName).join(",") : ""}`);

    const newRevByVersion = new Map((await q<Row>(conn, "SELECT version, path FROM vfs_revision")).map((r) => [num(r.version), String(r.path)] as const));
    let revSyncOk = 0;
    let revSyncCleaned = 0;
    const revSyncBad: string[] = [];
    for (const er of exp.expRevs) {
        const newPath = mapAfterRename(renameMap, er.path);
        if (newPath === er.path) continue;
        const actualPath = newRevByVersion.get(er.newVersion);
        if (actualPath == null) {
            // 与 4.1 同口径：非当前且不被存活锚点引用的版本已被启动维护收走，无法验 path，放行。
            if (!headVersions.has(er.newVersion) && !aliveVersions.has(er.newVersion)) { revSyncCleaned += 1; continue; }
            revSyncBad.push(`v${er.newVersion} 期望 ${newPath} 缺失且仍被引用`);
            continue;
        }
        if (actualPath !== newPath) { revSyncBad.push(`v${er.newVersion} 期望 ${newPath} 实际 ${actualPath}`); continue; }
        revSyncOk += 1;
    }
    add("4.10b 技能子树 revision path 同步改写", revSyncBad.length === 0, `需改写 ${revSyncOk + revSyncCleaned + revSyncBad.length} 行，正确 ${revSyncOk}，启动维护收走（4.1 同批）${revSyncCleaned}，违例 ${revSyncBad.length}${revSyncBad.length ? "：" + revSyncBad.slice(0, 4).join("；") : ""}`);

    // SKILL.md head 豁免条款：改名技能 head content_hash = 新 frontmatter 内容 hash；
    // 其余版本不变（4.1 已全量比对 hash，这里补 head 指向与 frontmatter 一致性）。
    const headBad: string[] = [];
    for (const [oldRoot, newRoot] of renameMap) {
        const newName = newRoot.slice(newRoot.lastIndexOf("/") + 1);
        const info = mdCache.get(newRoot);
        if (SKILL_ID_PATTERN.test(info?.name ?? "") && info?.name !== newName) headBad.push(`${newRoot} frontmatter name(${info?.name}) ≠ 目录名(${newName})`);
        const oldSubFiles = [...exp.entryMap.values()].filter((e) => e.entryKind === "file" && (e.path === oldRoot || e.path.startsWith(`${oldRoot}/`))).length;
        const newSubFiles = num((await q<Row>(conn, "SELECT COUNT(*) AS n FROM vfs_entry WHERE entry_kind='file' AND path >= ? AND path < ?", [`${newRoot}/`, rangeEnd(newRoot)]))[0]?.n);
        if (newSubFiles !== oldSubFiles) headBad.push(`${newRoot} 子树文件行 ${newSubFiles} ≠ 旧 ${oldSubFiles}`);
    }
    add("4.10c 改名 head 豁免与子树行数", headBad.length === 0, `${renameMap.size} 个改名目录，SKILL.md head 按 frontmatter 新内容豁免，违例 ${headBad.length}${headBad.length ? "：" + headBad.slice(0, 4).join("；") : ""}`);
}

async function verifyAgentFiles(conn: TdbcConnection, b: Baseline, exp: Expectation, results: CheckResult[]): Promise<void> {
    const add = (id: string, ok: boolean, detail: string): void => { results.push({ id, ok, detail }); };
    const store = new SqliteVfsContentStore(conn);
    const files = (await q<Row>(conn, "SELECT path, content_hash AS h FROM vfs_entry WHERE path >= '/meta/agents/' AND path < '/meta/agents0' AND entry_kind='file'")).map((r) => ({ path: String(r.path), hash: orNull(r.h) }));
    let okCount = 0;
    const bad: string[] = [];
    for (const [agentId, def] of exp.agentDefs) {
        const f = files.find((x) => x.path === `/meta/agents/${agentId}.yaml`);
        if (f == null || f.hash == null) { bad.push(`${agentId}.yaml 缺失`); continue; }
        const text = await store.get(f.hash);
        if (!text.ok) { bad.push(`${agentId}.yaml 内容读取失败`); continue; }
        const decoded = AgentYamlCodec.decode(text.value);
        if (!decoded.ok) { bad.push(`${agentId}.yaml 解码失败：${errText(decoded.error)}`); continue; }
        if (stableStringify(decoded.value) !== stableStringify(def)) { bad.push(`${agentId}.yaml 内容与迁移前定义不一致`); continue; }
        okCount += 1;
    }
    let generalOk = false;
    const generalFile = files.find((f) => f.path === "/meta/agents/general.yaml");
    if (generalFile?.hash != null) {
        const text = await store.get(generalFile.hash);
        if (text.ok) {
            const decoded = AgentYamlCodec.decode(text.value);
            generalOk = decoded.ok && stableStringify(decoded.value) === stableStringify(DEFAULT_SUBAGENT_DEFINITION);
        }
    }
    add("4.11 智能体定义文件化", bad.length === 0 && generalOk, `定义 ${okCount}/${exp.agentDefs.size} 与迁移前一致（清洗 tools 后），general.yaml ${generalOk ? "与出厂定义一致" : "缺失或不一致"}（迁移前 agent_definition ${b.agentRows.length} 行）`);
}

/** 键序无关的对象稳定字符串化（deep-equal 用）。 */
function stableStringify(v: unknown): string {
    if (Array.isArray(v)) return `[${v.map((x) => stableStringify(x)).join(",")}]`;
    if (v != null && typeof v === "object") {
        const obj = v as Row;
        const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
        return `{${keys.map((k) => `${k}:${stableStringify(obj[k])}`).join(",")}}`;
    }
    return JSON.stringify(v) ?? "null";
}

function diffEntries(expect: { path: string; version: number }[], actual: { path: string; version: number }[]): string {
    const only = (arr: { path: string; version: number }[], other: { path: string; version: number }[]): string =>
        arr.filter((e) => !other.some((o) => o.path === e.path && o.version === e.version)).slice(0, 3).map((e) => `${e.path}@${e.version}`).join(",");
    return `仅预期:${only(expect, actual)} 仅实际:${only(actual, expect)}`;
}

// ---------------------------------------------------------------------------
// 回滚可用性抽验（§6.2 步骤 5 / T-RB1b：版本重编号「不影响历史回滚」前提的实证门）
// ---------------------------------------------------------------------------

async function rollbackProbe(conn: TdbcConnection, b: Baseline, exp: Expectation, results: CheckResult[]): Promise<void> {
    const add = (id: string, ok: boolean, detail: string): void => { results.push({ id, ok, detail }); };
    // 会话挑选全用基线数据（迁移后指针表已删）：fork/copy 派生优先（判据见 derivedKind，
    // 门槛放宽到有锚点即可；基准库实测两类派生会话均为 0 个——见 5.0 的如实报告），
    // 普通会话要求文件与锚点都足量。
    const ptrsBySession = new Map<string, number>();
    for (const p of b.pointers) ptrsBySession.set(p.sessionId, (ptrsBySession.get(p.sessionId) ?? 0) + 1);
    const anchorsBySession = new Map<string, number>();
    for (const a of b.anchors) anchorsBySession.set(a.sessionId, (anchorsBySession.get(a.sessionId) ?? 0) + 1);
    const derivedCandidates = [...b.sessions.entries()]
        .filter(([sid, s]) => derivedKind(s) != null && (anchorsBySession.get(sid) ?? 0) >= 2 && (ptrsBySession.get(sid) ?? 0) > 0)
        .map(([sid, s]) => ({ sid, pid: s.pid, derived: derivedKind(s)!, ptrs: ptrsBySession.get(sid)! }))
        .sort((x, y) => y.ptrs - x.ptrs);
    const plainCandidates = [...b.sessions.entries()]
        .filter(([sid, s]) => derivedKind(s) == null && (ptrsBySession.get(sid) ?? 0) > 20 && (anchorsBySession.get(sid) ?? 0) >= 3)
        .map(([sid, s]) => ({ sid, pid: s.pid, derived: null as null, ptrs: ptrsBySession.get(sid)! }))
        .sort((x, y) => y.ptrs - x.ptrs);
    const chosen: { sid: string; pid: string; derived: "fork" | "copy" | null; ptrs: number }[] = [];
    if (derivedCandidates[0] != null) chosen.push(derivedCandidates[0]!);
    for (const c of plainCandidates) {
        if (chosen.length >= ROLLBACK_SESSIONS) break;
        chosen.push(c);
    }
    const derivedTotal = [...b.sessions.values()].filter((s) => derivedKind(s) != null).length;
    add("5.0 抽验会话挑选", chosen.length >= 2, `挑中 ${chosen.length} 个：${chosen.map((c) => `${c.sid.slice(0, 8)}（${c.derived ?? "普通"}，指针 ${c.ptrs}）`).join("，") || "无"}。fork/copy 派生判据 = 标题 _ckpt_N 后缀 / copy_source_session_id 非空（parent_session_id 非空是 subagent 子会话，非 fork 派生）；基准库派生会话 ${derivedTotal} 个，抽验以指针最多的普通会话承载，播种链在新号下的正确性由 checkpoint-seed-record / rollback-unified / fork-copy-parity 单测兜住`);

    // 注入生产打点探针：reconcile 的 restored/deleted/skipped 与 truncate afterSeq 是
    // 「文件面是否生效」的链内证据，失败时直接给出回滚链的实际行为。
    const probeLog: string[] = [];
    const rollback = MessageCheckpointFactory.createRollback(conn, { probe: (label, detail) => probeLog.push(`${label} ${JSON.stringify(detail ?? {})}`) });
    const entryById = new Map(b.entries.map((e) => [e.entryId, e] as const));
    const pointersByAnchor = new Map<string, BasePtr[]>();
    for (const p of b.pointers) {
        const key = `${p.sessionId}\u0000${p.messageId}`;
        const list = pointersByAnchor.get(key) ?? [];
        list.push(p);
        pointersByAnchor.set(key, list);
    }

    for (const session of chosen) {
        const root = SessionFiles.workplaceRoot(session.pid, session.sid);
        const anchorRows = (await q<Row>(conn, "SELECT message_id AS mid, created_at_ms AS at FROM message_checkpoint WHERE session_id = ? ORDER BY created_at_ms, message_id", [session.sid]))
            .map((r) => ({ mid: String(r.mid), at: num(r.at) }));
        // 只抽基线已知锚点：backfill 补点锚点的树来自迁移后 capture，基线指针没有它，
        // 预期树无法构建（它的回滚语义 = 恢复当时 live 全树，属启动维护行为）。
        const known = anchorRows.filter((a) => exp.anchors.has(`${session.sid}\u0000${a.mid}`));
        const picked = sampleIndices(known.length, ROLLBACK_ANCHORS_PER_SESSION).map((i) => known[i]!);
        // 预期目标树（spec 步骤 5 反解口径）：相对路径 → 迁移前该指针指向版本的 content_hash。
        // 回滚 mode 不在基线可独立预言（undo_send 判定依赖消息内容解析），按回滚链的双分支
        // 各备一棵：rewind → anchor 自身树；undo_send → prior（seq 更小的最近锚点）树，prior
        // 缺失时链路兜底回 anchor 自身。回滚正确时 live 必与其中一棵全等。
        const treeCache = new Map<string, Map<string, string | null>>();
        let nullEntries = 0;
        const treeOf = (mid: string): Map<string, string | null> => {
            const cached = treeCache.get(mid);
            if (cached != null) return cached;
            const tree = new Map<string, string | null>();
            for (const p of pointersByAnchor.get(`${session.sid}\u0000${mid}`) ?? []) {
                const er = exp.revByKey.get(`${p.entryId}:${p.version}`);
                if (er == null) continue;
                const legacy = entryById.get(p.entryId);
                let relPath: string | null = null;
                if (legacy == null) {
                    if (p.snapshot != null) relPath = p.snapshot.replace(/^\//, "");
                } else {
                    const mapped = mapDomainPathOf(legacy.scopeKey, legacy.path);
                    if (mapped.startsWith(`${root}/`)) relPath = mapped.slice(root.length + 1);
                    else if (p.snapshot != null) relPath = p.snapshot.replace(/^\//, "");
                }
                if (relPath == null) continue;
                if (er.hash == null) nullEntries += 1;
                tree.set(relPath, er.hash);
            }
            treeCache.set(mid, tree);
            return tree;
        };
        const priorOf = (mid: string): string | null => {
            const seq = b.messageSeq.get(mid);
            if (seq == null) return null;
            let best: { mid: string; seq: number } | null = null;
            for (const key of exp.anchors.keys()) {
                const [s, m] = key.split("\u0000");
                if (s !== session.sid || m === mid) continue;
                const ms = b.messageSeq.get(m!);
                if (ms == null || ms >= seq) continue;
                if (best == null || ms > best.seq) best = { mid: m!, seq: ms };
            }
            return best?.mid ?? null;
        };
        // 从最近往最早逐条回滚：晚锚点回滚会截掉其后消息与锚点，顺序不可反。
        let pass = 0;
        let hitSelf = 0;
        let hitPrior = 0;
        let droppedResidue = 0;
        let rewindResidue = 0;
        const fails: string[] = [];
        // 回滚链 rewind 的已知门控语义（spec 变更点 23 注释自述「hasDirectTargetTree === false
        // 时拿不到任何删除（漏删）」）：anchor 被 tool_result 前向配对到无锚点行时，
        // targetTree=prior 树恢复照常、删除集合被抑制——精确签名 = reconcile deleted=0 且有恢复活动。
        // 该形态与迁移无关（targetTree 数据迁移后完整、恢复内容逐字节正确），「live 多出」放行计数。
        const judge = (tree: Map<string, string | null>, actual: Map<string, string>, rewindShape: boolean): string | null => {
            for (const [rel, hash] of tree) {
                if (hash == null) continue; // 指向 deleted/NULL 版本的条目无内容可比，豁免。
                const got = actual.get(rel);
                if (got !== hash) return `${rel} 期望 ${hash.slice(0, 8)} 实际 ${got == null ? "无" : got.slice(0, 8)}`;
            }
            for (const rel of actual.keys()) {
                if (tree.has(rel)) continue;
                // 被剔除脏指针（版本行已丢失）的路径，迁移前同样恢复不出、删除候选也反解不出。
                if (exp.droppedPathsBySession.get(session.sid)?.has(rel)) { droppedResidue += 1; continue; }
                if (rewindShape) { rewindResidue += 1; continue; }
                return `live 多出 ${rel}`;
            }
            return null;
        };
        for (let i = picked.length - 1; i >= 0; i--) {
            const probeMark = probeLog.length;
            const a = picked[i]!;
            const still = (await q<Row>(conn, "SELECT 1 AS x FROM message_checkpoint WHERE session_id = ? AND message_id = ?", [session.sid, a.mid]))[0];
            if (still == null) { fails.push(`锚点@${a.at} 已被前序回滚截断`); break; }
            const res = await rollback.rollbackToMessage(session.sid, session.pid, a.mid);
            if (!res.ok) { fails.push(`锚点@${a.at} 回滚失败：${errText(res.error)}`); break; }
            const live = await q<Row>(conn, "SELECT path, content_hash AS h FROM vfs_entry WHERE entry_kind='file' AND content_hash IS NOT NULL AND path >= ? AND path < ?", [`${root}/`, rangeEnd(root)]);
            const actual = new Map(live.map((r) => [String(r.path).slice(root.length + 1), String(r.h)] as const));
            // 本轮回滚的 reconcile 打点（deleted=0 且有恢复活动 = rewind 漏删门控形态）。
            const probeDelta = probeLog.slice(probeMark).find((l) => l.startsWith("rollback.tx.reconcile-done"));
            const doneStats = probeDelta == null ? null : (JSON.parse(probeDelta.replace(/^rollback\.tx\.reconcile-done\s/, "")) as { restored: number; deleted: number; skipped: number });
            const rewindShape = doneStats != null && doneStats.deleted === 0 && doneStats.restored + doneStats.skipped > 0;
            const badSelf = judge(treeOf(a.mid), actual, rewindShape);
            const priorMid = priorOf(a.mid);
            const badPrior = priorMid == null ? "无 prior 锚点" : judge(treeOf(priorMid), actual, rewindShape);
            if (badSelf === null) { pass += 1; hitSelf += 1; }
            else if (badPrior === null) { pass += 1; hitPrior += 1; }
            else fails.push(`锚点@${a.at}：self 树不符（${badSelf}）；prior 树不符（${badPrior}）｜链内打点 ${probeLog.slice(probeMark).join(" → ")}`);
        }
        add(`5.${session.derived ? "a" : "b"} ${session.derived ?? "普通"}会话 ${session.sid.slice(0, 8)} 逐条回滚`, fails.length === 0,
            `锚点 ${picked.length} 个通过 ${pass}（最早与最近必含；命中 rewind 自身树 ${hitSelf} / undo_send prior 树 ${hitPrior}），脏指针残留（可解释差额）${droppedResidue}，rewind 漏删门控残留（链内语义、迁移前后一致）${rewindResidue}${fails.length ? "：" + fails.join("；") : ""}${nullEntries > 0 ? `；NULL hash 条目 ${nullEntries} 个豁免比对` : ""}`);
    }
}

function sampleIndices(total: number, want: number): number[] {
    if (total <= want) return Array.from({ length: total }, (_, i) => i);
    const set = new Set<number>([0, total - 1]);
    for (let k = 1; set.size < want && k < want - 1; k++) set.add(Math.round(((total - 1) * k) / (want - 1)));
    return [...set].sort((x, y) => x - y);
}

function errText(error: unknown): string {
    const e = error as { code?: string; message?: string; descriptor?: { key?: string } };
    return e?.code ?? e?.descriptor?.key ?? e?.message ?? String(error);
}

// ---------------------------------------------------------------------------
// 中断恢复（§6.2 步骤 7）与空库 no-op
// ---------------------------------------------------------------------------

async function crashRecover(sourceDb: string, mainCounts: MigCounts, results: CheckResult[]): Promise<void> {
    const add = (id: string, ok: boolean, detail: string): void => { results.push({ id, ok, detail }); };
    const crashDir = `${WORK_DIR}/crash`;
    rmSync(crashDir, { recursive: true, force: true });
    mkdirSync(crashDir, { recursive: true });
    const crashDb = `${crashDir}/novel_master_vfs`;
    // 正本可能已被 checkpoint 合并（wal/shm 不存在）——缺哪件跳哪件，只复制在场的。
    for (const suffix of ["", "-wal", "-shm"]) {
        if (existsSync(`${sourceDb}${suffix}`)) copyFileSync(`${sourceDb}${suffix}`, `${crashDb}${suffix}`);
    }

    // 子进程在迁移步骤 9 开头 SIGKILL 自己——真实中断，非注入异常（spec 步骤 9 是 T-MIG3 注入点）。
    const child = spawn("npx tsx --tsconfig tsconfig.test.json test/vfs-migration-verify.perf.ts crash " + crashDb + " 9", { cwd: ".", shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let childOut = "";
    child.stdout.on("data", (d: Buffer) => { childOut += String(d); });
    child.stderr.on("data", (d: Buffer) => { childOut += String(d); });
    const exit = await new Promise<{ code: number | null; signal: string | null }>((resolve) => {
        child.on("exit", (code, signal) => resolve({ code, signal }));
    });
    add("7.1 迁移中被强制杀进程", exit.signal === "SIGKILL" || childOut.includes("强制杀进程"), `退出 code=${exit.code} signal=${exit.signal}${childOut.includes("强制杀进程") ? "（hook 已进入步骤 9）" : ""}`);

    // 中断后副本应保持迁移前完整状态（单事务回滚）。
    const conn1 = await openDb(crashDb);
    const uv1 = num((await q<Row>(conn1, "PRAGMA user_version"))[0]?.user_version);
    const scopeCols = num((await q<Row>(conn1, "SELECT COUNT(*) AS n FROM pragma_table_info('vfs_entry') WHERE name='scope_key'"))[0]?.n);
    const mig1 = (await q<Row>(conn1, "SELECT id FROM schema_migrations WHERE id='vfs-unified-path-v1'")).length;
    add("7.2 中断后保持旧状态", uv1 === 22 && scopeCols === 1 && mig1 === 0, `user_version=${uv1}，scope_key 列=${scopeCols}，迁移登记=${mig1}`);
    await conn1.close();

    // 重新启动：迁移重新执行并成功，终态与主副本一致（随机技能名不同 → 只比计数与等式）。
    const conn2 = await openDb(crashDb);
    const t = performance.now();
    await NovelMasterBootstrap.init(conn2);
    const rerunMs = performance.now() - t;
    const uv2 = num((await q<Row>(conn2, "PRAGMA user_version"))[0]?.user_version);
    const mig2 = (await q<Row>(conn2, "SELECT id FROM schema_migrations WHERE id='vfs-unified-path-v1'")).length;
    const counts: MigCounts = {
        entries: num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_entry"))[0]?.n),
        revisions: num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_revision"))[0]?.n),
        anchors: num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM message_checkpoint"))[0]?.n),
        records: num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM checkpoint_record"))[0]?.n),
        recordBytes: num((await q<Row>(conn2, "SELECT COALESCE(SUM(LENGTH(payload)),0) AS n FROM checkpoint_record"))[0]?.n),
        blobs: num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_content_blob"))[0]?.n),
    };
    const countEqViol = num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_content_blob b WHERE b.ref_count <> (SELECT COUNT(*) FROM vfs_revision r WHERE r.content_hash = b.content_hash)"))[0]?.n);
    const existViol = num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_content_blob b WHERE NOT (b.ref_count > 0 OR EXISTS (SELECT 1 FROM vfs_entry e WHERE e.content_hash = b.content_hash))"))[0]?.n);
    const activeMissing = num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_revision WHERE status='active' AND (content_hash IS NULL OR content_hash NOT IN (SELECT content_hash FROM vfs_content_blob))"))[0]?.n);
    const headBroken = num((await q<Row>(conn2, "SELECT COUNT(*) AS n FROM vfs_entry e WHERE e.head_version <> 0 AND e.entry_kind='file' AND NOT EXISTS (SELECT 1 FROM vfs_revision r WHERE r.version = e.head_version AND r.path = e.path)"))[0]?.n);
    const countsSame = counts.entries === mainCounts.entries && counts.revisions === mainCounts.revisions && counts.anchors === mainCounts.anchors && counts.records === mainCounts.records && counts.blobs === mainCounts.blobs;
    add("7.3 重启迁移成功且与主副本一致", uv2 === 23 && mig2 === 1 && countsSame && countEqViol === 0 && existViol === 0 && activeMissing === 0 && headBroken === 0,
        `user_version=${uv2}，登记=${mig2}，计数一致=${countsSame}（entry ${counts.entries}/${mainCounts.entries}，rev ${counts.revisions}/${mainCounts.revisions}，锚点 ${counts.anchors}/${mainCounts.anchors}，record ${counts.records}/${mainCounts.records}，blob ${counts.blobs}/${mainCounts.blobs}），blob 两等式违例 ${countEqViol}/${existViol}，active 缺失=${activeMissing}，head 错位=${headBroken}，重跑 ${rerunMs.toFixed(0)}ms`);
    await conn2.close();
}

async function verifyEmptyDb(results: CheckResult[]): Promise<void> {
    const add = (id: string, ok: boolean, detail: string): void => { results.push({ id, ok, detail }); };
    const emptyDb = `${WORK_DIR}/empty.db`;
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${emptyDb}${suffix}`, { force: true });
    const conn = await openDb(emptyDb);
    // 迁移体步骤通知在自检 no-op 分支之前 return——收到任何 step 通知即说明没走 no-op。
    const seenSteps: string[] = [];
    const t = performance.now();
    await NovelMasterBootstrap.init(conn, {onStep: (step) => seenSteps.push(step)});
    const ms = performance.now() - t;
    const uv = num((await q<Row>(conn, "PRAGMA user_version"))[0]?.user_version);
    const scopeCols = num((await q<Row>(conn, "SELECT COUNT(*) AS n FROM pragma_table_info('vfs_entry') WHERE name='scope_key'"))[0]?.n);
    const mig = (await q<Row>(conn, "SELECT id FROM schema_migrations WHERE id='vfs-unified-path-v1'")).length;
    const rootRow = (await q<Row>(conn, "SELECT entry_kind AS k, parent_path AS pp FROM vfs_entry WHERE path='/'"))[0];
    add("E.1 空库迁移是空操作", seenSteps.length === 0 && uv === 23 && scopeCols === 0 && mig === 1,
        `迁移体步骤通知 ${seenSteps.length} 条（自检 no-op 应为 0），user_version=${uv}，scope_key=${scopeCols}，登记=${mig}，根行=${rootRow != null ? `${rootRow.k}/parent=${rootRow.pp}` : "缺失"}`);
    add("E.2 空库 bootstrap 耗时", true, `${ms.toFixed(0)}ms`);
    await conn.close();
}

// ---------------------------------------------------------------------------
// 模式分发
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
    const mode = process.argv[2];
    if (mode === "crash") {
        const dbPath = process.argv[3]!;
        const step = process.argv[4]!;
        const conn = await openDb(dbPath);
        await NovelMasterBootstrap.init(conn, {
            onStep: (s) => {
                if (s === step) {
                    console.error(`[crash] 迁移步骤 ${s} 强制杀进程（SIGKILL）`);
                    process.kill(process.pid, "SIGKILL");
                }
            },
        });
        console.error("[crash] bootstrap 完成（钩子步骤号不匹配，未触发中断）");
        await conn.close();
        return;
    }
    if (mode !== "verify") throw new Error(`未知模式 ${mode}（verify <正本库路径> | crash <副本路径> <步骤号>）`);
    const sourceDb = process.argv[3] ?? "../../tmp/device-db/novel_master_vfs";

    mkdirSync(WORK_DIR, { recursive: true });
    const workDb = `${WORK_DIR}/novel_master_vfs`;
    for (const suffix of ["", "-wal", "-shm"]) {
        rmSync(`${workDb}${suffix}`, { force: true });
        // 正本可能已被 checkpoint 合并（wal/shm 不存在）——缺哪件跳哪件，只复制在场的。
        if (existsSync(`${sourceDb}${suffix}`)) copyFileSync(`${sourceDb}${suffix}`, `${workDb}${suffix}`);
    }

    const results: CheckResult[] = [];
    const conn = await openDb(workDb);

    // §6.2 步骤 2：迁移前基线导出（全量归档 tmp/，内存副本供比对）。
    const baseline = await exportBaseline(workDb, conn);
    writeFileSync(`${WORK_DIR}/baseline-archive.json`, JSON.stringify({
        userVersion: baseline.userVersion,
        counts: { entries: baseline.entries.length, revisions: baseline.revisions.length, anchors: baseline.anchors.length, pointers: baseline.pointers.length, dirRules: baseline.dirRules.length, fileRules: baseline.fileRules.length, disabledSkills: baseline.disabledSkills.length, agentRows: baseline.agentRows.length, blobs: baseline.blobs.length, packMembers: baseline.packMemberCount },
        sizeBefore: baseline.sizeBefore,
        entriesFull: baseline.entries, revisionsFull: baseline.revisions,
        anchorsFull: baseline.anchors, pointersFull: baseline.pointers,
        dirRulesFull: baseline.dirRules, fileRulesFull: baseline.fileRules,
        disabledSkillsFull: baseline.disabledSkills, agentRowsFull: baseline.agentRows, blobsFull: baseline.blobs,
    }));
    console.log(`[baseline] user_version=${baseline.userVersion} entries=${baseline.entries.length} revisions=${baseline.revisions.length} anchors=${baseline.anchors.length} pointers=${baseline.pointers.length} blobs=${baseline.blobs.length} packMembers=${baseline.packMemberCount}`);
    console.log(`[baseline] 会话 ${baseline.sessions.size}，fork 派生（标题 _ckpt_N）${[...baseline.sessions.values()].filter((s) => derivedKind(s) === "fork").length}，copy 派生 ${[...baseline.sessions.values()].filter((s) => derivedKind(s) === "copy").length}，subagent 子会话（parent_session_id 非空，非 fork 派生）${[...baseline.sessions.values()].filter((s) => s.parentSid != null).length}`);

    const exp = buildExpectation(baseline);
    console.log(`[expect] rev_map=${exp.expRevs.length}（孤儿丢弃 无指针 ${exp.orphanDropped.noPointer}/快照NULL ${exp.orphanDropped.nullSnapshot}/会话已删 ${exp.orphanDropped.sessionGone}），悬空补头 ${exp.danglingHeadRepaired}，无历史置0 ${exp.fileRowWithoutHistory}，目录期望 ${exp.dirSet.size}，技能目录 ${exp.skillDirs.length}`);

    // §6.2 步骤 3：真实 bootstrap 链路迁移。
    const mig = await runMigration(conn);
    console.log(`[migrate] bootstrap 全程 ${mig.totalMs.toFixed(0)}ms；迁移体分步 ${mig.stepMs.map(([s, ms]) => `#${s}=${ms.toFixed(0)}ms`).join(" ")}`);

    // 排空迁移事务提交后安排的维护任务（blob-gc / version-cleanup 等走 setImmediate 脱栈，
    // 不等它们跑完就比对会把「启动维护的合法收走」误报成迁移缺陷）。
    await new Promise((resolve) => setTimeout(resolve, 800));

    // §6.2 步骤 4/6/8：迁移后核验。
    const { counts } = await verifyPostMigration(conn, baseline, exp, results);

    // 迁移后体积（checkpoint truncate 后量，回滚抽验之前）。
    await conn.execute("PRAGMA wal_checkpoint(TRUNCATE)");
    const sizeAfter = (p: string): number => { try { return statSync(p).size; } catch { return 0; } };
    results.push({ id: "6.3 库文件体积变化", ok: true, detail: `迁移前三件 ${(baseline.sizeBefore.main + baseline.sizeBefore.wal + baseline.sizeBefore.shm)}B（主文件 ${baseline.sizeBefore.main}）→ 迁移后主文件 ${sizeAfter(workDb)}B` });

    // §6.2 步骤 5：回滚可用性抽验（放最后——回滚会改写工作区与检查点）。
    await rollbackProbe(conn, baseline, exp, results);
    await conn.close();

    // §6.2 步骤 7：中断恢复。附加：空库 no-op。
    await crashRecover(sourceDb, counts, results);
    await verifyEmptyDb(results);

    // 汇总输出 + 报告归档（spec T-MIG4：人工核对报告归档 tmp/）。
    const fails = results.filter((r) => !r.ok);
    console.log("\n===== 验证结果 =====");
    for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  ${r.detail}`);
    console.log(`\n合计 ${results.length} 项：通过 ${results.length - fails.length}，失败 ${fails.length}`);
    writeFileSync(`${WORK_DIR}/report.json`, JSON.stringify({ results, migMs: mig.totalMs, stepMs: mig.stepMs }, null, 2));
    console.log(`报告归档 ${WORK_DIR}/report.json`);
    if (fails.length > 0) process.exitCode = 1;
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
