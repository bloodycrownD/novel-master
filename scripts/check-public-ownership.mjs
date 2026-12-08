#!/usr/bin/env node
/**
 * check-public-ownership · public/ 门面归属守卫（public-surface-ownership spec 步骤 5）
 *
 * 为什么要有这个文件：p21 之前 `public/*.ts` 按便利装符号——tokenizer 的 48 个
 * 符号挂在 provider 门面、`Interrupt`/`Outcome` 经 tokenizer 二级转手、presentation
 * 的 UI 函数塞进 chat——读 `import { X } from "@novel-master/core/format"` 的人
 * 会以为 X 是 format 域的东西，实现却找不到。p22 已按归属收口（116 个跨域
 * re-export 清零），本脚本防止桶子再次按便利塞：public/<域>.ts 的每个 re-export
 * 的来源域必须与门面同名，除非命中下面 EXCEPTIONS 表（带理由）。
 *
 * 检查：
 *   对每个 packages/core/src/api/<name>.ts（根桶 index.ts 不扫：它全域转出、无单一域，
 *   旧布局的对应物 src/index.ts 同样不在 public/ 下），提取所有 `export { X } from "<相对路径>"`
 *   （含 `export type` 与内联 `type X` 形态），按路径判来源域：
 *     ./x.js                                      → 门面自身的同目录拆分文件，视为同域
 *     @/…                                         → 先归一成 ../…（@/ 即 src/）再按下行判
 *     ../internal/… / @/internal/…                → 剥掉 internal/ 前缀（api/internal 重组后实现住 internal）再按下行判
 *     errors / common / presentation / bootstrap  → 首段本身
 *     domain/{model,component,repo,manager}/<域>  → 第三段（域，domain 四层布局）
 *     domain/<d> / service/<d> / infra/<d>        → 第二段 d
 *   来源域 ≠ 门面名且不命中 EXCEPTIONS ⇒ 报 MISPLACED。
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
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(repoRoot, "packages/core/src/api");
const printExceptions = process.argv.includes("--print");

/**
 * 例外表：允许跨域装进门面的条目，每条必须带理由（why）。
 *
 * ⚠️ 这张表是「归属策略」的唯一真源：新增例外时同步改这里并写清 why，
 *   改漏了本脚本会红。`symbols` 缺省 = 该来源域的全部符号都放行；
 *   给了 `symbols` = 只放行列出的符号（更窄，优先用这种）。
 */
