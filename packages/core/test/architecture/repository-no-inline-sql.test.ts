/**
 * 仓储不直写 SQL 守卫（负责人规矩：凡「某层不许做某事」必须同时落一条守卫测试，
 * 按「引用了什么」判定，并配「故意违规必须被抓到」的牙口断言）。
 *
 * 规矩：DML（SELECT / INSERT / UPDATE / DELETE）一律写在
 * resources/sql/mapper/*.mapper.xml（MyBatis 形态），由 scripts/gen-sql-mapper.mjs
 * 生成 src/internal/generated/sql/<功能>/*.generated.ts，代码 import 生成物执行。
 * 例外通道（语句开头放行）：无参数 PRAGMA 与 VACUUM / ATTACH / DETACH 直执行、
 * 留在 TS 里的 DDL（CREATE / DROP / ALTER，经 resources/sql/schema 与迁移机制）。
 *
 * 扫描范围：packages/core/src 全树 .ts；generated/ 目录除外（生成物专区，天然
 * 不含手写 SQL）。
 *
 * 「SQL 文本」判定（防误伤恰好以 Delete / Select / Update 开头的普通文案与
 * HTTP 方法名这类字符串）：候选文本 trimStart 后以 DML 关键字开头、且带一个
 * SQL 子句关键字（from / into / set / where / values）才算 SQL 文本；以例外
 * 通道关键字开头的直接放行。唯一放宽子句要求的是执行点实参（①）：传给
 * query / execute / run 的字符串字面量只要 DML 开头即红——执行点的字符串
 * 不是文案。
 *
 * 按字符串字面量形态判四条（AST 判形态，注释与标识符不误伤；与
 * test/infra/sql-template/no-dollar-in-repository-sql.test.ts 的 MyBatis ${…}
 * 插值守卫扫的形态不同，互不重叠）：
 * ① 传给 .query / .execute / .run 的引号字符串字面量（任一实参位，覆盖
 *    conn.query(sql) 与 TdbcTemplate.query(conn, parser, sql) 两形）以 DML
 *    关键字开头即红；例外通道开头豁免；
 * ② 反引号模板的静态文本（剥掉 ${…} 插值段）是 SQL 文本即红（动态拼装型
 *    直写 SQL，mapper 生成物没有它的一席之地）；
 * ③ const 声明的值（含数组元素）是 SQL 文本——SQL 常量即红（SOFT_DELETED_BYTES_SQL
 *    那种聚合数组就是这一条抓的形态，现已迁 db-maintenance.mapper.xml）；
 * ④ 对象属性的字符串值是 SQL 文本即红（`{ sql: "SELECT …" }` 形态；
 *    `addColumnSql: "ALTER TABLE …"` 走 DDL 例外通道放行）。
 *
 * 守卫扫描函数是接收源码文本的纯函数，本文件对它做牙口断言；并对
 * packages/core/src 全树做零命中断言（base-sqlite-chat.repository.ts 的
 * findById/delete 模板拼装已收进 chat-*.mapper.xml，bootstrap 种子与
 * align-schema 探查已收进各自 mapper，2026-12-13 起全树零命中启用）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/** DML 关键字：候选文本开头命中即进入「SQL 文本」判定。 */
const DML_START_RE = /^(select|insert|update|delete)\b/i;
/** 例外通道关键字：开头命中即放行（无参数 PRAGMA、非查询形态直执行、DDL 留 TS）。 */
const ALLOWED_START_RE = /^(pragma|vacuum|attach|detach|create|drop|alter)\b/i;
/** SQL 子句关键字：DML 开头之外还需带一个子句词，才算「SQL 文本」。 */
const SQL_CLAUSE_RE = /\b(from|into|set|where|values)\b/i;
/** 执行方法名：①盯的调用面。 */
const EXEC_METHODS = new Set(["query", "execute", "run"]);

interface Violation {
    rule: string;
    detail: string;
}

/**
 * 模板字面量的静态文本：剥掉 ${…} 插值段（花括号深度配对，插值里的嵌套
 * 模板整体跳过、转义不吃字符），插值位置留一个空格占位。
 */
function staticTextOfTemplate(raw: string): string {
    let out = "";
    let i = 0;
    while (i < raw.length) {
        if (raw.startsWith("${", i)) {
            let depth = 1;
            i += 2;
            while (i < raw.length && depth > 0) {
                const ch = raw[i];
                if (ch === "\\") {
                    i += 2;
                    continue;
                }
                if (ch === "`") {
                    i += 1;
                    while (i < raw.length && raw[i] !== "`") i += raw[i] === "\\" ? 2 : 1;
                    i += 1;
                    continue;
                }
                if (ch === "{") depth += 1;
                else if (ch === "}") depth -= 1;
                i += 1;
            }
            out += " ";
            continue;
        }
        out += raw[i];
        i += 1;
    }
    return out;
}

