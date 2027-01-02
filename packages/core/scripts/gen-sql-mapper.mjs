#!/usr/bin/env node
/**
 * SQL mapper XML → generated TS 映射。
 *
 * 从 `resources/sql/mapper/*.mapper.xml` 读取 MyBatis 形态的语句定义，展开
 * `<include ref>` 片段引用，产出各落点的 `*.generated.ts`（namespace → 目录见
 * `NAMESPACE_TARGETS`：生成物不属于任何层，统一落核心层 `src/internal/generated/`，
 * 按「生成方式 / 功能」分两级——业务表 mapper 进 `internal/generated/sql/<功能>/`，
 * 迁移机制相关 mapper 收敛 `internal/generated/migration/`，建表语句落
 * `internal/generated/schema/`）的 `as const` 模板映射 + 参数名清单。
 * 运行时零文件读取（generated 提交进仓，与 i18n catalog 同一模式）；XML 解析仅构建期使用。
 *
 * 规则：
 * - 语句标签：select / insert / update / delete；片段标签：sql（经 include 展开）。
 * - `<include>` 只支持一层引用，嵌套 include 直接报错（保持生成器轻量）。
 * - 语句 id = repo 方法名（camelCase），生成物键与之一致。
 * - 语句文本允许 `${name}` 原样替换（SqlTemplateParser 运行时能力，仅限标识符：
 *   表名/别名等必须来自代码固定清单或白名单校验）。语句文本含模板字面量保留字符时
 *   由发射处转义（` → \`、${ → \${），不做拒绝——运行时字符串与 mapper 原文逐字一致。
 * - XML 实体（&lt; 等）由解析器反转义，生成物是普通 SQL 文本。
 *
 * 用法：node scripts/gen-sql-mapper.mjs [--check]（--check 只比对不写回，CI 用）。
 *
 * @module scripts/gen-sql-mapper
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";

const NL = String.fromCharCode(10);

const here = dirname(fileURLToPath(import.meta.url));
const coreRoot = join(here, "..");
const mapperDir = join(coreRoot, "resources/sql/mapper");

/**
 * namespace → 生成物落点（包内 src 相对路径）。生成物不属于任何一层：统一落
 * 核心层 `src/internal/generated/` 专区，按「生成方式 / 功能」分两级（业务表按功能分目录，
 * 迁移机制相关收敛 `internal/generated/migration/`，建表语句落 `internal/generated/schema/`）；
 * 任何层的目录里不允许出现 `*.generated.ts`。表外 namespace 直接报错——新增
 * mapper 必须先在本表登记落点，不允许静默落进默认目录。
 */
const NAMESPACE_TARGETS = {
    chat_message: "internal/generated/sql/message",
    chat_project: "internal/generated/sql/chat",
    chat_session: "internal/generated/sql/chat",
    db_maintenance: "internal/generated/sql/db-maintenance",
    usage_stats: "internal/generated/sql/chat/usage-stats",
    usage_record: "internal/generated/sql/usage",
    file_cache: "internal/generated/sql/session-kkv",
    session_kkv: "internal/generated/sql/session-kkv",
    kkv: "internal/generated/sql/kkv",
    llm_provider: "internal/generated/sql/provider",
    llm_saved_model: "internal/generated/sql/provider",
    backup: "internal/generated/sql/backup",
    mcp_server: "internal/generated/sql/mcp-server",
    website_site: "internal/generated/sql/website",
    agent: "internal/generated/sql/agents",
    skill: "internal/generated/sql/skills",
    smart_sort_rule: "internal/generated/sql/smart-sort-rule",
    vfs_content_store: "internal/generated/sql/vfs",
    vfs_entry: "internal/generated/sql/vfs",
    vfs_revision: "internal/generated/sql/vfs",
    workplace_dir_rule: "internal/generated/sql/workplace",
    workplace_file_rule: "internal/generated/sql/workplace",
    sksp: "internal/generated/sql/sksp",
    secret: "internal/generated/sql/secret",
    secret_migration: "internal/generated/migration",
    smart_sort_rule_migration: "internal/generated/migration",
    provider_migration: "internal/generated/migration",
    schema_migrations: "internal/generated/migration",
    bootstrap_probe: "internal/generated/migration",
    session_final_rate_fold_v1: "internal/generated/migration",
    session_run_state_legacy: "internal/generated/migration",
    skill_register_migration: "internal/generated/migration",
    vfs_unified_path_migration: "internal/generated/migration",
    vfs_revision_path_version_v1: "internal/generated/migration",
    chat_message_inherit_checkpoint_hash_v1: "internal/generated/migration",
    checkpoint_record_snapshot_version_v1: "internal/generated/migration",
    checkpoint_record_retire_v1: "internal/generated/migration",
    composer_draft_unify_v1: "internal/generated/migration",
    chat_session_drop_copy_columns_v1: "internal/generated/migration",
};

