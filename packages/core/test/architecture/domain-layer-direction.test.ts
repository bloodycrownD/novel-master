/**
 * domain 层方向守卫（spec docs/Iterations/core-domain-three-layer-rework §总体方案·引用规则 R1–R5）。
 *
 * 层序自下而上：infra → domain/model → domain/component → domain/repo → domain/manager → service。
 * 守卫范围是 src 的 internal/domain/、internal/infra/、api/service/ 三棵子树（api/internal 重组
 * 起 domain/infra/service 平移进 src/internal/ 与 src/api/service/，前缀解包后规则不变）；
 * api/ 其余文件（桶/factory/model 出口）是声明面、internal 其余子树是横向支撑，不参与分层。
 * type-only 引用不豁免（变更点 3 明确把 type-only 列为整改项）。
 *
 * 两个账本：
 * - R3_CROSS_MANAGER_ALLOWED —— manager 跨功能引用的放行登记表（R3 的逐处登记）；
 * - MIGRATION_DEBT —— 现状违规全集（清一项删一项）。真实树上账外出现任何违规本测试红，
 *   账内条目修好不删键也红（逼着清账）。
 *
 * 迁移中（git mv 已落、import 未随步修）解析不到目标的悬空 import 不判层、不记账——
 * Step 3 修完 import 后自动纳入判定；账目断言的失败消息里带悬空计数作进度参考。
 *
 * 夹具用例往临时目录写源码跑同一套 collectViolations，证明守卫有牙（T-L3 / T-L4 / T-L5）。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

const SRC_ROOT = join(import.meta.dirname, "../../src");

type LayerKind = "infra" | "model" | "component" | "repo" | "manager" | "service" | "domain-legacy";

interface Layer {
    kind: LayerKind;
    /** 同层内区分功能/主题的键：infra、model、service、domain-legacy 恒为单键 */
    key: string;
}

const LAYER_ORDER: Record<LayerKind, number> = { infra: 0, model: 1, component: 2, repo: 3, manager: 4, service: 5, "domain-legacy": 2.5 };

/** R3 例外：manager 跨功能引用的放行登记表（spec「功能环」表 + 变更点 3 拍板条目 + Step 6 逐处登记的现有编排引用），未登记即违规。 */
const R3_CROSS_MANAGER_ALLOWED = new Set([
    "manager:vfs -> manager:maintenance",
    "manager:tool -> manager:mcp",
    "manager:tool -> manager:vfs",
    // —— Step 6 登记：现有 manager 跨功能编排（组装/播种/宏展开/契约类型），R3「按需引用，逐处登记」——
    "manager:chat -> manager:workplace",
    "manager:chat -> manager:skills",
    "manager:chat -> manager:message-checkpoint",
    "manager:chat -> manager:vfs",
    "manager:chat -> manager:prompt",
    // service-rules R6：预览思考上下文编排（原 component/prompt/resolve-preview-
    // thinking-context）迁 prompt-preview.manager 后，协议推断消费 provider 域的
    // LlmProtocol（manager/chat -> manager/provider），按「按需引用，逐处登记」入账。
    "manager:chat -> manager:provider",
    // Step 7（变更点 4 chat 组）：session 异步复制状态机搬 manager/chat 后，
    // 占位清理链复用 maintenance 的公共五步清（SessionDataPurge）。
    "manager:chat -> manager:maintenance",
    // 项目管理器从 manager/chat 迁到 manager/project（随建项目/复制建三级目录行、整树拷贝、
    // live head revision 播种）：原经 manager:chat -> manager:vfs 放行，迁出后按同口径登记。
    "manager:project -> manager:vfs",
    // 事务范围容器一轮：管理器基类 ManagerBase（可换取件口）住 manager/common，进范围名单的行继承它。
    "manager:project -> manager:common",
    "manager:vfs -> manager:common",
    "manager:tool -> manager:agent",
    "manager:tool -> manager:chat",
    "manager:tool -> manager:skills",
    "manager:maintenance -> manager:message-checkpoint",
    "manager:mcp -> manager:tool",
    // Step 7（变更点 4 vfs/template 组）：导入链搬 manager/vfs 后，段 C 基线补点
    // 复用 message-checkpoint 的回填族 ops（createBackfillBaselineOps）；template 组搬
    // manager/template 后，整树替换复用 vfs 的 VfsTreeCopyManager / ParentDirs。
    "manager:vfs -> manager:message-checkpoint",
    "manager:template -> manager:vfs",
    // Step 7/8（变更点 4 其余组）：skills 服务搬 manager/skills 后整目录删除与
    // 事务内目录迁移复用 vfs 的 VfsTreeCopyManager / 单树服务；agent registry 搬
    // manager/agent 后消费 persistent-state 的指针契约类型（PersistentState）；
    // persistent-state 搬 manager/persistent-state 后复用 provider 的
    // ModelUuid.isFormat 指针格式校验。
    "manager:skills -> manager:vfs",
    "manager:agent -> manager:persistent-state",
    "manager:persistent-state -> manager:provider",
    // 服务降级阶段一（2026-12-08，demotion-stage1 §2.6 缺口 D）：AgentRunner 搬
    // manager/agent 后，run 内 checkpoint capture/backfill/release 与每步模型请求
    // 编排直引 S2/S3 新落点——登记制优于文件内本地窄类型（ModelRequestOptions 十余
    // 字段复制易漂移），理由同既有 manager:chat -> manager:message-checkpoint 条目。
    // token-ratio 触发器的 _session 参数改文件内本地类型，不登记（零成本无新边）。
    "manager:agent -> manager:message-checkpoint",
    "manager:agent -> manager:provider",
    // 模型请求管理器从 manager/provider 拆到 manager/model：运行器经 modelRequests 发请求。
    "manager:agent -> manager:model",
    // 同批（S1 落地 agent-runner.manager.ts 实测显形）：这四对在搬家前是 service→manager
    // 下引（合法），AgentRunner 随裁定二降级进 manager 层后成跨管理器编排边，按 R3
    // 「按需引用，逐处登记」落账——runner 是工具循环/提示词组装/工作区展示的编排者，
    // 与既有 manager:tool -> manager:agent 互为编排对偶；prompt 侧同
    // manager:tokenizer -> manager:prompt 的逐字节同源理由。
    "manager:agent -> manager:tool",
    "manager:agent -> manager:prompt",
    "manager:agent -> manager:chat",
    "manager:agent -> manager:workplace",
    // 服务降级阶段二（2026-12-08，demotion-stage2 §2.6 缺口 B）：SessionService 实现沉没
    // manager/session/session.manager.ts 后，原 service→manager 下引（合法）显形成跨管理器
    // 编排边，按 R3「按需引用，逐处登记」落账——建会话时经 AgentRunShared 一次性复制
    // workspace 指针、新会话 workspace 初始化经 SessionWorkspaceInit.initialize。两新边
    // 文件级单向：AgentRunShared 仅引 model/errors（无 manager/chat 回边），
    // SessionWorkspaceInit 仅回指 manager/vfs（账上既有条目）；feature 级 chat↔agent 与
    // 账上既有 manager:agent -> manager:chat 成对，同 tool↔agent 的编排对偶先例。
    "manager:chat -> manager:agent",
    "manager:chat -> manager:template",
    // 分词器收敛（2026-12-06）：token-ratio 触发器改注入 resolvePromptUsage
    // （读数类型 ResolvedPromptTokens 落 model/tokenizer），不再引用 manager/tokenizer
    // ——原 R3 登记「manager:compaction-conditions -> manager:tokenizer」随之删除。
    // 审查收口（R1-04）：service/prompt 四件归位 manager/prompt、component/prompt
    // 后，token 计数 parity 取值点（serialize-prompt-llm-input = PromptBuilder.cliText）
    // 随实现同居 manager/prompt，manager/tokenizer 的计数链（count-prompt-llm-input /
    // resolve-current-prompt-tokens）直引它——token 计数与提示词序列化必须逐字节同源。
    "manager:tokenizer -> manager:prompt",
    // render-prompt 迁 manager/prompt 后组装链复用 manager/tool 的内置工具定义与工具结果块
    // （结果格式化住 component/tool，component 落点撞 R2 跨主题）。
    "manager:prompt -> manager:tool",
    // bootstrap 拆分（2026-12-08）：CompactionConditionEvaluator 契约落
    // manager/compaction-conditions（签名引 AgentSession——manager union，落 model
    // 会造向上引用，chat-agent-session.manager 同款裁决），成对边按 R3「按需引用，
    // 逐处登记」落账：契约文件引 agent 的会话 union 类型；agent 侧（agent-runner /
    // agent-runner-deps）消费该契约。同 tool↔agent 的编排对偶先例。
    "manager:compaction-conditions -> manager:agent",
    "manager:agent -> manager:compaction-conditions",
    // 服务组装（service-composition §8.2 B1）：压缩执行本体落 manager/compaction-conditions
    // 后，隐藏区间解析直引 manager/depth 的 HideMessageRange.resolve（hide range 解析的唯一
    // 实现，component 落点撞 R2 跨主题）——压缩与深度解析是同层跨主题的编排对偶，先例同
    // manager:compaction-conditions ↔ manager:agent 成对边。
    "manager:compaction-conditions -> manager:depth",
    // —— service-rules（2026-12-10）：编排下沉冒出的新管理器编排对，按 R3「按需引用，
    //     逐处登记」落账 ——
    // R4：会话通道补偿/清理编排落 manager/chat/user-vfs-turn.manager 后，复用 tool 侧
    // 管理器三件（builtin-tool-context / tool-runner / extract-mutating-paths）。
    "manager:chat -> manager:tool",
    // R10/R11：备份替换回滚事务与 AGENT_BUSY 守卫落 manager/maintenance/
    // maintenance-long-tasks.manager 后——忙碌判据经注入的 AgentActivityTracker
    // （manager/agent），备份编排复用 manager/provider 的 DatabaseBackupExport。
    "manager:maintenance -> manager:agent",
    "manager:maintenance -> manager:provider",
    // 清会话提示词缓存/导入后清缓存类从文件树管理器目录挪进 chat（会话规则快照删除同轮），template 拉取会话后清缓存成跨管理器边，按需登记。
    "manager:template -> manager:chat",
    // 加载或回填 file_cache 管理器住 workplace 主题，读文件树经 vfs 管理器（VfsManager 现为单树服务行体），按需登记。
    "manager:workplace -> manager:vfs",
    // —— 2026-12-26 对账登记：message 主题归置后目录迁移显形的跨管理器编排边（文件从
    //    manager/message-checkpoint/ 等搬入 manager/message/，主题键随目录变化）——
    // agent-runner / chat-agent-session 读写消息行与检查点回填（上方 message-checkpoint
    // 旧键对应的文件已搬 manager/message/，主题对随新目录登记；旧条目留在表里不碍事）。
    "manager:agent -> manager:message",
    // runner 每步把 token 用量记入 usage 台账（编排真实依赖）。
    "manager:agent -> manager:usage",
    // session-copy-ops 复制会话时复用 message 主题的文件操作（编排真实依赖）。
    "manager:chat -> manager:message",
    // MCP 服务器 OAuth 状态搬迁复用 oauth 管理器（OAuth 归位后的真实依赖）。
    "manager:mcp -> manager:oauth",
    // website OAuth 复用 oauth 管理器的通用 OAuth 件（真实依赖）。
    "manager:website -> manager:oauth",
]);