/** 模板 getText 归一：剥插值 + 去反引号，供关键字判定。 */
function normalizedTemplateText(node: ts.Node): string {
    return staticTextOfTemplate(node.getText()).replace(/`/g, " ");
}

/**
 * 「SQL 文本」判定：例外通道开头放行；DML 开头即红（requireClause 时还需带
 * 一个子句关键字，挡普通文案误伤）；其余不认。
 */
function sqlTextKind(text: string, requireClause: boolean): "red" | "allowed" | "none" {
    const trimmed = text.trimStart();
    if (ALLOWED_START_RE.test(trimmed)) return "allowed";
    if (DML_START_RE.test(trimmed) && (!requireClause || SQL_CLAUSE_RE.test(trimmed))) return "red";
    return "none";
}

/**
 * 守卫扫描纯函数：单文件源码 → 违规清单（①②③④各记各的；③认领的常量模板
 * 不再给 ② 重复计一次）。
 */
function collectInlineSqlViolations(src: string): Violation[] {
    const sf = ts.createSourceFile("repo-source.ts", src, ts.ScriptTarget.Latest, true);
    const violations: Violation[] = [];
    const constOwned = new Set<ts.Node>();
    const visit = (node: ts.Node): void => {
        // ①：query/execute/run（属性调用或裸调用）的任一实参是引号字符串且以
        // DML 关键字开头即红（执行点的字符串不是文案，不要求子句词）；例外
        // 通道开头豁免。模板实参归 ②。
        if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const methodName = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : undefined;
            if (methodName != null && EXEC_METHODS.has(methodName)) {
                for (const arg of node.arguments) {
                    if (!ts.isStringLiteral(arg)) continue;
                    if (sqlTextKind(arg.text, false) === "red") violations.push({ rule: "① 传给 query/execute/run 的 SQL 字符串字面量", detail: arg.text });
                }
            }
        }
        // ③：const 声明（含数组元素）的值是 SQL 文本——SQL 常量。先拆掉 TS 6
        // 给 `[...] as const` 套的 AsExpression/括号壳再收直接元素；先于子节点
        // 入账，认领的模板节点进 constOwned，②不再重复计。
        if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Const) !== 0) {
            for (const decl of node.declarations) {
                let value = decl.initializer;
                if (value == null) continue;
                while (ts.isAsExpression(value) || ts.isParenthesizedExpression(value)) value = value.expression;
                const candidates = ts.isArrayLiteralExpression(value) ? value.elements : [value];
                for (const element of candidates) {
                    if (!ts.isStringLiteral(element) && !ts.isTemplateLiteral(element)) continue;
                    const text = (ts.isStringLiteral(element) ? element.text : normalizedTemplateText(element)).trimStart();
                    if (sqlTextKind(text, true) !== "red") continue;
                    constOwned.add(element);
                    violations.push({ rule: "③ 以 SQL 关键字开头的 SQL 常量", detail: `${decl.name.getText()}（${text.trim().slice(0, 48)}…）` });
                }
            }
        }
        // ②：反引号模板（含插值与否）静态文本是 SQL 文本即红；被 ③ 认领的跳过。
        // ts.isTemplateLiteral 在 TS 6 同时覆盖 TemplateExpression 与无插值的 FirstTemplateToken。
        if (ts.isTemplateLiteral(node) && !constOwned.has(node)) {
            const text = normalizedTemplateText(node);
            if (sqlTextKind(text, true) === "red") violations.push({ rule: "② 反引号模板带 SQL 关键字", detail: text.trim().slice(0, 48) });
        }
        // ④：对象属性的字符串值是 SQL 文本即红（{ sql: "SELECT …" } 形态）；
        // DDL 例外通道值（addColumnSql: "ALTER TABLE …"）开头放行。
        if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer)) {
            if (sqlTextKind(node.initializer.text, true) === "red") violations.push({ rule: "④ 对象属性的字符串值是 SQL 文本", detail: `${node.name.getText()}（${node.initializer.text.trim().slice(0, 48)}…）` });
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return violations;
}

/** 牙口夹具：双引号 SELECT 直接传给 query（①的判红形态）。 */
const RED_QUOTED_SELECT = [
    "class DirtyRepo {",
    "    async list(conn: { query(sql: string): Promise<unknown[]> }): Promise<unknown[]> {",
    `        return conn.query("SELECT id FROM chat_project WHERE deleted_at_ms IS NULL");`,
    "    }",
    "}",
].join("\n");

/** 牙口夹具：反引号 DELETE 模板（${table} 动态拼装）传给 execute（②的判红形态）。 */
const RED_TEMPLATE_DELETE = [
    "class DirtyRepo {",
    "    async wipe(conn: { execute(sql: string): Promise<void> }, table: string): Promise<void> {",
    "        await conn.execute(`DELETE FROM ${table}`);",
    "    }",
    "}",
].join("\n");

/** 牙口夹具：SQL 常量——聚合数组（SOFT_DELETED_BYTES_SQL 同形）与单值模板（③的判红形态）。 */
const RED_SQL_CONSTS = [
    "const AGG_SQL = [",
    "    `SELECT COUNT(*) AS n FROM chat_message`,",
    `    "UPDATE chat_project SET name = 'x'",`,
    "] as const;",
    "const PRUNE_SQL = `DELETE FROM session_kkv_entry WHERE value = ''`;",
].join("\n");

/** 牙口夹具：对象属性值携带 SELECT 文本（④的判红形态）。 */
const RED_OBJECT_PROPERTY_SQL = [
    "const DTO = {",
    `    sql: "SELECT id FROM chat_project WHERE deleted_at_ms IS NULL",`,
    "};",
].join("\n");

/** 合规夹具：生成物取键执行 + PRAGMA / VACUUM / DDL 例外通道，零违规。 */
const GREEN_GENERATED_AND_PRAGMA = [
    `import { ChatProjectSql } from "@/internal/generated/sql/chat/chat_project.mapper.generated.js";`,
    "class CleanRepo {",
    "    async read(conn: { query(sql: string): Promise<unknown[]>; execute(sql: string): Promise<void> }): Promise<void> {",
    "        await conn.query(ChatProjectSql.list);",
    `        await conn.query("PRAGMA page_count");`,
    `        await conn.execute("PRAGMA wal_checkpoint(FULL)");`,
    `        await conn.execute("VACUUM");`,
    "    }",
    "}",
].join("\n");

/** 合规夹具：DDL 属性值走例外通道；以 DML 词开头的普通文案不是 SQL 文本（无子句词）。 */
const GREEN_DDL_PROPERTY_AND_PROSE = [
    "const MIGRATION = {",
    `    addColumnSql: "ALTER TABLE chat_project ADD COLUMN agent_config_json TEXT",`,
    `    label: "Delete failed: a session is still generating",`,
    `    method: "DELETE",`,
    "};",
].join("\n");

/** 全树扫描：packages/core/src 的 .ts，generated/ 目录除外（生成物专区）。 */
function walkTsFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === "generated") continue;
            walkTsFiles(full, out);
        } else if (entry.name.endsWith(".ts")) {
            out.push(full);
        }
    }
    return out;
}

const SRC_ROOT = join(import.meta.dirname, "../../src");

describe("仓储不直写 SQL 守卫（src 全树扫描纯函数）", () => {
    it("守卫有牙：双引号 SELECT 直查判红（①）", () => {
        assert.deepEqual(collectInlineSqlViolations(RED_QUOTED_SELECT).map((v) => v.rule), ["① 传给 query/execute/run 的 SQL 字符串字面量"], "双引号 SELECT 传给 query 必须判红");
    });

    it("守卫有牙：反引号 DELETE 模板（动态拼装）判红（②）", () => {
        assert.deepEqual(collectInlineSqlViolations(RED_TEMPLATE_DELETE).map((v) => v.rule), ["② 反引号模板带 SQL 关键字"], "反引号模板带 DELETE 必须判红；①不重复计模板实参");
    });

    it("守卫有牙：SQL 常量（聚合数组与单值模板）判红（③），被认领的模板不再重复计②", () => {
        const rules = collectInlineSqlViolations(RED_SQL_CONSTS).map((v) => v.rule);
        assert.deepEqual(rules, ["③ 以 SQL 关键字开头的 SQL 常量", "③ 以 SQL 关键字开头的 SQL 常量", "③ 以 SQL 关键字开头的 SQL 常量"], "数组两个元素 + 单值模板各记一条③；模板常量不得再计一次②");
    });

    it("守卫有牙：对象属性值携带 SELECT 文本判红（④）", () => {
        assert.deepEqual(collectInlineSqlViolations(RED_OBJECT_PROPERTY_SQL).map((v) => v.rule), ["④ 对象属性的字符串值是 SQL 文本"], "属性值形态的 SQL 直写必须判红");
    });

    it("合规写法判绿：生成物取键执行、PRAGMA 字面量直读、VACUUM 直执行", () => {
        assert.deepEqual(collectInlineSqlViolations(GREEN_GENERATED_AND_PRAGMA), [], "生成物取键 + PRAGMA 例外 + 非查询形态直执行都是合规写法");
    });

    it("合规写法判绿：DDL 属性值走例外通道，DML 词开头的普通文案不是 SQL 文本", () => {
        assert.deepEqual(collectInlineSqlViolations(GREEN_DDL_PROPERTY_AND_PROSE), [], "addColumnSql 的 ALTER 走 DDL 例外通道；无子句词的 Delete/Select 文案与 HTTP 方法名不误伤");
    });

    it("全树零命中：packages/core/src（generated/ 除外）没有任何内联 SQL", () => {
        const offenders: string[] = [];
        for (const file of walkTsFiles(SRC_ROOT)) {
            const violations = collectInlineSqlViolations(readFileSync(file, "utf8"));
            if (violations.length > 0) offenders.push(`${relative(SRC_ROOT, file)}：${violations.map((v) => `${v.rule}「${v.detail}」`).join("；")}`);
        }
        assert.deepEqual(offenders, [], "src 全树不允许直写 SQL（DML 进 resources/sql/mapper 由生成器产出；PRAGMA/VACUUM/ATTACH/DETACH/DDL 是例外通道）");
    });
});