/** snake_case namespace → PascalCase + Sql 导出名（chat_message → ChatMessageSql）。 */
function pascalOf(namespace) {
  return namespace.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("") + "Sql";
}

/** SqlTemplateParser 认的动态标签（语句文本内的伪标签，XML 层是结构化元素，需还原为文本形态）。 */
const DYNAMIC_TAGS = new Set(["if", "where", "foreach", "trim", "choose", "when", "otherwise"]);

/** 动态标签节点 → 文本形态（<if test="...">children</if>），属性值按 XML 规则转义。 */
function serializeDynamic(tag, node, fragments, path) {
  const attrs = node[":@"] ?? {};
  const rendered = Object.entries(attrs)
    .map(([key, value]) => ` ${key.replace(/^@_/, "")}="${String(value).replaceAll('"', "&quot;")}"`)
    .join("");
  const inner = textOfNodes(node[tag], fragments, path);
  return `<${tag}${rendered}>${inner}</${tag}>`;
}

/** preserveOrder 子节点序列 → 模板文本（文本节点拼接，include 展开，动态标签还原为文本形态）。 */
function textOfNodes(nodes, fragments, path) {
  let out = "";
  for (const node of nodes) {
    if ("#text" in node) {
      out += node["#text"];
      continue;
    }
    const tag = Object.keys(node).find((key) => key !== ":@");
    if (DYNAMIC_TAGS.has(tag)) {
      out += serializeDynamic(tag, node, fragments, path);
      continue;
    }
    if (tag === "include") {
      const ref = node[":@"]?.["@_ref"];
      if (ref == null) throw new Error(`include 缺少 ref 属性（${path}）`);
      if (out.includes("<include")) throw new Error(`include 嵌套不支持（${path}）`);
      const fragment = fragments.get(ref);
      if (fragment == null) throw new Error(`include ref="${ref}" 不存在（${path}）`);
      out += fragment;
      continue;
    }
    throw new Error(`语句内不允许出现标签 <${tag}>（${path}）——动态标签属于 SqlTemplateParser 层，写在语句文本内即可`);
  }
  return out;
}

/** 模板文本进 TS 模板字面量前的转义：` → \`、${ → \${（运行时字符串保留 mapper 原文，${name} 交 SqlTemplateParser 做标识符原样替换）。 */
function escapeTemplateLiteral(text) {
  return text.replaceAll("`", "\\`").replaceAll("${", "\\${");
}

/** 语句模板 → TS 模板字面量：语句值 = 原文本逐字符（生成器不添加缩进——缩进会进字符串值，破坏依赖语句文本形态的断言/豁免正则）。 */
function templateLines(text) {
  const BT = String.fromCharCode(96);
  const rest = escapeTemplateLiteral(text).split(NL);
  const first = rest.shift();
  return ["    " + BT + first, ...rest, BT + ","].join(NL);
}
/** 模板文本规范化：首尾 trim + 连续 3+ 空行收敛为 1 空行。 */
function normalize(template) {
  const cleaned = template.replace(/\n{3,}/g, "\n\n");
  return cleaned.trim();
}

/** 提取 #{param} 参数名（去重，按出现序）。 */
function paramNamesOf(template) {
  const seen = [];
  for (const match of template.matchAll(/#\{(\w+)\}/g)) {
    if (!seen.includes(match[1])) seen.push(match[1]);
  }
  return seen;
}

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, trimValues: false, commentPropName: "#comment" });

if (!existsSync(mapperDir)) {
  console.error(`mapper 目录不存在：${mapperDir}`);
  process.exit(1);
}

