/**
 * ImportDirRules 单测（T-WP1 ④：ensure-import-dir-rules 按 targetDir 派生目录链
 * upsert dir_rule）。
 *
 * 两个半面：
 * - **stub 半面**：内存 stub 记录调用参数，锁「求差补行 / 目录链派生 / 吞错」契约；
 * - **真实库半面**（Step 12 收口落位的等价性契约）：自建内存库 + 真实仓储，锁
 *   「helper 补入行与 WorkplacePort.setDirRule 产物逐字段等价」与 dir_path 键形
 *   （规则行落在 workplace_dir_rule 表内、键 = 目录绝对路径）。
 *
 * 全部自建库直驱，不走 novel-master-fixture（G-34 挡面，Step 10 收口）。
 *
 * @module test/vfs/logic/ensure-import-dir-rules
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { VfsEntryPort } from "../../../src/internal/domain/repository/vfs/port/vfs-entry.port.js";
import type { WorkplaceDirRule } from "../../../src/api/model/workplace/workplace-types.js";
import type { WorkplaceRepository } from "../../../src/internal/domain/repository/workplace/port/workplace.port.js";
import {  ImportDirRules  } from "../../../src/internal/domain/component/vfs/import-dir-rules.js";
import {  ImportDirRuleEnsurer  } from "../../../src/internal/domain/manager/vfs/ensure-import-dir-rules.manager.js";
import {  SqliteWorkplaceRepository  } from "../../../src/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import {  SqliteVfsEntryRepository  } from "../../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import type { RepositoryConstructor, TxRepositories } from "../../../src/internal/infra/tdbc/ports/repository-manager.port.js";
import {  freshCore  } from "../../helpers/fresh-core.js";
import {  boundWorkplace  } from "../../helpers/bound-workplace.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import {  openCheckpointDb, checkpointTestId  } from "../../helpers/checkpoint-db.js";

/** 最小 stub：记录调用参数，可注入返回值 / 抛错。 */
function makeStubs(options?: {
    directories?: string[];
    existingRules?: WorkplaceDirRule[];
    listRulesError?: Error;
    upsertError?: Error;
}) {
    const calls = {
        vfsPrefix: [] as string[],
        listedPrefixes: [] as string[],
        upserted: [] as WorkplaceDirRule[],
    };
    const vfsRepo = {
        // 统一路径模型：目录全集查询无 scope 维度
        listDirectoryPathsUnderPrefix: async (prefix: string) => {
            calls.vfsPrefix.push(prefix);
            return options?.directories ?? [];
        },
    } as unknown as VfsEntryPort;
    const workplaceRepo = {
        listDirRulesUnderPrefix: async (rootPath: string) => {
            calls.listedPrefixes.push(rootPath);
            if (options?.listRulesError) {
                throw options.listRulesError;
            }
            return options?.existingRules ?? [];
        },
        upsertDirRule: async (rule: WorkplaceDirRule) => {
            if (options?.upsertError) {
                throw options.upsertError;
            }
            calls.upserted.push(rule);
        },
    } as unknown as WorkplaceRepository;
    return { vfsRepo, workplaceRepo, calls };
}

/** 按构造器交回夹具仓储（stub 半面交 stub、真实半面交真仓）；成类后仓储经取件口在类内取，视图即注入缝。 */
function reposView(made: ReadonlyArray<readonly [RepositoryConstructor, unknown]>): TxRepositories {
    const byCtor = new Map(made);
    return { get: (ctor) => byCtor.get(ctor) as never };
}

describe("ImportDirRuleEnsurer.ensureInTransaction（stub 单测）", () => {
    it("按 targetDir 派生：目录全集与既有行都按同一绝对前缀求差", async () => {
        const target = "/projects/p1/sessions/s1/workplace/角色";
        const { vfsRepo, workplaceRepo, calls } = makeStubs({
            directories: ["/projects/p1/sessions/s1/workplace", target],
            existingRules: [unwrap(ImportDirRules.buildDefault(target))],
        });
        await new ImportDirRuleEnsurer().ensureInTransaction(reposView([[SqliteVfsEntryRepository, vfsRepo], [SqliteWorkplaceRepository, workplaceRepo]]), { directoryPath: target });
        // 目录全集查询与既有行读取共用 targetDir 前缀（无 scope 键，变更点 35）
        assert.deepEqual(calls.vfsPrefix, [target]);
        assert.deepEqual(calls.listedPrefixes, [target]);
        // targetDir 自身已有行 → 跳过；无行的目录照常补行
        assert.deepEqual(calls.upserted.map((rule) => rule.dirPath), ["/projects/p1/sessions/s1/workplace"]);
    });

    it("T-I6: 空差集零写入——已有行（含 rule_off）全部跳过", async () => {
        const target = "/projects/p1/sessions/s1/workplace/角色";
        const { vfsRepo, workplaceRepo, calls } = makeStubs({
            directories: [`${target}`, `${target}/开场`],
            existingRules: [
                unwrap(ImportDirRules.buildDefault(target)),
                { ...unwrap(ImportDirRules.buildDefault(`${target}/开场`)), ruleEnabled: false },
            ],
        });
        await new ImportDirRuleEnsurer().ensureInTransaction(reposView([[SqliteVfsEntryRepository, vfsRepo], [SqliteWorkplaceRepository, workplaceRepo]]), { directoryPath: target });
        assert.equal(calls.upserted.length, 0);
    });

    it("补行只覆盖无行目录，行内字段为默认启用", async () => {
        const target = "/projects/p1/sessions/s1/workplace/角色";
        const { vfsRepo, workplaceRepo, calls } = makeStubs({
            directories: [`${target}`, `${target}/开场`, `${target}/世界书`],
            existingRules: [
                { ...unwrap(ImportDirRules.buildDefault(`${target}/世界书`)), ruleEnabled: false },
            ],
        });
        await new ImportDirRuleEnsurer().ensureInTransaction(reposView([[SqliteVfsEntryRepository, vfsRepo], [SqliteWorkplaceRepository, workplaceRepo]]), { directoryPath: target });
        assert.deepEqual(
            calls.upserted.map((rule) => rule.dirPath),
            [target, `${target}/开场`],
        );
        for (const rule of calls.upserted) {
            assert.equal(rule.ruleEnabled, true);
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
        }
    });

    it("T-I6: 吞错路径——listDirRulesUnderPrefix 抛错时 doesNotReject 且 console.warn 一次", async () => {
        const { vfsRepo, workplaceRepo } = makeStubs({
            listRulesError: new Error("workplace-boom"),
        });
        const originalWarn = console.warn;
        const warnCalls: unknown[][] = [];
        console.warn = (...args: unknown[]) => {
            warnCalls.push(args);
        };
        try {
            await assert.doesNotReject(
                new ImportDirRuleEnsurer().ensureInTransaction(reposView([[SqliteVfsEntryRepository, vfsRepo], [SqliteWorkplaceRepository, workplaceRepo]]), { directoryPath: "/projects/p1/sessions/s1/workplace" })
            );
        } finally {
            console.warn = originalWarn;
        }
        assert.equal(warnCalls.length, 1);
    });
});

