/**
 * skill-register-gc（注册表孤儿行清理）契约测试。
 *
 * skill_register 是纯开关表（无行 = 启用）：目录里消失的技能的行、已删/
 * 软删项目范围的行都是孤儿行，由 db-maintenance 手动「数据清理」链的
 * skillRegisterGc 行 purgeOrphanRows 清走；在用技能的行（含 enabled=0）绝不
 * 被碰，无孤儿零写入。
 *
 * @module test/maintenance/skill-register-gc
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";

novelMasterTestFixture();

function entry(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n正文\n`;
}

/** 直查注册表全表行。 */
async function allRows(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<Array<{ scope_key: string; skill_name: string; enabled: number }>> {
    return await ctx.conn.query<{ scope_key: string; skill_name: string; enabled: number }>("SELECT scope_key, skill_name, enabled FROM skill_register ORDER BY scope_key, skill_name");
}

describe("skill-register-gc（孤儿行清理）", () => {
    it("目录里消失的技能的行被删；在用技能的行（含 enabled=0 / enabled=1）保留", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const gone = `gc-gone-${suffix}`;
        const keptOn = `gc-kept-on-${suffix}`;
        const keptOff = `gc-kept-off-${suffix}`;
        unwrap(await skills.writeSkillFile({ domain: "global", name: gone, content: entry(gone, "将被直删") }));
        unwrap(await skills.writeSkillFile({ domain: "global", name: keptOn, content: entry(keptOn, "保留开启") }));
        unwrap(await skills.writeSkillFile({ domain: "global", name: keptOff, content: entry(keptOff, "保留关闭") }));
        // 显式行两种形态：keptOn 先关再开（落 enabled=1 显式行）；keptOff 只关（enabled=0）。
        unwrap(await skills.setDisabled("global", keptOn, true));
        unwrap(await skills.setDisabled("global", keptOn, false));
        unwrap(await skills.setDisabled("global", keptOff, true));
        // gone 先落关闭行再直删目录（孤儿行形态；孤儿行可带任意 enabled 值）。
        unwrap(await skills.setDisabled("global", gone, true));
        unwrap(await ctx.globalMetaVfs().rm(`/meta/skills/${gone}`, { recursive: true }));

        // 对象装配拍板②：SkillRegisterGc 对象字面量补成类登记内部行 skillRegisterGc，
        // 事务入口迁移后不再吃 conn，行实例方法直接调。
        unwrap(await getInternalRow("skillRegisterGc").purgeOrphanRows());

        const rows = await allRows(ctx);
        assert.ok(!rows.some((row) => row.skill_name === gone), "目录里消失的技能的行被删");
        assert.deepEqual(rows.find((row) => row.skill_name === keptOn), { scope_key: "global", skill_name: keptOn, enabled: 1 }, "在用技能行保留（enabled=1 不被碰）");
        assert.deepEqual(rows.find((row) => row.skill_name === keptOff), { scope_key: "global", skill_name: keptOff, enabled: 0 }, "在用技能行保留（enabled=0 不被碰）");
    });

    it("范围已不存在的行被删（项目软删后）；global 范围行不受影响；scope 形态未知的行按孤儿收走", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-gc-${suffix}`));
        const name = `gc-proj-${suffix}`;
        const globalKept = `gc-global-kept-${suffix}`;
        unwrap(await skills.writeSkillFile({ domain: "project", name, content: entry(name, "随项目消失"), projectId: project.id }));
        unwrap(await skills.setDisabled({ projectId: project.id }, name, true));
        // global 域在用技能（目录 + 显式关闭行），项目删除后必须保留。
        unwrap(await skills.writeSkillFile({ domain: "global", name: globalKept, content: entry(globalKept, "全局在用") }));
        unwrap(await skills.setDisabled("global", globalKept, true));

        // 软删（不 purge）：项目范围已不在用，注册表行按孤儿收走。
        unwrap(await ctx.projects.deleteByIds([project.id]));
        await ctx.conn.execute("INSERT INTO skill_register (scope_key, skill_name, enabled) VALUES ('weird-scope', ?, 0)", [name]);

        unwrap(await getInternalRow("skillRegisterGc").purgeOrphanRows());

        const rows = await allRows(ctx);
        assert.ok(!rows.some((row) => row.scope_key === `project:${project.id}`), "已软删项目范围的行被删");
        assert.ok(!rows.some((row) => row.scope_key === "weird-scope"), "scope 形态未知的行按孤儿收走");
        assert.deepEqual(rows.find((row) => row.skill_name === globalKept), { scope_key: "global", skill_name: globalKept, enabled: 0 }, "global 范围行不受项目删除影响");
    });

    it("无孤儿时不写库", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const name = `gc-clean-${suffix}`;
        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "在用技能") }));
        unwrap(await skills.setDisabled("global", name, true));

        const changesBefore = Number((await ctx.conn.query<{ n: number }>("SELECT total_changes() AS n"))[0]!.n);
        unwrap(await getInternalRow("skillRegisterGc").purgeOrphanRows());
        const changesAfter = Number((await ctx.conn.query<{ n: number }>("SELECT total_changes() AS n"))[0]!.n);
        assert.equal(changesAfter, changesBefore, "无孤儿零写入");
    });

    it("手动「数据清理」链（runDatabaseMaintenance）执行本清理步", async () => {
        const ctx = getNovelMasterTestContext();
        const skills = freshCore(ctx.conn).get("skillsService");
        const suffix = testIsolationSuffix();
        const name = `gc-chain-${suffix}`;
        unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry(name, "链路用例") }));
        unwrap(await skills.setDisabled("global", name, true));
        unwrap(await ctx.globalMetaVfs().rm(`/meta/skills/${name}`, { recursive: true }));

        // 对象装配拍板②：DbMaintenance 的 create(conn) 工厂拆掉补成类登记内部行
        // dbMaintenance，连接经类内取值属性取，实例方法直接调。
        const result = unwrap(await getInternalRow("dbMaintenance").runDatabaseMaintenance());

        assert.ok(result.after.pageCount > 0, "维护链路正常完成");
        assert.equal((await allRows(ctx)).some((row) => row.skill_name === name), false, "孤儿行随手动清理链被删");
    });
});
