#!/usr/bin/env node
/**
 * check-public-ownership · 层出口归属守卫（public-surface-ownership spec 步骤 5 的 layer-exports 重写）
 *
 * 为什么要有这个文件：出口面按层重排后（layer-exports-plan，2026-12-08），`@novel-master/core`
 * 的对外子路径变成 service/<域> / model/<域> / factory / driver/<名> / common。守卫的职责
 * 与旧版（扫 src/api/<name>.ts 平铺桶）完全同构：**每个出口转出的符号，实现必须语义地属于
 * 该出口**——读 `import { X } from "@novel-master/core/service/vfs"` 的人要能在 vfs 域里找到
 * X 的实现；桶子再次按便利塞符号时本脚本要红。
 *
 * 检查（判定 = §0.3 表的机器可判子集「层内只许本层物」）：
 *   扫描对象 = src/api 下四层目录的出口文件：
 *     service/<域>/index.ts、model/<域>/index.ts（含 agent/stored-config-validity 与
 *     chat/presentation 三桶）、factory/index.ts + factory/<名>.ts 域段转出件、
 *     driver/<名>.ts、common/index.ts（含 i18n/catalog 两薄桶）；根桶 index.ts 不扫
 *     （全域转出、无单一域，与旧版口径一致）。factory/<域>/ 子目录是实现本体，不是转出桶，不扫。
 *   对每个文件提取所有 `export { X } from "<相对路径>"`（含 `export type` 与内联 `type X`
 *   形态；`export * from` 整面转出不在具名扫描内，其面由 package-exports 快照锁），按路径判
 *   来源域（与旧版同一 sourceDomain 规则）：
 *     ./x.js / ../  → 出口文件自身的组织拆分（同层目录内），视为同域
 *     @/…           → 先归一成 ../…（@/ 即 src/）再按下行判
 *     internal/…    → 剥掉 internal/ 前缀再判
 *     errors / common / presentation / bootstrap / i18n → 首段本身
 *     domain/{model,component,repo,manager}/<域> → 第三段（域，domain 四层布局）
 *     domain/<d> / service/<d> / infra/<d>       → 第二段 d
 *   来源域 ≠ 出口域且不命中 EXCEPTIONS ⇒ 报 MISPLACED。
 *
 * 「组件实例类型随其工厂」判据（§0.3）：带私有状态的组件类型不进 model、随 factory 域段
 * 转出件走——factory/<名>.ts 对 internal 的引用按下方 FACTORY_FACES 白名单逐文件登记。
 *
 * 退出码：0 绿 / 1 红（有任何 MISPLACED）。`--print` 额外列出例外命中明细。
 *
 * 用法：
 *   node scripts/check-public-ownership.mjs
 *   node scripts/check-public-ownership.mjs --print
 *
 * ⚠️ 本脚本只判 re-export 的**归属**，不判消费（消费漏了由 typecheck 暴露）；
 *   也不判「导出了但没人用」（那是 find-fake-exports 的领地）。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_DIR = path.join(repoRoot, "packages/core/src/api");
const printExceptions = process.argv.includes("--print");

const DOMAIN_LAYERS = ["model", "component", "repo", "manager"];

/** 来源路径 → 域标识（与出口域可比）。返回 {kind, domain, full}。 */
function sourceDomain(rel) {
  if (rel.startsWith("./") || rel.startsWith("../")) return { kind: "sibling", domain: null, full: rel };
  const seg = rel.replace(/^@\//, "../").replace(/^\.\.\//, "").replace(/^internal\//, "").replace(/^api\//, "").split("/");
  if (["errors", "common", "presentation", "bootstrap", "i18n", "generated"].includes(seg[0])) {
    return { kind: seg[0], domain: seg[0], full: seg[0] };
  }
  if (seg[0] === "domain" && DOMAIN_LAYERS.includes(seg[1])) {
    return { kind: seg[0], domain: seg[2] ?? seg[1], full: seg[2] ? `${seg[0]}/${seg[1]}/${seg[2]}` : `${seg[0]}/${seg[1]}` };
  }
  return { kind: seg[0], domain: seg[1], full: `${seg[0]}/${seg[1]}` };
}

/** 名单里只有合法标识符算符号；多行 export 内的块注释经逗号切分后的残段（含反引号、括号等）不算 */
const isSymbolName = (name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);

/**
 * 例外表：允许跨域装进出口的条目，每条必须带理由（why）。
 *
 * ⚠️ 这张表是「归属策略」的唯一真源：新增例外时同步改这里并写清 why，改漏了本脚本会红。
 * `symbols` 缺省 = 该来源域的全部符号都放行；给了 `symbols` = 只放行列出的符号（更窄，优先用这种）。
 *
 * 旧版 27 条按 layer-exports 随层消解迁移：多数例外因「来源域 = 出口域同名」自动放行
 * （compaction-conditions、preferences、events→common、装配链 bootstrap→factory 组织内等），
 * 保留的是真正跨域的条目，why 原文随迁。
 */
const EXCEPTIONS = [
  {
    face: "model/vfs",
    domains: ["domain/model/character-card"],
    symbols: ["CHARACTER_CARD_MAX_INPUT_BYTES"],
    why: "角色卡经 VFS 导入，导入上限留在 VFS 出口；其余 character-card 符号不随行（p22 实测外部零消费已撤）",
  },
  {
    face: "model/skills",
    domains: ["domain/component/effective-skills"],
    symbols: ["EffectiveSkill"],
    why: "生效技能清单是 skills 域的对外读口；effective-skills 按共用纯件独立成主题（被 tool/chat 引），公开出口随 skills 域",
  },
  {
    face: "model/smart-sort-rule",
    domains: ["domain/component/workplace"],
    symbols: ["CompiledSmartSortRule"],
    why: "SmartSortRuleCompiler.compile 的返回类型，不能与函数拆开（layer-exports §3.2：编译产物类型随数据契约进 model/smart-sort-rule）",
  },
  {
    face: "model/backup",
    domains: ["domain/repo/provider"],
    symbols: ["ProviderTableSnapshot"],
    why: "provider 三表快照类型本体住 repo/provider（与快照 IO 同居），对外语义是备份域（layer-exports §3.1）",
  },
  {
    face: "model/chat",
    domains: ["domain/component/format", "domain/component/common"],
    symbols: ["StreamMetricsLine", "StreamMetricsLineInput", "StreamMetricsLineParts", "StreamFinalRate", "StreamTokenAnchor", "TokenRateSampler"],
    why: "无状态公式派生与出入参类型随流式渲染消费域 chat（§0.3 数据契约放宽、§3.2 format 行 mdl 段）；TokenRateSampler 是 SlidingTokenRate.createSampler 的实例接口类型（非公式派生），类型随 model/chat 公式段同居、值构造随 factory/format（§4-51）",
  },
  {
    face: "model/search",
    domains: ["domain/component/tool", "domain/manager/tool"],
    why: "search 契约类型（引擎模板/自定义引擎/store 形态）与出厂模板常量随语义域 search；实现住 component/tool/search 与 manager/tool/search 子目录（layer-exports §3.1 根出口表 mdl 段）",
  },
  {
    face: "service/chat",
    domains: ["domain/component/tool"],
    symbols: ["VfsToolFilePath"],
    why: "VFS 工具卡路径解析，desktop/mobile 的 transcript 消费方都在 chat 域取，component/tool 无独立出口（p22 实测有双端消费者，非零消费）",
  },
  {
    face: "service/prompt",
    domains: ["domain/component/chat"],
    symbols: ["MessageBodyText"],
    why: "消息体文本提取住 chat 内容纯件（原 prompt 转发桶已按变更点 1 删除、改指源头），是提示词组装的原材料，出口随 prompt 域",
  },
  {
    face: "service/vfs",
    domains: ["domain/component/zip"],
    symbols: ["VfsZipPath", "VfsZipArchive"],
    why: "zip 解析/构建是 VFS 导入导出能力的对外面；zip 九件按共用纯件独立成主题（变更点 5 落位），公开出口随 vfs 域（VfsZipBuild/VfsZipParse 生产零消费已撤面）",
  },
  {
    face: "service/tokenizer",
    domains: ["domain/manager/prompt", "infra/tokenizer"],
    symbols: ["serializePromptLlmInput", "TokenizerTextCount"],
    why: "token 计数 parity 取值点（PromptBuilder.cliText）按 R1-04 收口与 PromptBuilder 同居 manager/prompt；TokenizerTextCount 是 infra 留任读件——tokenizer 读口是驱动包与三端的统一出口（manager:tokenizer -> manager:prompt 走 R3 登记）",
  },
  {
    face: "service/maintenance",
    domains: ["domain/manager/provider", "domain/repo/provider"],
    symbols: ["DatabaseBackupExport", "ProviderTableSnapshotIo"],
    why: "备份导出编排与 provider 三表快照 IO 住 provider 域管理器/仓储，对外语义域是 maintenance（归位 §4-05 后经 service/maintenance 转调）",
  },
  {
    face: "service/search",
    domains: ["domain/component/tool"],
    symbols: ["SearchEngine", "CurlImport"],
    why: "search 工具族住 component/tool/search 子目录，对外语义域是 search（store 装配走 factory/search，数据契约走 model/search）",
  },
  {
    face: "common",
    domains: ["infra/abort", "infra/db-backup", "infra/sql-template", "infra/config", "infra/log"],
    symbols: ["AbortError", "SqliteBackupHeader", "SqlTemplateParser", "userVfsUnifiedToolTurnFlag", "LogFactory", "LogFilePolicy", "Logger", "LogFileEntry", "LogLevel", "LogRecord"],
    why: "横向件随层并入 common 单出口：AbortError 统一取消错误构造器（错误构造器归错误通道，B1①）、SqliteBackupHeader 纯字节头格式断言无业务规则、SqlTemplateParser 纯解析工具、userVfsUnifiedToolTurnFlag 是 env 开关读取（三层重构变更点 5 拍板 infra/config 落位）、log 段是日志机制件——common 只收业务无关件，域语义不因搬家改变",
  },
  {
    face: "common",
    domains: ["errors", "i18n"],
    why: "错误通道（Result/Outcome/AppError/码表）与文案翻译（createTranslator/目录/ErrorMessage）原是独立子路径，layer-exports 并入 common 单出口——机制件归横向层，域语义不变（@module 注释即旧面清单的迁移凭证）",
  },
];

/** factory 域段转出件（factory/<名>.ts）允许引的 internal 来源域：装配层收工厂/装配件，
 * 域不限但逐文件登记（防 factory 变杂物抽屉）。factory/index.ts 组织内互引（./ 与子目录）
 * 直接放行，不在此表。 */
const FACTORY_FACES = {
  "factory/abort.ts": { domains: ["domain/component/abort"], why: "scope/注册表值构造工厂住 component/abort（H3 §4-07 前的转出件落位）" },
  "factory/tool.ts": { domains: ["domain/component/tool", "domain/manager/tool"], why: "ToolRegistry 住 component/tool（带 Map 状态的组件实例类型随工厂，§0.3），执行结果与内置工具住 manager/tool" },
  "factory/search.ts": { domains: ["domain/manager/tool"], why: "SearchConfig.store 工厂本体住 manager/tool/search" },
  "factory/mcp.ts": { domains: ["domain/manager/mcp", "domain/repo/mcp"], why: "连接/OAuth 工厂住 manager/mcp 与 repo/mcp（oauth provider 与 config store 仓储同域）" },
  "factory/vfs.ts": { domains: ["domain/manager/vfs", "domain/repo/vfs", "service/vfs"], why: "单树装配五件套：树服务/文件历史/管理器住 manager/vfs、entry 仓储住 repo/vfs、统一 IO 实例住 service/vfs/impl（factory→service 装配边，service-layer-boundary ASSEMBLY_FACES_ALLOWED 同步登记）" },
  "factory/tokenizer.ts": { domains: ["infra/tokenizer"], why: "IncrementalTokenCounter 实现住 infra/tokenizer/logic（H3 §4-91 转出件落位）" },
  "factory/format.ts": { domains: ["domain/component/common"], why: "速率滑窗是通用纯件（变更点 5 拍板进 component/common），值构造随工厂" },
  "factory/sksp.ts": { domains: ["domain/manager/sksp"], why: "SkspFactory 组合工厂住 manager/sksp（工厂编排层）" },
};

/** 收集出口文件清单：face 相对路径（posix，相对 src/api）列表。 */
function collectFaces() {
  const faces = [];
  const layerDir = path.join(API_DIR, "service");
  for (const entry of readdirSync(layerDir, { withFileTypes: true })) {
    if (entry.isDirectory() && existsSync(path.join(layerDir, entry.name, "index.ts"))) {
      faces.push(`service/${entry.name}/index.ts`);
    }
  }
  const modelDir = path.join(API_DIR, "model");
  for (const entry of readdirSync(modelDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const idx = path.join(modelDir, entry.name, "index.ts");
    if (existsSync(idx)) faces.push(`model/${entry.name}/index.ts`);
    for (const sub of readdirSync(path.join(modelDir, entry.name), { withFileTypes: true })) {
      if (sub.isDirectory()) {
        const subIdx = path.join(modelDir, entry.name, sub.name, "index.ts");
        if (existsSync(subIdx)) faces.push(`model/${entry.name}/${sub.name}/index.ts`);
        // presentation 文件粒度桶（3 桶；rollback-confirm 撤键后不在此目录）
        if (entry.name === "chat" && sub.name === "presentation") {
          for (const f of readdirSync(path.join(modelDir, "chat", "presentation"), { withFileTypes: true })) {
            if (f.isFile() && f.name.endsWith(".ts")) faces.push(`model/chat/presentation/${f.name}`);
          }
        }
      }
    }
  }
  faces.push("factory/index.ts");
  for (const f of readdirSync(path.join(API_DIR, "factory"), { withFileTypes: true })) {
    if (f.isFile() && f.name.endsWith(".ts")) faces.push(`factory/${f.name}`);
  }
  for (const f of readdirSync(path.join(API_DIR, "driver"), { withFileTypes: true })) {
    if (f.isFile() && f.name.endsWith(".ts")) faces.push(`driver/${f.name}`);
  }
  faces.push("common/index.ts");
  faces.push("common/i18n/catalog/chat.ts");
  faces.push("common/i18n/catalog/settings.ts");
  return faces.sort();
}

/** 出口 face 的域标识（EXCEPTIONS.face / 域同名判定用）。 */
function faceDomain(face) {
  if (face === "common/index.ts" || face.startsWith("common/i18n/catalog/")) return "common";
  const m = face.match(/^(service|model)\/([^/]+)\//);
  if (m) return m[2];
  return face;
}

function exceptionHit(face, full, symbol) {
  return EXCEPTIONS.find(
    (e) => e.face === face && e.domains.includes(full) && (!e.symbols || e.symbols.includes(symbol)),
  );
}

const misplaced = [];
const exceptionHits = [];
let totalSymbols = 0;

for (const face of collectFaces()) {
  const file = path.join(API_DIR, face);
  const src = readFileSync(file, "utf8");
  const fdom = faceDomain(face);
  // 逻辑 face 名（查 EXCEPTIONS 用）：model/vfs/index.ts → model/vfs；factory/<名>.ts 原样；common/index.ts → common
  const logicalFace = face === "common/index.ts" || face.startsWith("common/i18n/catalog/")
    ? "common"
    : face.replace(/\/index\.ts$/, "");
  const isFactoryIndex = face === "factory/index.ts";
  const factoryFace = FACTORY_FACES[face];
  const re = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(src))) {
    const line = src.slice(0, m.index).split("\n").length;
    const names = m[1].split(",").map((raw) => raw.replace(/\/\/.*$/, "").trim().replace(/^type\s+/, "")).filter(isSymbolName);
    const { kind, domain, full } = sourceDomain(m[2]);
    totalSymbols += names.length;
    // 组织内互引（出口文件引同层目录内文件）放行
    if (kind === "sibling") continue;
    // factory/index.ts 只许组织内（上面 sibling 已放行），internal 来源按 FACTORY_FACES 不适用于 index——直接红
    if (isFactoryIndex) {
      misplaced.push(`${face}:${line} MISPLACED ${names.join(",")} ← ${m[2]}（factory/index 只许组织内转出，internal 来源应落 factory/<名>.ts 域段件并登记 FACTORY_FACES）`);
      continue;
    }
    // 域同名放行（service/<域>、model/<域>、driver/<名>、common）
    if (domain === fdom) continue;
    // factory 域段件：internal 来源按 FACTORY_FACES 白名单
    if (factoryFace && factoryFace.domains.includes(full)) {
      exceptionHits.push(`${face}:${line} ${names.join(",")} ← ${m[2]}（FACTORY_FACES：${factoryFace.why}）`);
      continue;
    }
    for (const name of names) {
      const hit = exceptionHit(logicalFace, full, name);
      if (hit) exceptionHits.push(`${face}:${line} ${name} ← ${m[2]}（例外：${hit.why}）`);
      else misplaced.push(`${face}:${line} MISPLACED ${name} ← ${m[2]}（出口 ${logicalFace} ≠ 来源域 ${full}）`);
    }
  }
}

if (printExceptions && exceptionHits.length > 0) {
  console.log(`例外/白名单命中 ${exceptionHits.length} 条：`);
  exceptionHits.forEach((x) => console.log(`  ${x}`));
}

if (misplaced.length > 0) {
  console.error(`FAIL 层出口归属检测：${misplaced.length} 个 MISPLACED（共 ${totalSymbols} 个 re-export 符号）`);
  misplaced.forEach((x) => console.error(`  ${x}`));
  console.error("处置：符号移到语义域出口（或给来源域加直映 exports），确属跨域语义的在 EXCEPTIONS 表登记并写理由。");
  process.exit(1);
}
console.log(`PASS 层出口归属检测：${totalSymbols} 个 re-export 符号，跨域 ${exceptionHits.length} 条全部命中例外表/FACTORY_FACES。`);