// --only <base>（可多次）：只处理指定 mapper（并行分片各自重生成互不干扰）；缺省全量。
const onlyArgs = [];
process.argv.slice(2).forEach((arg, i, arr) => {
  if (arg === "--only") onlyArgs.push(arr[i + 1]);
});
const mapperFiles = [];
for (const name of readdirSync(mapperDir).filter((f) => f.endsWith(".mapper.xml")).sort()) {
  if (onlyArgs.length > 0 && !onlyArgs.includes(name.replace(".mapper.xml", ""))) continue;
  const full = join(mapperDir, name);
  if (existsSync(full)) mapperFiles.push(full);
}
if (mapperFiles.length === 0) {
  console.error('resources/sql/mapper/ 下没有 mapper 文件');
  process.exit(1);
}

const checkMode = process.argv.includes("--check");
let dirty = 0;

for (const file of mapperFiles) {
  const doc = parser.parse(readFileSync(file, "utf8"));
  const mapperNode = doc.find((node) => "mapper" in node);
  if (mapperNode == null) throw new Error(`${basename(file)} 缺少 <mapper> 根元素`);
  const namespace = mapperNode[":@"]?.["@_namespace"];
  if (namespace == null) throw new Error(`${basename(file)} 的 <mapper> 缺少 namespace`);
  const exportName = pascalOf(namespace);

  const children = mapperNode["mapper"] ?? [];
  const fragments = new Map();
  const statements = [];
  for (const child of children) {
    const tag = Object.keys(child).find((key) => key !== ":@");
    if (tag == null || tag === "#comment" || tag === "#text") continue;
    const id = child[":@"]?.["@_id"];
    if (id == null) throw new Error(`<${tag}> 缺少 id（${namespace}）`);
    if (tag === "sql") {
      fragments.set(id, normalize(textOfNodes(child[tag], fragments, `${namespace}.${id}`)));
      continue;
    }
    if (!["select", "insert", "update", "delete"].includes(tag)) throw new Error(`未知标签 <${tag}>（${namespace}.${id}）`);
    statements.push({ id, text: normalize(textOfNodes(child[tag], fragments, `${namespace}.${id}`)) });
  }
  if (statements.length === 0) throw new Error(`${namespace} 没有任何语句`);

  const seenIds = new Set();
  for (const s of statements) {
    if (seenIds.has(s.id)) throw new Error(`语句 id 重复：${s.id}（${namespace}）`);
    seenIds.add(s.id);
  }

  const lines = [];
  const targetDir = NAMESPACE_TARGETS[namespace];
  if (targetDir == null) throw new Error(`未知 namespace：${namespace}（NAMESPACE_TARGETS 无落点——新 mapper 必须先登记目标目录）`);
  lines.push("/**");
  lines.push(` * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/${basename(file)} 生成，勿手改。`);
  lines.push(` * namespace=${namespace}；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。`);
  lines.push(" *");
  lines.push(` * @module ${targetDir}`);
  lines.push(" */");
  lines.push("");
  lines.push(`export const ${exportName} = {`);
  for (const s of statements) {
    lines.push(`    ${s.id}: ${templateLines(s.text).trimStart()}`);
  }
  lines.push("} as const;");
  lines.push("");
  if (fragments.size > 0) {
    lines.push(`/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */`);
    lines.push(`export const ${exportName}Fragments = {`);
    for (const [id, text] of fragments) {
      lines.push(`    ${id}: ${templateLines(text).trimStart()}`);
    }
    lines.push("} as const;");
    lines.push("");
  }
  lines.push(`/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */`);
  lines.push(`export const ${exportName}Params = {`);
  for (const s of statements) {
    const names = paramNamesOf(s.text);
    lines.push(`    ${s.id}: [${names.map((n) => `"${n}"`).join(", ")}]${names.length === 1 ? "," : ","}`);
  }
  lines.push("} as const;");
  lines.push("");

  const targetDirAbs = join(coreRoot, "src", targetDir);
  mkdirSync(targetDirAbs, { recursive: true });
  const outFile = join(targetDirAbs, `${namespace}.mapper.generated.ts`);
  const body = lines.join("\n").replace(/\n    `,\n    /g, "\n    `,\n    ");
  if (checkMode) {
    const current = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
    if (current !== body) {
      console.error(`生成物过期：${outFile}`);
      dirty += 1;
    }
    continue;
  }
  writeFileSync(outFile, body, "utf8");
  console.log(`generated: ${outFile}（${statements.length} 条语句）`);
}

// ===== schema DDL：resources/sql/schema/*.sql → generated 数组（导出名 <DOMAIN>_SCHEMA_STATEMENTS） =====

const schemaDir = join(coreRoot, "resources/sql/schema");
const schemaOutFile = join(coreRoot, "src/internal/generated/schema/schema.generated.ts");

/** SQL 文本按分号切语句（-- 行注释内的分号不切分），空语句丢弃，注释随语句保留。 */
function splitSqlStatements(text) {
  const stmts = [];
  let buf = "";
  let inTriggerBody = false; // CREATE TRIGGER ... BEGIN ... END;：体内分号属语句本体，不切分
  for (const line of text.split(/\r?\n/)) { // 兼容 CRLF 源：行尾 \r 不进生成物，输出恒 LF
    const trimmed = line.trim();
    if (trimmed.startsWith("--")) {
      buf += line + NL;
      continue;
    }
    if (inTriggerBody) {
      buf += line + NL;
      if (/\bEND\b/i.test(trimmed) && trimmed.endsWith(";")) {
        const stmt = buf.trim();
        if (stmt) stmts.push(stmt);
        buf = "";
        inTriggerBody = false;
      }
      continue;
    }
    if (/\bBEGIN\b\s*;?\s*$/i.test(trimmed)) {
      buf += line + NL;
      inTriggerBody = true;
      continue;
    }
    let rest = line;
    while (rest.includes(";")) {
      const idx = rest.indexOf(";");
      buf += rest.slice(0, idx);
      const stmt = buf.trim();
      if (stmt) stmts.push(stmt);
      buf = "";
      rest = rest.slice(idx + 1);
    }
    if (rest.trim()) buf += rest + NL;
  }
  const tail = buf.trim();
  if (tail) stmts.push(tail);
  // 剥离语句头部注释行：执行文本与原 TS 数组形态一致（依赖 ^CREATE 锚定的豁免/断言
  // 正则不再被注释行干扰）；体内注释保留。.sql 源文件里的注释原样保留（文档价值）。
  return stmts.map((st) => st.replace(/^(?:\s*--[^\n]*\n)+/, "").trim());
}

function kebabToUpperSnake(name) {
  return name.split("-").map((part) => part.toUpperCase()).join("_");
}

if (existsSync(schemaDir)) {
  mkdirSync(dirname(schemaOutFile), { recursive: true });
  const exports = [];
  for (const file of readdirSync(schemaDir).filter((f) => f.endsWith(".sql")).sort()) {
    const base = basename(file, ".sql");
    const exportName = kebabToUpperSnake(base) + "_SCHEMA_STATEMENTS";
    const stmts = splitSqlStatements(readFileSync(join(schemaDir, file), "utf8"));
    if (stmts.length === 0) throw new Error(`${file} 没有任何语句`);
    for (const st of stmts) {
      if (st.includes("${")) throw new Error(`${file} 语句含未展开插值: ${st.slice(0, 60)}`);
    }
    const lines = stmts.map((st) => templateLines(st));
    exports.push(`/** ${base}.sql 的幂等 DDL 语句序列（执行顺序 = 文件内顺序）。 */
export const ${exportName}: readonly string[] = [
${lines.join(NL)}
] as const;`);
  }
  const body = [
    "/**",
    " * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/schema/*.sql 生成，勿手改。",
    " * 每个域一个 .sql 文件（幂等 DDL，分号分隔），装配方逐条 tx.execute；",
    " * 空数组域（session-fs）不产文件、导出随消费点退役。",
    " *",
    " * @module internal/generated/schema",
    " */",
    "",
    exports.join(NL + NL),
    "",
  ].join(NL);
  if (checkMode) {
    const current = existsSync(schemaOutFile) ? readFileSync(schemaOutFile, "utf8") : "";
    if (current !== body) {
      console.error(`生成物过期：${schemaOutFile}`);
      dirty += 1;
    }
  } else {
    writeFileSync(schemaOutFile, body, "utf8");
    console.log(`generated: ${schemaOutFile}（${exports.length} 个域）`);
  }
}

if (checkMode && dirty > 0) {
  console.error(`共 ${dirty} 个生成物过期——跑 node scripts/gen-sql-mapper.mjs 更新`);
  process.exit(1);
}
console.log("done");