/** R2 配套细则：component 层的公共主题（共用纯件清单 + common），可被同层任意主题引用。 */
const COMPONENT_PUBLIC_THEMES = new Set(["abort", "command", "skills", "effective-skills", "common"]);

function layerOf(rel: string): Layer | null {
    // api/internal 重组：internal/ 前缀解包后按原规则判定（夹具旧布局无前缀，同样适用）。
    // service 平移进 src/api/service/：api/ 前缀解包后 service/ 判 service 层，
    // 规则与 src/service 时代逐条一致；api/ 其余文件（桶 / factory / model 出口）
    // 是声明面，不参与分层（返回 null）。
    if (rel.startsWith("internal/")) rel = rel.slice("internal/".length);
    if (rel.startsWith("api/")) rel = rel.slice("api/".length);
    const seg = (i: number) => rel.split("/")[i] ?? "";
    if (rel.startsWith("infra/")) return { kind: "infra", key: "infra" };
    if (rel.startsWith("service/")) return { kind: "service", key: "service" };
    if (rel.startsWith("domain/model/")) return { kind: "model", key: "model" };
    if (rel.startsWith("domain/component/")) return { kind: "component", key: "component:" + seg(2) };
    if (rel.startsWith("domain/repository/")) return { kind: "repo", key: "repo:" + seg(2) };
    if (rel.startsWith("domain/repo/")) return { kind: "repo", key: "repo:" + seg(2) };
    if (rel.startsWith("domain/manager/")) return { kind: "manager", key: "manager:" + seg(2) };
    if (rel.startsWith("domain/")) return { kind: "domain-legacy", key: "domain-legacy" };
    return null;
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+|\*\s*|[\w$]+)\s*(?:,\s*(?:\{[^}]*\}|[\w$]+))?\s*from\s*["']([^"']+)["']/g;
const BARE_IMPORT_RE = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;

function importSpecs(src: string): { spec: string; line: number }[] {
    const found: { spec: string; index: number }[] = [];
    for (const re of [IMPORT_RE, BARE_IMPORT_RE]) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(src)) !== null) found.push({ spec: m[1], index: m.index });
    }
    return found.sort((a, b) => a.index - b.index).map(({ spec, index }) => ({ spec, line: src.slice(0, index).split("\n").length }));
}

function resolveTarget(rootDir: string, fromFile: string, spec: string): string | null {
    const base = spec.startsWith("@/") ? join(rootDir, spec.slice(2)) : resolve(dirname(fromFile), spec);
    const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base + ".ts", join(base, "index.ts")];
    return candidates.find((c) => existsSync(c)) ?? null;
}