const EXCEPTIONS = [
  {
    barrel: "compaction",
    domains: ["domain/component/depth", "domain/manager/depth", "domain/model/compaction-conditions", "domain/repo/compaction-conditions", "domain/manager/compaction-conditions"],
    why: "depth / compaction-conditions 是 compaction 的实现细节，对外语义统一是 compaction（store 端口原在 service/compaction-conditions，api/internal 重组后落 domain/repo；求值器 bootstrap 整改后实现自 bootstrap 落 domain/manager/compaction-conditions，域语义不变，与同域 model/repo 层同口径）",
  },
  {
    barrel: "vfs",
    domains: ["domain/model/character-card"],
    symbols: ["CHARACTER_CARD_MAX_INPUT_BYTES"],
    why: "角色卡经 VFS 导入，导入上限留在 VFS 门面；其余 character-card 符号不随行（p22 实测外部零消费已撤）",
  },
  {
    barrel: "skills",
    domains: ["bootstrap"],
    symbols: ["BUILTIN_SKILL_NAMES"],
    why: "skills 域概念，bootstrap 只是定义处（定义处 vs 语义域）",
  },
  {
    barrel: "provider",
    domains: ["common"],
    symbols: ["SerializationZodToJsonSchema"],
    why: "zodToJsonSchema 工具住 common/serialization，服务于 provider 的 schema 转换，不是独立域",
  },
  {
    barrel: "smart-sort-rule",
    domains: ["domain/component/workplace"],
    symbols: ["CompiledSmartSortRule"],
    why: "SmartSortRuleCompiler.compile 的返回类型，不能与函数拆开",
  },
  {
    barrel: "chat",
    domains: ["domain/component/tool"],
    symbols: ["VfsToolFilePath"], // p25 裸函数收编后 resolveVfsToolFilePath → VfsToolFilePath.resolve，旧名已不存在
    why: "VFS 工具卡路径解析，desktop/mobile 的 transcript 消费方都在 chat 门面取，component/tool 无独立出口（p22 实测有双端消费者，非零消费）",
  },
  {
    barrel: "events",
    domains: ["common"],
    symbols: ["SimpleEventBus", "EventBus", "EventSubscription"],
    why: "事件总线机制住 common 通用件、业务事件类型住 domain/events，events 门面对外统一出口（基线期即如此，存量登记）",
  },
  {
    barrel: "preferences",
    domains: ["domain/model/persistent-preferences"],
    symbols: ["PREF_KEY_VFS_VERSION_RETENTION_LIMIT", "VFS_VERSION_RETENTION_DEFAULT", "VfsVersionRetention"],
    why: "偏好键常量与保留上限住 persistent-preferences（原 service 实现，api/internal 重组后落 domain/model），对外语义统一是 preferences 门面（基线期即如此，存量登记）",
  },
  {
    barrel: "feature-flags",
    domains: ["infra/config"],
    symbols: ["DEFAULT_USER_VFS_UNIFIED_TOOL_TURN", "userVfsUnifiedToolTurnFlag"],
    why: "功能开关实现读 process.env，三层重构变更点 5 拍板下沉 infra/config，对外语义仍是 feature-flags 门面",
  },
  {
    barrel: "vfs",
    domains: ["domain/component/zip"],
    symbols: ["VfsZipBuild", "VfsZipParse", "VfsZipPath", "VfsZipArchive"],
    why: "zip 解析/构建是 VFS 导入导出能力的对外面；zip 九件按共用纯件独立成主题（变更点 5 落位），公开出口随 vfs 门面",
  },
  {
    barrel: "skills",
    domains: ["domain/component/effective-skills"],
    symbols: ["EffectiveSkills", "EffectiveSkill", "EffectiveSkillsInput"],
    why: "生效技能清单是 skills 域的对外读口；effective-skills 按共用纯件独立成主题（被 tool/chat 引），公开出口随 skills 门面",
  },
  {
    barrel: "workplace",
    domains: ["domain/component/rule-snapshot-codec"],
    symbols: ["RuleSnapshotCodec", "RuleSnapshotEntry"],
    why: "规则快照编解码按共用纯件独立成主题（chat/tool/session-kkv 引），workplace 快照读写是它的公开消费方，出口随 workplace 门面",
  },
  {
    barrel: "prompt",
    domains: ["domain/component/chat"],
    symbols: ["MessageBodyText"],
    why: "消息体文本提取住 chat 内容纯件（原 prompt 转发桶已按变更点 1 删除、改指源头），是提示词组装的原材料，出口随 prompt 门面",
  },
  {
    barrel: "nmtp",
    domains: ["domain/manager/tokenizer", "domain/repo/tokenizer", "domain/component/tokenizer"],
    why: "nmtp 是 tokenizer 驱动包的协议入口（变更点 6 拍板迁 public）：TokenizerFamilyRegistry 单例按 R4 住 manager/tokenizer、计数器契约端口住 repo/tokenizer（工厂与 L2 注入端口，分词器收敛 2026-12-06）、tiktoken 编码表查表（驱动专用内部细节）住 component/tokenizer",
  },
  {
    barrel: "tokenizer",
    domains: ["domain/manager/prompt"],
    symbols: ["serializePromptLlmInput"],
    why: "token 计数 parity 取值点（PromptBuilder.cliText）按 R1-04 收口与 PromptBuilder 同居 manager/prompt，tokenizer 门面是驱动包与三端的统一出口（manager:tokenizer -> manager:prompt 走 R3 登记）",
  },
  {
    barrel: "llm-protocol",
    domains: ["domain/model/llm", "domain/repo/llm"],
    why: "llm-protocol 是 LLM 协议驱动包的统一入口（变更点 6 拍板迁 public），adapter 纯类型住 model/llm、ToolDefinitions 与 registry 住 repo/llm（R4），入口对两者都可引",
  },
  {
    barrel: "format",
    domains: ["domain/component/common"],
    symbols: ["SlidingTokenRate", "TokenRateSampler", "SLIDING_TOKEN_RATE_WINDOW_MS"],
    why: "速率滑窗是通用纯件（变更点 5 拍板进 component/common），消费方在 format 组装链，公开出口随 format 门面",
  },
  // —— 装配链存量登记（api/internal 重组 7d3aa79bb 既定布局，2026-12-08 服务降级阶段一收口补登）：
  // 工厂与装配类型住 internal/bootstrap（demotion-decisions 裁定六：bootstrap 是组装起点，
  // 调用服务与工厂装配），对外语义域随各门面——定义处与语义域分离，同 BUILTIN_SKILL_NAMES 先例。
  // 以下 15 个符号是重组后桶转出工厂的全部存量；新增 bootstrap 转出仍会红，须另行登记或回门面。
  {
    barrel: "agent",
    domains: ["bootstrap"],
    symbols: ["AgentServiceFactory"],
    why: "工厂住 bootstrap 装配链（裁定六：bootstrap 是组装起点），语义域随 agent 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "chat",
    domains: ["bootstrap"],
    symbols: ["ChatServiceFactory", "ChatServicesSessionDeps"],
    why: "工厂与装配依赖类型住 bootstrap 装配链（裁定六），语义域随 chat 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "compaction",
    domains: ["bootstrap"],
    symbols: ["CompactionFactory", "CompactionConditionEvaluator"],
    why: "工厂与求值器住 bootstrap 装配链（裁定六），语义域随 compaction 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "kkv",
    domains: ["bootstrap"],
    symbols: ["createKkvService"],
    why: "工厂住 bootstrap 装配链（裁定六），语义域随 kkv 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "message-checkpoint",
    domains: ["bootstrap"],
    symbols: ["MessageCheckpointFactory"],
    why: "工厂住 bootstrap 装配链（裁定六；降级后 create/createRollback 返回 manager 类），语义域随 message-checkpoint 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "provider",
    domains: ["bootstrap"],
    symbols: ["ProviderServiceFactory", "ProviderServiceBundle"],
    why: "工厂与 bundle 类型住 bootstrap 装配链（裁定六），语义域随 provider 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "session-fs",
    domains: ["bootstrap"],
    symbols: ["SessionFsServiceFactory"],
    why: "工厂住 bootstrap 装配链（裁定六），语义域随 session-fs 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "session-kkv",
    domains: ["bootstrap"],
    symbols: ["SessionKkvServiceFactory"],
    why: "工厂住 bootstrap 装配链（裁定六），语义域随 session-kkv 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "session-run-state",
    domains: ["bootstrap"],
    symbols: ["createSessionRunStateService"],
    why: "工厂函数住 bootstrap 装配链（裁定六），语义域随 session-run-state 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "skills",
    domains: ["bootstrap"],
    symbols: ["SkillsServiceFactory"],
    why: "工厂住 bootstrap 装配链（裁定六），语义域随 skills 门面；与上方 BUILTIN_SKILL_NAMES 同属 bootstrap 定义处登记",
  },
  {
    barrel: "smart-sort-rule",
    domains: ["bootstrap"],
    symbols: ["SmartSortRuleServiceFactory"],
    why: "工厂住 bootstrap 装配链（裁定六），语义域随 smart-sort-rule 门面；api/internal 重组既定布局，存量登记",
  },
  {
    barrel: "workplace",
    domains: ["bootstrap"],
    symbols: ["WorkplaceServiceFactory"],
    why: "工厂住 bootstrap 装配链（裁定六），语义域随 workplace 门面；api/internal 重组既定布局，存量登记",
  },
];