describe("ImportDirRuleEnsurer.ensureInTransaction（真实库半面，Step 12 落位）", () => {
    it("T-WP1④: 目录链按 targetDir 派生 upsert dir_rule，行与 setDirRule 产物逐字段等价", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const workplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        // 导入落嵌套目录与文件：write 自动建父目录链（角色/开场 目录行随之落库）
        await db.writeWorkplaceFile(projectId, sessionId, "角色/开场/正文.md", "x");
        await db.writeWorkplaceFile(projectId, sessionId, "世界书.md", "y");

        await new ImportDirRuleEnsurer().ensureInTransaction(
            reposView([[SqliteVfsEntryRepository, new SqliteVfsEntryRepository(db.conn)], [SqliteWorkplaceRepository, new SqliteWorkplaceRepository(db.conn)]]),
            { directoryPath: workplaceRoot },
        );

        // 补行落在 workplace_dir_rule 表、键 = 目录绝对路径；根自身不在候选外
        //（导入目标根若无行同样补默认行——与旧「域根跳过」不同，新模型根规则行合法）
        const repo = new SqliteWorkplaceRepository(db.conn);
        const listed = await repo.listDirRulesUnderPrefix(workplaceRoot);
        const listedPaths = listed.map((rule) => rule.dirPath).sort();
        assert.ok(listedPaths.includes(workplaceRoot), "workplace 根目录规则行应补出");
        assert.ok(listedPaths.includes(`${workplaceRoot}/角色`), "一级子目录规则行应补出");
        assert.ok(listedPaths.includes(`${workplaceRoot}/角色/开场`), "嵌套子目录规则行应补出");

        // 等价性契约：helper 补入行与 setDirRule 无既有行时的产物逐字段等价
        const service = boundWorkplace(freshCore(db.conn).get("workplaceService"), workplaceRoot);
        const manualDir = `${workplaceRoot}/手工对照`;
        unwrap(await service.setDirRule({ dirPath: manualDir }));
        const manualRule = unwrap(await service.getDirRule(manualDir));
        assert.ok(manualRule != null);
        for (const rule of listed) {
            assert.equal(rule.ruleEnabled, manualRule!.ruleEnabled);
            assert.equal(rule.sortField, manualRule!.sortField);
            assert.equal(rule.sortOrder, manualRule!.sortOrder);
            assert.equal(rule.headCount, manualRule!.headCount);
            assert.equal(rule.tailCount, manualRule!.tailCount);
            assert.equal(rule.fillPolicy, manualRule!.fillPolicy);
        }
    });

    it("重复 ensure 幂等：已有行（含 rule_off）不覆盖", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const workplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        await db.writeWorkplaceFile(projectId, sessionId, "角色/人物.md", "x");
        const repo = new SqliteWorkplaceRepository(db.conn);
        // 预置一条显式 rule_off 行
        unwrap(await repo.upsertDirRule({ ...unwrap(ImportDirRules.buildDefault(`${workplaceRoot}/角色`)), ruleEnabled: false }));

        await new ImportDirRuleEnsurer().ensureInTransaction(
            reposView([[SqliteVfsEntryRepository, new SqliteVfsEntryRepository(db.conn)], [SqliteWorkplaceRepository, repo]]),
            { directoryPath: workplaceRoot },
        );

        const rule = unwrap(await repo.findDirRule(`${workplaceRoot}/角色`));
        assert.ok(rule != null);
        assert.equal(rule.ruleEnabled, false, "已有 rule_off 行不应被默认启用行覆盖");
    });
});