/** 源层 → 目标层是否违规；返回违规规则说明，null 即放行。 */
function judgeRule(src: Layer, target: Layer): string | null {
    if (src.kind === "service") return null;
    if (src.kind === "domain-legacy") return target.kind === "service" ? "R4: domain（未迁残留）→ service" : null;
    if (src.kind === "infra") return target.kind === "infra" ? null : "R4: infra → " + target.kind;
    if (target.kind === "service") return "R4: domain → service";
    if (target.kind === "domain-legacy") return "引用未归层的迁移残留";
    if (LAYER_ORDER[target.kind] < LAYER_ORDER[src.kind]) return null;
    if (LAYER_ORDER[target.kind] > LAYER_ORDER[src.kind]) return `向上引用 ${src.key} → ${target.kind}`;
    if (src.key === target.key) return null;
    if (src.kind === "model") return null;
    if (src.kind === "component" && COMPONENT_PUBLIC_THEMES.has(target.key.slice("component:".length))) return null;
    // 公共基类主题（manager/common 的 BaseManager 与 repository/common 的 BaseRepository）：各功能管理器/仓储都继承它，与 component common 同口径放行。
    if ((src.kind === "manager" || src.kind === "repo") && target.key === `${src.kind}:common`) return null;
    if (src.kind === "manager" && R3_CROSS_MANAGER_ALLOWED.has(`${src.key} -> ${target.key}`)) return null;
    return `同层跨功能/主题 ${src.key} → ${target.key}`;
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTsFiles(full, out);
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

/** 旧层目录名（spec T-L1）：domain 树下禁止作为目录出现（logic / repositories 等旧布局）。 */
const LEGACY_LAYER_DIR_NAMES = new Set(["logic", "repositories", "impl", "ports", "builtin"]);

function walkDirs(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(full);
            walkDirs(full, out);
        }
    }
    return out;
}