const DOMAIN_LAYERS = ["model", "component", "repo", "manager"];

/** 来源路径 → 域标识（与门面名可比）。返回 {kind, domain, full}：kind 为顶层域 / domain|service|infra / public-sibling。 */
function sourceDomain(rel) {
  if (rel.startsWith("./")) return { kind: "public-sibling", domain: null, full: rel };
  const seg = rel.replace(/^@\//, "../").replace(/^\.\.\//, "").replace(/^internal\//, "").split("/");
  if (["errors", "common", "presentation", "bootstrap"].includes(seg[0])) {
    return { kind: seg[0], domain: seg[0], full: seg[0] };
  }
  // domain 四层布局（三层重构后）：域从第二段移到第三段，full 带层名以区分同域多层落点
  if (seg[0] === "domain" && DOMAIN_LAYERS.includes(seg[1])) {
    return { kind: seg[0], domain: seg[2] ?? seg[1], full: seg[2] ? `${seg[0]}/${seg[1]}/${seg[2]}` : `${seg[0]}/${seg[1]}` };
  }
  return { kind: seg[0], domain: seg[1], full: `${seg[0]}/${seg[1]}` };
}

/** 名单里只有合法标识符算符号；多行 export 内的块注释经逗号切分后的残段（含反引号、括号等）不算 */
const isSymbolName = (name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);

function exceptionHit(barrel, full, symbol) {
  return EXCEPTIONS.find(
    (e) => e.barrel === barrel && e.domains.includes(full) && (!e.symbols || e.symbols.includes(symbol)),
  );
}

const misplaced = [];
const exceptionHits = [];
let totalSymbols = 0;

for (const file of readdirSync(PUBLIC_DIR).filter((f) => f.endsWith(".ts")).sort()) {
  // 根桶 index.ts 跳过：全域转出无单一域（旧布局的 src/index.ts 也不在 public/ 下，从不参与扫描）。
  if (file === "index.ts") continue;
  const barrel = file.replace(/\.ts$/, "");
  const src = readFileSync(path.join(PUBLIC_DIR, file), "utf8");
  const re = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(src))) {
    const line = src.slice(0, m.index).split("\n").length;
    const names = m[1].split(",").map((raw) => raw.replace(/\/\/.*$/, "").trim().replace(/^type\s+/, "")).filter(isSymbolName);
    const { kind, domain, full } = sourceDomain(m[2]);
    totalSymbols += names.length;
    if (kind === "public-sibling" || domain === barrel) continue;
    for (const name of names) {
      const hit = exceptionHit(barrel, full, name);
      if (hit) exceptionHits.push(`${file}:${line} ${name} ← ${m[2]}（例外：${hit.why}）`);
      else misplaced.push(`${file}:${line} MISPLACED ${name} ← ${m[2]}（门面 ${barrel} ≠ 来源域 ${full}）`);
    }
  }
}

if (printExceptions && exceptionHits.length > 0) {
  console.log(`例外命中 ${exceptionHits.length} 条：`);
  exceptionHits.forEach((x) => console.log(`  ${x}`));
}

if (misplaced.length > 0) {
  console.error(`FAIL public 归属检测：${misplaced.length} 个 MISPLACED（共 ${totalSymbols} 个 re-export 符号）`);
  misplaced.forEach((x) => console.error(`  ${x}`));
  console.error("处置：符号移回所属门面（或给来源域加直映 exports），确属跨域语义的在 EXCEPTIONS 表登记并写理由。");
  process.exit(1);
}
console.log(`PASS public 归属检测：${totalSymbols} 个 re-export 符号，跨域 ${exceptionHits.length} 条全部命中例外表。`);