/** T-L1：domain 树下的旧层目录（`domain/<功能>/<旧层>` 布局回潮）。 */
function collectLegacyDirs(rootDir: string): string[] {
    const domainDir = join(rootDir, "internal/domain");
    if (!existsSync(domainDir)) return [];
    const violations: string[] = [];
    for (const entry of readdirSync(domainDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        // domain 顶层只允许四种层目录。
        if (!["model", "component", "repository", "manager"].includes(entry.name)) {
            violations.push(`domain/${entry.name}（顶层非法层目录）`);
            continue;
        }
        const layerDir = join(domainDir, entry.name);
        for (const dir of walkDirs(layerDir)) {
            const rel = relative(layerDir, dir).replace(/\\/g, "/");
            const name = rel.split("/").pop()!;
            // 用户 2026-12-06 拍板：repo/<功能>/ 一级子目录只允许 port/（接口）与 impl/（实现），
            // 其余位置的旧层目录名照旧违规。chat/usage-stats 是 Step 8 的统计仓储子组
            // （含自有 mapper 生成物），随结构②豁免同口径放行。
            if ((entry.name === "repository" || entry.name === "repo") && ["port", "impl"].includes(name) && (rel.split("/").length === 2 || rel.split("/")[1] === "usage-stats")) {
                continue;
            }
            if (LEGACY_LAYER_DIR_NAMES.has(name)) {
                violations.push(`domain/${entry.name}/${rel}（旧层目录 ${name}）`);
            }
            // `content` 是旧 content-store / 旧 content 层名：只允许作为 component 主题子分组。
            if (name === "content" && entry.name !== "component") {
                violations.push(`domain/${entry.name}/${rel}（旧层目录 content，仅 component 主题子分组可用）`);
            }
        }
    }
    return violations;
}

/** T-L6：component 层纯度违规（IO 原语 import / fetch 调用）。 */
function collectComponentPurityViolations(rootDir: string): { key: string; line: number }[] {
    const componentDir = join(rootDir, "internal/domain/component");
    if (!existsSync(componentDir)) return [];
    const violations: { key: string; line: number }[] = [];
    for (const file of walkTsFiles(componentDir)) {
        const rel = relative(rootDir, file).replace(/\\/g, "/");
        const src = readFileSync(file, "utf8");
        const lines = src.split("\n");
        lines.forEach((line, index) => {
            const no = index + 1;
            if (/\bTdbcConnection\b|\bTdbcTemplate\b|\.mapper\.generated/.test(line)) {
                violations.push({ key: `${rel}(${no})：${line.trim()}`, line: no });
            }
            // node: 内置模块 import（含 bare 形式的常见内置）。
            if (/from\s+["'](?:node:[\w/]+|(?:fs|path|crypto|zlib|url|util|os|stream|events|http|https|net|child_process|async_hooks|worker_threads))["']/.test(line)) {
                violations.push({ key: `${rel}(${no})：${line.trim()}`, line: no });
            }
            // fetch( 调用（排除 doFetch / x.fetch 等成员/命名变体）。
            if (/(?<![\w$.])fetch\(/.test(line)) {
                violations.push({ key: `${rel}(${no})：${line.trim()}`, line: no });
            }
        });
    }
    return violations;
}

interface Violation {
    /** `<文件相对路径（posix）> -> <import 说明符>`，与 MIGRATION_DEBT 的键同构 */
    key: string;
    rule: string;
    line: number;
}

function collectViolations(rootDir: string): { violations: Violation[]; dangling: number } {
    const violations: Violation[] = [];
    let dangling = 0;
    for (const file of walkTsFiles(rootDir)) {
        const rel = relative(rootDir, file).replace(/\\/g, "/");
        const srcLayer = layerOf(rel);
        if (srcLayer == null) continue;
        for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
            if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) {
                dangling += 1;
                continue;
            }
            const targetLayer = layerOf(relative(rootDir, target).replace(/\\/g, "/"));
            if (targetLayer == null) continue;
            const rule = judgeRule(srcLayer, targetLayer);
            if (rule != null) violations.push({ key: `${rel} -> ${spec}`, rule, line });
        }
    }
    return { violations, dangling };
}

/**
 * 迁移债（清一项删一项）：key = `<文件相对路径> -> <import 说明符>`。理由标 spec 变更点与
 * 预计解决的 Step；条目修好后本测试会以「已不再违规」报红，届时删键。
 */
const MIGRATION_DEBT = new Map<string, string>([
    // —— 接口归位节点（2026-12-06）：搬移落位产生的结构债（清一项删一项）——
    // 键内路径随 api/internal 重组第一步的前缀表改写（domain/ → internal/domain/、@/domain/ → @/internal/domain/），账目规模与语义不变。
    // count-prompt-llm-input.port → provider/port/model 条已清偿（2026-12-09 复核）：
    // port 不再引 model（驱动计数契约的 savedModels 切片已从 port 撤下），键随之删。
    // —— move-map gaps G-3：组件主题值级跨引原按拍板 3 调整主题前暂记（R2）——
    // smart-sort-rule-compiler / smart-sort-pattern → component/workplace/smart-sort 两条已随
    // smart-sort 下沉 api/common/workplace 清偿（smart-sort 出 component 层扫描范围，compiler 也不再引它），键随之删。
    // G-4（workplace-tree -> parent-dir）已随 vfs-path-interface 节点清偿：ParentDir 删除，
    // 父目录公式收进 common 的 Path.dirname，跨功能引用随之消失。
    // —— vfs-path-interface §5.2（2026-12-06）：技能根并入 VfsRoots，SKILLS_ROOT 单源
    // 迁 component/vfs/vfs-roots；依赖单向 skills → vfs（与上面四处先例同族，待拍板 3）——
    // skill-paths → component/vfs/vfs-roots 条已清偿（2026-12-09 复核）：vfs-roots 连同
    // SKILLS_ROOT 归位 api/model/vfs（数据契约面），skills 改引 @/api/model/vfs/vfs-roots.js，
    // 出分层扫描范围，方向债不复存在，键随之删。
    // —— component 层其余 R2 / 向上引用（共用件候选按拍板 3）——
    ["internal/domain/component/chat/attachment/attachment-xml-codec.ts -> @/internal/domain/component/vfs/user-vfs-action-xml.codec.js", "R2 跨主题：vfs action XML 解析被 chat 引，共用件候选（拍板3），暂记"],
    ["internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.ts -> ../../vfs/action-xml-to-tool-uses-calculator.js", "R2 跨主题：同上，暂记（组件改名后文件名同步）"],
    ["internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.ts -> ../../vfs/user-vfs-action-xml.codec.js", "R2 跨主题：同上，暂记（组件改名后文件名同步）"],
    // Step 4 归层复核结论：工具结果格式化（tool-result-formats.registry）认识 vfs/tool 输出形状（引 component/vfs 的
    // VfsErrorForLlm），落 component/tool 会与 component/vfs 形成 R2 跨主题（vfs 非公共
    // 主题）、落 component/chat 则反向依赖 tool 输出知识——两向都造新违规，维持
    // manager/tool 现位，留拍板 3 主题合并调整时一并处理。
    // —— tokenizer 纯件落 component 与 repo/tokenizer/port 的结构张力条已随 driver-system
    //    一轮清偿删账（2026-12-13）：heuristic-token-counter 与 token-counter.port 两文件
    //    分别落 api/common/tokenizer 与 api/driver/nmtp，这条 component → repo 边不复存在。
    // —— 服务降级阶段一（2026-12-08，demotion-stage1 §3.1 裁定三）：SessionKkvService 服务
    //    形态接口归位 repo/session-kkv/port 后，读侧消费方的类型 import 随落点改指 repo
    //    port，跨功能/向上引用为归位显形债（同族先例：上面「接口归位节点」各条）；
    //    解决需抽共用窄读口、契约类型落 model 或注入，暂记 ——
    // —— service-rules（2026-12-10）：零件从 api/common 收回 internal 后，既有横边进入
    //    分层扫描面显形（原位置 api/ 不判层；方案 §1.4「随迁/原样保留」的边逐条落账，
    //    清偿挂拍板 3 主题合并或后续结构节点）——
    ["internal/domain/component/message/message-body-text-formatter.ts -> @/internal/domain/component/tool/tool-result.formatter.js", "R2 跨主题：MessageBodyText 随方案 §1.2 表 15 收 component/message，工具结果文本由 component/tool 的 ToolResultFormatter 实时算出（工具结果块原样存 Result 后不再经 manager 转手），component 落点撞 R2 跨主题，暂记"],
    ["internal/domain/component/tool/tool-path-policy.ts -> @/internal/domain/component/vfs/vfs-path-scope.policy.js", "R2 跨主题：工具路径策略收进 component/tool 后消费 vfs 路径范围策略（原住 manager 不判层），拍板 3 主题合并/下沉调整时清偿，暂记"],
    ["internal/domain/component/tool/tool-result.formatter.ts -> @/internal/domain/component/vfs/vfs-llm-error-formatter.js", "R2 跨主题：工具结果错误文案随 tool-result.formatter 收进 component/tool，解包 VFS 域错误复用 vfs 的 VfsErrorForLlm；拍板 3 主题合并/下沉调整时清偿，暂记"],
    // zip 校验器 vfs-zip-validate 已随导入导出重写删除，该条边不复存在，键随之删。
    // —— 2026-12-26 对账登记：message 主题归位后显形的 R2 跨主题与向上引用（清一项删一项）——
    ["internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.ts -> @/internal/domain/component/message/message-body-text-formatter.js", "R2 跨主题：视图构建器消费 component/message 的正文文本格式化器（与上面 builder 两条同族，拍板 3 主题合并候选），暂记"],
    ["internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.ts -> ../../message/attachment-path-calculator.js", "R2 跨主题：同上族（附件路径计算随 message 主题归位后成跨主题边），暂记"],
    // —— 2026-12-26 对账登记：三家协议的映射器从 repo/llm-protocol/impl 收进 component/llm 后显形的 R2 跨主题
    //    （清一项删一项）。这些边原先从 repo 发出、不判层；映射器要把工具结果块转成给模型看的文本，
    //    而 ToolResultFormatter / MessageBodyText 住在 component/tool、component/message（同族先例见上面
    //    message-body-text-formatter 条），拍板 3 主题合并或工具结果文本下沉时清偿，暂记 ——
    ["internal/domain/component/llm/openai/openai-content-mapper.ts -> @/internal/domain/component/tool/tool-result.formatter.js", "R2 跨主题：OpenAI 出站映射器消费 component/tool 的工具结果文本，随映射器收进 component 显形，暂记"],
    ["internal/domain/component/llm/anthropic/anthropic-content-mapper.ts -> @/internal/domain/component/tool/tool-result.formatter.js", "R2 跨主题：同上（Anthropic），暂记"],
    ["internal/domain/component/llm/gemini/gemini-content-mapper.ts -> @/internal/domain/component/tool/tool-result.formatter.js", "R2 跨主题：同上（Gemini），暂记"],
    ["internal/domain/component/llm/gemini/gemini-content-mapper.ts -> @/internal/domain/component/message/message-body-text-formatter.js", "R2 跨主题：Gemini 映射器把孤立的工具结果块退化成纯文本，消费 component/message 的正文文本格式化器（与上面 message → tool 条同族），暂记"],
    ["internal/domain/model/session/session.ts -> @/internal/domain/repository/session/port/session.port.js", "向上引用：Session 模型引 repo/session port 的类型（结构性既有张力），待类型下沉 model 或抽窄读口后清偿，暂记"],
]);

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-direction-guard-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

function violationKeys(rootDir: string): { keys: string[]; dangling: number } {
    const { violations, dangling } = collectViolations(rootDir);
    return { keys: violations.map((v) => v.key).sort(), dangling };
}

function withFixture(files: Record<string, string>): { keys: string[] } {
    const root = fixtureRoot(files);
    try {
        return violationKeys(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

describe("domain 层方向守卫（R1–R5）", () => {
    it("T-L1：domain 下只存在 model / component / repo / manager 四种层目录，无 logic / repositories / impl / ports 等旧层目录", () => {
        assert.deepEqual(collectLegacyDirs(SRC_ROOT), [], "domain 出现旧层目录（旧布局回潮）");
    });

    it("T-L6：domain/component/** 无 TdbcConnection / TdbcTemplate / *.mapper.generated / node: 内置模块 / fetch( 调用", () => {
        const found = collectComponentPurityViolations(SRC_ROOT);
        assert.deepEqual(found.map((v) => v.key), [], "component 层出现 IO 原语（零 IO 纯计算层被破坏）");
    });

    it("真实源码树：方向违规全部登记在 MIGRATION_DEBT（账外为 0、账内无失效条目）", () => {
        const { violations, dangling } = collectViolations(SRC_ROOT);
        const actualKeys = violations.map((v) => v.key);
        const unexpected = violations.filter((v) => !MIGRATION_DEBT.has(v.key));
        const stale = [...MIGRATION_DEBT.keys()].filter((k) => !actualKeys.includes(k));
        const unexpectedReport = unexpected.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            unexpected.length,
            0,
            `出现账外方向违规（悬空 import ${dangling} 条未判层）：\n${unexpectedReport}\n——新违规先修方向；确属迁移过渡的，在 MIGRATION_DEBT 登记键并带理由`,
        );
        assert.equal(
            stale.length,
            0,
            `MIGRATION_DEBT 以下条目已不再违规，清一项删一项（悬空 import ${dangling} 条未判层）：\n${stale.join("\n")}`,
        );
    });

    it("T-L5 / Step 13：真实源码树 R4 硬断言——infra 对 domain / service 零引用，domain 对 service 零引用", () => {
        // R4 不在迁移债豁免范围（R1-05 裁决「保持绝对，无豁免」）：迁移债只收 R2/R3
        // 类结构债，任何 infra → domain/service、domain → service 的引用直接红。
        const { violations, dangling } = collectViolations(SRC_ROOT);
        const r4 = violations.filter((v) => v.rule.startsWith("R4"));
        const report = r4.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            r4.length,
            0,
            `R4 方向违规（infra→domain/service、domain→service）必须为 0，实测 ${r4.length} 处（悬空 import ${dangling} 条未判层）：\n${report}`,
        );
    });
});

describe("守卫有牙（夹具）", () => {
    it("T-L3：component 跨主题引用被报出；引公共主题与同主题放行", () => {
        const { keys } = withFixture({
            "domain/component/chat/a.ts": `import { X } from "@/domain/component/tool/b.js";\nimport { C } from "@/domain/component/common/c.js";\nimport { D } from "@/domain/component/abort/d.js";\nimport { S } from "@/domain/component/chat/same.js";`,
            "domain/component/tool/b.ts": "export const X = 1;",
            "domain/component/common/c.ts": "export const C = 1;",
            "domain/component/abort/d.ts": "export const D = 1;",
            "domain/component/chat/same.ts": "export const S = 1;",
        });
        assert.deepEqual(keys, ["domain/component/chat/a.ts -> @/domain/component/tool/b.js"]);
    });

    it("T-L3：repo 跨功能引用被报出；同功能放行", () => {
        const { keys } = withFixture({
            "domain/repo/chat/a.ts": `import { X } from "@/domain/repo/vfs/b.js";\nimport { S } from "@/domain/repo/chat/same.js";`,
            "domain/repo/vfs/b.ts": "export const X = 1;",
            "domain/repo/chat/same.ts": "export const S = 1;",
        });
        assert.deepEqual(keys, ["domain/repo/chat/a.ts -> @/domain/repo/vfs/b.js"]);
    });

    it("T-L4：manager 跨功能引用只在登记表内放行，未登记的报违规", () => {
        const { keys } = withFixture({
            "domain/manager/vfs/a.ts": `import { M } from "@/domain/manager/maintenance/b.js";\nimport { X } from "@/domain/manager/mcp/c.js";\nimport { S } from "@/domain/manager/vfs/same.js";`,
            "domain/manager/maintenance/b.ts": "export const M = 1;",
            "domain/manager/mcp/c.ts": "export const X = 1;",
            "domain/manager/vfs/same.ts": "export const S = 1;",
        });
        assert.deepEqual(keys, ["domain/manager/vfs/a.ts -> @/domain/manager/mcp/c.js"]);
    });

    it("T-L1：旧层目录（logic / repositories / content 出现在非 component 层）被报出；repo/<功能>/{port,impl} 一级子目录放行", () => {
        const root = fixtureRoot({
            "internal/domain/model/tool/t.ts": "export const T = 1;",
            "internal/domain/repository/tool/port/tool.port.ts": "export const P = 1;",
            "internal/domain/repository/tool/impl/sqlite-x.repository.ts": "export const X = 1;",
            "internal/domain/repository/tool/legacy/logic/old.ts": "export const O = 1;",
            "internal/domain/manager/tool/content/store.ts": "export const S = 1;",
            "internal/domain/component/chat/content/body.ts": "export const B = 1;",
        });
        try {
            const legacy = collectLegacyDirs(root);
            assert.deepEqual(
                legacy.sort(),
                [
                    "domain/manager/tool/content（旧层目录 content，仅 component 主题子分组可用）",
                    "domain/repository/tool/legacy/logic（旧层目录 logic）",
                ],
                "repo/manager 下的旧层目录被抓出；repo/<功能>/{port,impl} 一级子目录与 component 主题子分组 content 合法放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("T-L6：component 内 TdbcConnection / node: import / fetch( 调用被报出；纯净文件放行", () => {
        const { keys } = (() => {
            const root = fixtureRoot({
                "internal/domain/component/tool/dirty.ts": `import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";\nimport { KkvSql } from "@/generated/sql/kkv/kkv.mapper.generated.js";\nimport { readFileSync } from "node:fs";\nexport async function go() {\n  const r = fetch("http://example.com");\n  return r;\n}`,
                "internal/domain/component/tool/clean.ts": "export const clean = 1;",
                "internal/domain/component/tool/fetchish.ts": "export const doFetch = (u: string) => u;",
            });
            try {
                return { keys: collectComponentPurityViolations(root).map((v) => v.key) };
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        })();
        assert.equal(keys.some((k) => k.includes("TdbcConnection")), true, "TdbcConnection import 要被抓出");
        assert.equal(keys.some((k) => k.includes("mapper.generated")), true, "mapper.generated import 要被抓出");
        assert.equal(keys.some((k) => k.includes("node:fs")), true, "node: 内置模块 import 要被抓出");
        assert.equal(keys.some((k) => k.includes("fetch(\"http://example.com\")")), true, "fetch( 调用要被抓出");
        assert.equal(keys.some((k) => k.startsWith("internal/domain/component/tool/clean.ts")), false, "纯净文件放行");
        assert.equal(keys.some((k) => k.startsWith("internal/domain/component/tool/fetchish.ts")), false, "doFetch 等命名变体不是 fetch 调用");
    });

    it("T-L5：domain 任何层引 service、infra 引 domain/service、向上引用被报出；向下与 service → domain/infra 放行", () => {
        const { keys } = withFixture({
            "domain/model/aaa/a.ts": `import { S } from "@/service/foo/s.js";\nimport { U } from "@/domain/component/bbb/u.js";`,
            "domain/component/bbb/b.ts": `import { S } from "@/service/foo/s.js";`,
            "domain/repo/ccc/c.ts": `import { S } from "@/service/foo/s.js";`,
            "domain/manager/ddd/d.ts": `import { S } from "@/service/foo/s.js";\nimport { L } from "@/infra/log/l.js";\nimport { M } from "@/domain/model/eee/m.js";`,
            "infra/log/l.ts": `import { S } from "@/service/foo/s.js";\nimport { D } from "@/domain/model/aaa/a.js";`,
            "service/foo/s.ts": `import { D } from "@/domain/model/aaa/a.js";\nimport { L } from "@/infra/log/l.js";`,
            "service/foo/port.ts": "export const S = 1;",
            "domain/component/bbb/u.ts": "export const U = 1;",
            "domain/model/eee/m.ts": "export const M = 1;",
        });
        assert.deepEqual(keys, [
            "domain/component/bbb/b.ts -> @/service/foo/s.js",
            "domain/manager/ddd/d.ts -> @/service/foo/s.js",
            "domain/model/aaa/a.ts -> @/domain/component/bbb/u.js",
            "domain/model/aaa/a.ts -> @/service/foo/s.js",
            "domain/repo/ccc/c.ts -> @/service/foo/s.js",
            "infra/log/l.ts -> @/domain/model/aaa/a.js",
            "infra/log/l.ts -> @/service/foo/s.js",
        ]);
    });
});

/** 递归收集目录下的全部目录（相对 rootDir，posix）。 */
function walkDirRel(rootDir: string, dir: string = rootDir, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = join(dir, entry.name);
        out.push(relative(rootDir, full).replace(/\\/g, "/"));
        walkDirRel(rootDir, full, out);
    }
    return out;
}

/**
 * 命名③的伴生件钉样清单（键 = `<功能>/impl/` 下相对 posix 路径）。原来 impl/ 下只许
 * *.service.ts 与 index.ts；driver-system 一轮（A.2）把大模型协议服务摆成
 * impl/<家>/ = 实现类 + 请求体映射 + 流解析、impl/ 根放三家共用零件——每个伴生文件
 * 逐条显式登记（新文件先进清单再落盘，清单锁改一行是显式留痕点）；清单外的伴生件
 * 照旧红，守卫仍然检查「服务实现统一 *.service.ts」这件事。
 */
const SERVICE_IMPL_COMPANION_FILES = new Set([
    // —— llm-protocol：三家共用零件（impl/ 根，自 internal/infra/llm-protocol/logic 平移）——
    "llm-protocol/impl/apply-thinking-to-body.ts",
    "llm-protocol/impl/inline-thinking-parser.ts",
    "llm-protocol/impl/sse-json-events.ts",
    "llm-protocol/impl/sse-parse-errors.ts",
    "llm-protocol/impl/stream-partial-blocks.ts",
    "llm-protocol/impl/text-only-content.ts",
    "llm-protocol/impl/usage-parser.ts",
    // —— llm-protocol：OpenAI 家伴生件（请求体映射 + 流解析）——
    // —— llm-protocol：Anthropic 家伴生件（+两家专用的 api-version / tool-names，A.3）——
    "llm-protocol/impl/anthropic/anthropic-api-version.ts",
    "llm-protocol/impl/anthropic/anthropic-tool-names.ts",
    // —— llm-protocol：Gemini 家伴生件 ——
    // —— compaction-conditions：三个压缩条件触发器（契约随异步成员归位，与触发器类同居
    //    服务实现旁；repo-as-parameter 账本归位 2026-12-13 定稿落点）——
    "compaction-conditions/impl/composite-trigger.ts",
    "compaction-conditions/impl/token-ratio-trigger.ts",
    "compaction-conditions/impl/visible-floor.trigger.ts",
]);

/** 命名③的收集器：service/<功能>/impl/ 递归枚举，报出非 *.service.ts、非 index.ts 且不在钉样清单内的文件。 */
function collectServiceImplNamingOffenders(rootDir: string): string[] {
    const serviceDir = join(rootDir, "api/service");
    if (!existsSync(serviceDir)) return [];
    return readdirSync(serviceDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .flatMap((feat) => {
            const implDir = join(serviceDir, feat.name, "impl");
            if (!existsSync(implDir)) return [];
            return walkTsFiles(implDir).map((f) => `${feat.name}/impl/${relative(implDir, f).replace(/\\/g, "/")}`);
        })
        .filter((rel) => !rel.endsWith(".service.ts") && rel.split("/").pop() !== "index.ts" && !SERVICE_IMPL_COMPANION_FILES.has(rel));
}

describe("接口归位结构守卫（用户 2026-12-06 拍板）", () => {
    it("结构①：domain/{model,component,manager}/** 下不允许出现 *.port.ts", () => {
        const offenders = ["model", "component", "manager"]
            .flatMap((layer) => walkTsFiles(join(SRC_ROOT, "internal/domain", layer)))
            .map((f) => relative(SRC_ROOT, f).replace(/\\/g, "/"))
            .filter((rel) => rel.endsWith(".port.ts"));
        assert.deepEqual(offenders, [], "接口（*.port.ts）只为可替换的 IO（repo/<功能>/port）与对外稳定契约（service/<功能>/port）存在，model/component/manager 不允许出现");
    });

    it("结构②：domain/repo/<功能>/ 一级子目录只允许 port/ 与 impl/", () => {
        // 豁免子组（显式登记，带理由）：chat/usage-stats 是 Step 8 统计仓储组
        // （port/impl 孙目录 + 自有 mapper 生成物）。其余功能一律只有 port/ 与 impl/。
        const EXEMPT_SUBGROUPS = new Set(["usage-stats"]);
        const repoDir = join(SRC_ROOT, "internal/domain/repository");
        const offenders = readdirSync(repoDir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .flatMap((feat) => walkDirRel(join(repoDir, feat.name), join(repoDir, feat.name)).filter((rel) => !rel.includes("/")))
            .filter((rel) => !["port", "impl"].includes(rel.split("/").pop()!))
            .filter((rel) => !EXEMPT_SUBGROUPS.has(rel));
        assert.deepEqual(offenders, [], "repo/<功能>/ 下只允许 port/ 与 impl/ 两个子目录（豁免子组见 EXEMPT_SUBGROUPS；mapper 生成物是文件不是子目录）");
    });

    it("结构③：service/<功能>/ 一级子目录只允许 port/ 与 impl/", () => {
        const serviceDir = join(SRC_ROOT, "api/service");
        const offenders = readdirSync(serviceDir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .flatMap((feat) => walkDirRel(join(serviceDir, feat.name), join(serviceDir, feat.name)).filter((rel) => !rel.includes("/")))
            .filter((rel) => !["port", "impl"].includes(rel.split("/").pop()!));
        assert.deepEqual(offenders, [], "service/<功能>/ 下只允许 port/ 与 impl/ 两个子目录（logic 目录清零）");
    });

    it("结构④：service/** 下不允许出现 logic 目录", () => {
        const serviceDir = join(SRC_ROOT, "api/service");
        const offenders = readdirSync(serviceDir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .flatMap((feat) => walkDirRel(join(serviceDir, feat.name), join(serviceDir, feat.name)))
            .filter((rel) => rel.split("/").includes("logic"));
        assert.deepEqual(offenders, [], "service 下不允许再有 logic 目录（纯函数进 component，要调仓储的进 manager）");
    });

    it("命名①：domain/manager/** 下只允许 *.manager.ts（index.ts 除外）", () => {
        const managerDir = join(SRC_ROOT, "internal/domain/manager");
        const offenders = walkTsFiles(managerDir)
            .map((f) => relative(managerDir, f).replace(/\\/g, "/"))
            .filter((rel) => !rel.endsWith(".manager.ts") && rel.split("/").pop() !== "index.ts");
        assert.deepEqual(offenders, [], "manager 文件统一 xxx.manager.ts（一个文件一个管理器；index.ts 桶除外）");
    });

    it("命名②：domain/repo/*/impl/ 下只允许 *.repository.ts", () => {
        const repoDir = join(SRC_ROOT, "internal/domain/repository");
        const offenders = readdirSync(repoDir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .flatMap((feat) => {
                const implDir = join(repoDir, feat.name, "impl");
                if (!existsSync(implDir)) return [];
                return walkTsFiles(implDir).map((f) => `${feat.name}/impl/${relative(implDir, f).replace(/\\/g, "/")}`);
            })
            .filter((rel) => !rel.endsWith(".repository.ts"));
        assert.deepEqual(offenders, [], "repo/<功能>/impl/ 下的仓储实现统一 xxx.repository.ts");
    });

    it("命名③：service/*/impl/ 下只允许 *.service.ts、index.ts 与钉样清单内的伴生件", () => {
        const offenders = collectServiceImplNamingOffenders(SRC_ROOT);
        assert.deepEqual(offenders, [], "service/<功能>/impl/ 下的服务实现统一 xxx.service.ts（工厂/装配已落 api/factory）；伴生件按 SERVICE_IMPL_COMPANION_FILES 钉样显式登记");
    });

    it("命名③有牙（夹具）：钉样外伴生件被抓出，钉样内放行", () => {
        const root = fixtureRoot({
            "api/service/alpha/impl/alpha.service.ts": "export class AlphaService {}",
            "api/service/alpha/impl/rogue-helper.ts": "export const rogue = 1;",
            "api/service/llm-protocol/impl/usage-parser.ts": "export const pinned = 1;",
            "api/service/llm-protocol/impl/llm-protocol.service.ts": "export class LlmProtocolService2 {}",
        });
        try {
            assert.deepEqual(
                collectServiceImplNamingOffenders(root),
                ["alpha/impl/rogue-helper.ts"],
                "钉样外的伴生件要被抓出；钉样清单内的文件与 *.service.ts 放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

/**
 * test 树 import 存在性守卫（审查 2026-12-06：SRC_ROOT 守卫只扫 src，test 树
 * import 未随归位改名同步时守卫全绿、一跑即 ERR_MODULE_NOT_FOUND——163 个
 * 测试文件曾从该盲区漏过）。这里对 test/** 的 `./` `../` `@/` 说明符做目标
 * 存在性解析（`@/` 指 src、相对路径按测试文件自身目录，同 collectViolations
 * 的 resolveTarget 口径）。
 */
const TEST_ROOT = join(import.meta.dirname, "..");

/** 夹具豁免：文件内模板串刻意写入不存在的 import（守卫有牙的夹具本体）。 */
const TEST_IMPORT_FIXTURE_EXEMPT = new Set([
    "architecture/domain-layer-direction.test.ts",
    "architecture/service-layer-boundary.test.ts",
]);

function testImportTarget(fromFile: string, spec: string): string | null {
    const base = spec.startsWith("@/") ? join(SRC_ROOT, spec.slice(2)) : resolve(dirname(fromFile), spec);
    // .js 说明符按 TS 对应物解析；其余先按原样（.json 等带扩展名 import）再按 TS 补全。
    const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base, base + ".ts", join(base, "index.ts")];
    return candidates.find((c) => existsSync(c)) ?? null;
}

describe("test 树 import 存在性守卫", () => {
    it("test/** 的 ./ ../ @/ import 目标必须存在（src 归位改名后测试树 import 必须随步同步）", () => {
        const missing: string[] = [];
        for (const file of walkTsFiles(TEST_ROOT)) {
            const rel = relative(TEST_ROOT, file).replace(/\\/g, "/");
            if (TEST_IMPORT_FIXTURE_EXEMPT.has(rel)) continue;
            for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
                if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
                if (testImportTarget(file, spec) == null) missing.push(`${rel}(${line}) -> ${spec}`);
            }
        }
        assert.deepEqual(
            missing.sort(),
            [],
            "test 树出现断链 import（目标文件归位/改名后未随步同步）。修法是只改说明符、不删不弱化断言；豁免仅限 TEST_IMPORT_FIXTURE_EXEMPT 登记的守卫夹具文件",
        );
    });
});

describe("api 声明面引用守卫（api/internal 重组）", () => {
    it("api/** 文件的 import 只落 api/**（内部组织件）或 internal/**（转出源），不得引其它 src 子树", () => {
        // plan §1 规则：api 是声明面，只能从 internal 转出类型/工厂/工具，外加 api
        // 内部的组织引用（根出口 → api/factory、桶 → api/service port）。桶之间横向
        // 引用、或引 domain/bootstrap 等未收口子树，都说明声明面混进了业务依赖。
        const apiDir = join(SRC_ROOT, "api");
        const offenders: string[] = [];
        for (const file of walkTsFiles(apiDir)) {
            const rel = relative(SRC_ROOT, file).replace(/\\/g, "/");
            for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
                if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
                const target = resolveTarget(SRC_ROOT, file, spec);
                if (target == null) continue; // 悬空 import 由编译期与 test 树存在性守卫兜底
                const targetRel = relative(SRC_ROOT, target).replace(/\\/g, "/");
                if (!targetRel.startsWith("api/") && !targetRel.startsWith("internal/")) {
                    offenders.push(`${rel}(${line}) -> ${spec}（落 ${targetRel}）`);
                }
            }
        }
        assert.deepEqual(
            offenders,
            [],
            "api/ 声明面出现越界引用（只许 internal 转出与 api 内部组织，plan §1）",
        );
    });
});

/**
 * 生成物专区守卫（用户 2026-12-06 两轮纠正）：生成物不属于任何层，统一落核心层
 * 顶层 `generated/`，按「生成方式 / 功能」分两级（业务表 `generated/sql/<功能>/`、
 * 迁移机制 `generated/migration/`、建表语句 `generated/schema/`）。规则：
 * generated/ 下只放 `*.generated.ts`；任何层的目录里不允许出现 `*.generated.ts`；
 * generated/ 是最底层，只许引机制件（infra 等）、不许引业务代码（domain/service），
 * 而谁都可以引它。
 */

/** 生成物专区违规收集：三条规则共用。 */
function collectGeneratedZoneViolations(rootDir: string): { outsideZone: string[]; handwrittenInZone: string[]; businessImports: string[] } {
    const genDir = join(rootDir, "internal/generated");
    const outsideZone: string[] = [];
    for (const tree of ["internal/domain", "internal/infra", "api/service"]) {
        const dir = join(rootDir, tree);
        if (!existsSync(dir)) continue;
        for (const file of walkTsFiles(dir)) {
            const rel = relative(rootDir, file).replace(/\\/g, "/");
            if (rel.endsWith(".generated.ts")) outsideZone.push(rel);
        }
    }
    const handwrittenInZone: string[] = [];
    const businessImports: string[] = [];
    if (!existsSync(genDir)) return { outsideZone, handwrittenInZone, businessImports };
    for (const file of walkTsFiles(genDir)) {
        const rel = relative(genDir, file).replace(/\\/g, "/");
        if (!rel.endsWith(".generated.ts")) handwrittenInZone.push(rel);
        for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
            if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) continue;
            const targetRel = relative(rootDir, target).replace(/\\/g, "/");
            if (targetRel.startsWith("internal/domain/") || targetRel.startsWith("api/service/")) {
                businessImports.push(`generated/${rel}(${line}) -> ${spec}`);
            }
        }
    }
    return { outsideZone, handwrittenInZone, businessImports };
}

describe("生成物专区守卫（generated/）", () => {
    it("generated/ 下只允许 *.generated.ts（手写文件不许混进生成物专区），且 generated/ 不引业务代码", () => {
        const { handwrittenInZone, businessImports } = collectGeneratedZoneViolations(SRC_ROOT);
        assert.deepEqual(handwrittenInZone, [], "generated/ 下只放生成物（*.generated.ts），手写代码不许混入");
        assert.deepEqual(businessImports, [], "generated/ 是最底层，只许引机制件（infra 等），不许引业务代码（domain/service）");
    });

    it("domain/**、infra/**、service/** 下不允许出现 *.generated.ts（生成物只在 generated/ 专区）", () => {
        const { outsideZone } = collectGeneratedZoneViolations(SRC_ROOT);
        assert.deepEqual(outsideZone, [], "层的目录里出现 *.generated.ts——生成物只许住 generated/ 专区");
    });

    it("有牙（夹具）：generated/ 内引 domain 业务代码、层的目录里出现生成物，都要被抓出", () => {
        const root = fixtureRoot({
            "internal/generated/sql/kkv/kkv.mapper.generated.ts": "export const KkvSql = {};",
            "internal/generated/sql/kkv/handwritten.ts": "export const X = 1;",
            "internal/generated/sql/x/a.generated.ts": `import type { KkvPort } from "@/internal/domain/repository/kkv/port/kkv.port.js";`,
            "internal/domain/repository/kkv/port/kkv.port.ts": "export interface KkvPort {}",
            "internal/domain/repository/kkv/impl/stray.mapper.generated.ts": "export const Stray = 1;",
        });
        try {
            const { outsideZone, handwrittenInZone, businessImports } = collectGeneratedZoneViolations(root);
            assert.deepEqual(outsideZone, ["internal/domain/repository/kkv/impl/stray.mapper.generated.ts"], "层目录里的生成物要被抓出");
            assert.deepEqual(handwrittenInZone, ["sql/kkv/handwritten.ts"], "generated/ 里的手写文件要被抓出");
            assert.deepEqual(businessImports, ["generated/sql/x/a.generated.ts(1) -> @/internal/domain/repository/kkv/port/kkv.port.js"], "generated/ 引业务代码要被抓出");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

/**
 * 密钥保管归位守卫。原 sksp 四层落位守卫（用户 2026-12-06 拍板：sksp 是有自有表的
 * 功能，不是基础设施）已随 sksp 整体退役删除——a7617f343（2026-12-19，密钥改存主库
 * secret 表，由密钥管理器统一读写）后 `internal/domain/<layer>/sksp` 四目录不复存在，
 * src 全树搜不到 sksp 符号。继任者的归位语义由下方闭包守卫承接：driver 契约入口
 * `api/driver/secret-cipher.ts`（SecretCipher 端口）闭包零 node: 内置模块，
 * Node 加密件只许住 `api/driver/driver-kit/secret-cipher-node.ts`。
 */

/** 从入口文件出发递归收集仓库内 import 闭包（`./` `../` `@/`，相对 SRC_ROOT posix）。 */
function collectImportClosure(entryRel: string): Set<string> {
    const seen = new Set<string>();
    const visit = (rel: string): void => {
        if (seen.has(rel)) return;
        seen.add(rel);
        const abs = join(SRC_ROOT, rel);
        for (const { spec } of importSpecs(readFileSync(abs, "utf8"))) {
            if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
            const target = resolveTarget(SRC_ROOT, abs, spec);
            if (target == null) continue;
            visit(relative(SRC_ROOT, target).replace(/\\/g, "/"));
        }
    };
    visit(entryRel);
    return seen;
}

describe("密钥保管归位守卫", () => {
    // 2026-12-26 对账：sksp 已随 a7617f343（2026-12-19，密钥改存主库 secret 表）整体退役，
    // driver 契约入口现为 api/driver/secret-cipher.ts（SecretCipher 端口），Node 加密件现为
    // driver-kit/secret-cipher-node.ts。检查语义不变：入口闭包仍须零 node: 内置模块。
    it("./secret-cipher 入口依赖闭包零 node: 内置模块（RN 图安全；node 加密件只许进 driver/driver-kit/secret-cipher-node）", () => {
        const closure = collectImportClosure("api/driver/secret-cipher.ts");
        const offenders = [...closure].filter((rel) => /from\s+["'](?:node:[\w/]+|(?:fs|path|crypto|zlib|url|util|os|stream|events|http|https|net|child_process|async_hooks|worker_threads))["']/.test(readFileSync(join(SRC_ROOT, rel), "utf8")));
        assert.deepEqual(
            offenders,
            [],
            `./driver/secret-cipher 入口（@novel-master/core/driver/secret-cipher）依赖闭包出现 node: 内置模块——mobile Metro 无垫片，RN bundle 会解析失败。Node 加密件（AesGcm / SecretCipherNodeFactory）只能经 @novel-master/core/driver/driver-kit/secret-cipher-node 暴露（driver-system A.2 口径随改名延续）：\n${offenders.join("\n")}`,
        );
    });

    it("有牙（夹具）：./sksp 闭包混入 node:crypto 件（如把 aes-gcm 再导出进 sksp 入口）要被抓出", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-sksp-closure-guard-"));
        try {
            const src = join(root, "src");
            mkdirSync(join(src, "public"), { recursive: true });
            mkdirSync(join(src, "domain/manager/sksp"), { recursive: true });
            writeFileSync(join(src, "public/sksp.ts"), `export { AesGcm } from "../domain/manager/sksp/aes-gcm.js";\n`);
            writeFileSync(join(src, "domain/manager/sksp/aes-gcm.ts"), `import { randomBytes } from "node:crypto";\nexport const AesGcm = { randomBytes };\n`);
            const seen = new Set<string>();
            const visit = (rel: string): void => {
                if (seen.has(rel)) return;
                seen.add(rel);
                const abs = join(src, rel);
                for (const { spec } of importSpecs(readFileSync(abs, "utf8"))) {
                    if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
                    const target = resolveTarget(src, abs, spec);
                    if (target == null) continue;
                    visit(relative(src, target).replace(/\\/g, "/"));
                }
            };
            visit("public/sksp.ts");
            const offenders = [...seen].filter((rel) => /from\s+["']node:/.test(readFileSync(join(src, rel), "utf8")));
            assert.deepEqual(offenders, ["domain/manager/sksp/aes-gcm.ts"], "node:crypto 件混进 ./sksp 闭包要被抓出");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
