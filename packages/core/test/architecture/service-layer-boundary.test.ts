/**
 * 服务层边界守卫（服务降级阶段二目标态转正，docs/Iterations/core-api-internal/demotion-stage2 §5，2026-12-08）。
 *
 * 四条规则：
 * ① api/service 不同域互引禁止——**绝对规则**（阶段二的 10 条存量账已随 T1/T2/T3/T5 清偿，
 *    目标态「api/service 各域之间零互相引用」不再设账本，账外即红）；
 * ② internal 全树与 api/factory 装配树禁引 api/service、api/factory 声明面——装配边按
 *    ASSEMBLY_FACES_ALLOWED 逐条登记（api/factory→api/service 账本 + internal/bootstrap
 *    仅有的 2 条→api/factory 启动装配边；账外即红、账内条目失效也红）；api/factory
 *    组织内互引与 domain 四层、infra 无例外（绝对禁止）——阶段一的绝对规则（缺口 D 处置）保持不变；
 * ③ 仓储（internal/domain/repo/**）禁引管理器/服务；
 * ④ 服务实现不得调用另一服务——「另一服务」按服务形态声明判定（api/service/<域>/port/ 下 *.port.ts 的
 *    接口、impl/*.service.ts 的类，与结构②③的布局同口径），检测走 TypeScript 编译器类型解析：
 *    this 自调用与文件内本地窄结构类型不算（与方案 §0 的窄切片先例同口径），SessionKkvService
 *    归位 repo port 后按仓储读口放行。阶段二清偿了跨域账（消息/会话/技能/偏好改打管理器）；
 *    保留服务（provider-model 组合同域服务商、vfs-io 组合同域姊妹子服务、run-agent-turn 调
 *    agent 注册表）的同域组合仍按账登记。
 *
 * ③④ 按账本模式落地（domain-layer-direction.test.ts 同款）：存量逐条记账、新增即红、
 * 条目修好不删键也红（逼着清账）；④ 的键带调用次数（×n），多调一处或少调一处都会因键失配而红。
 *
 * 覆盖边界：接口本体住 model 是接口归位节点的设计内落位——model 落点服务形态接口，以及
 * manager→model / repo→model 的类型 import，方向合法、不归本守卫管（②只判字面引 api/service、
 * api/factory，③只判仓储引管理器/服务）；字面新增的违规不受此影响——②账外即红、③账外即红。
 *
 * 夹具用例往临时目录写源码跑同一套收集器，证明守卫有牙；④ 的夹具用迷你编译程序
 * （noLib：夹具只用本地声明的类型，不依赖 lib.d.ts）。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

interface Violation {
    key: string;
    rule: string;
    line: number;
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

function walkTsFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTsFiles(full, out);
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

function relPosix(rootDir: string, file: string): string {
    return relative(rootDir, file).replace(/\\/g, "/");
}

/** ② 的禁引来源树：internal 全树（bootstrap 装配按白名单例外）。 */
const API_FACE_FORBIDDEN_SOURCES = ["internal/"];

function isApiFaceTarget(targetRel: string): boolean {
    return targetRel.startsWith("api/service/") || targetRel.startsWith("api/factory/");
}

/**
 * ② 的白名单：装配面对 api 声明面的引用，逐条登记（键与违规键同构 `<文件> -> <说明符>`）。
 * bootstrap 整改（factory 搬 api/factory）后分两段记账：
 * - api/factory 树对 api/service 的装配边（原 internal/bootstrap 白名单随文件搬移平移，
 *   装配面对服务声明的引用逐条可追溯，账外即红、条目失效也红）；api/factory 内部互引是
 *   同一棵装配树的组织引用，不记账、直接放行；
 * - internal/bootstrap 只剩启动/装配加载，保留 1 条对 api/factory 装配符号的引用
 *   （偏好管理器装配件 create-persistent-preferences-manager 取 kkv 工厂；
 *   seed-builtin-skills 已改直构 SkillsManager，不再经技能工厂）。
 * manager/repo/component/model/infra 对 api/service、api/factory 的引用不在此列——
 * 没有例外（manager 引 api/factory 账外即红，夹具牙口不变）。
 */
const ASSEMBLY_FACES_ALLOWED = new Set([
    // —— api/factory → api/service（装配边，随 bootstrap 搬移平移）——
    // agent 工厂：装配 agent 注册表管理器（裁定五下沉：结构满足端口，应用侧类型不变，
    // 白名单里的 impl 引用随门面消失删除）与 tokenizer/压缩的 retained 服务单例。
    "api/factory/agent/agent-service-factory.ts -> @/api/service/agent/port/agent-registry.port.js",
    "api/factory/agent/agent-service-factory.ts -> @/api/service/agent/impl/run-agent-turn.service.js",
    "api/factory/agent/agent-service-factory.ts -> @/api/service/agent/port/agent-turn.port.js",
    // tokenizer 工厂：增量计数器构造面（internal 构造体不记账）+ 用量读口服务单例（§4-90/91 装配边）。
    "api/factory/tokenizer/create-prompt-usage-service.ts -> @/api/service/tokenizer/impl/default-prompt-usage.service.js",
    "api/factory/tokenizer/create-prompt-usage-service.ts -> @/api/service/tokenizer/port/prompt-usage.port.js",
    "api/factory/agent/agent-service-factory.ts -> @/api/service/tokenizer/impl/last-prompt-usage.service.js",
    // chat 工厂：装配保留服务（project/usage-stats/transcript-effects/user-vfs-turn）与
    // message 门面（transcript/user-vfs-turn 链），chat port 类型；sessions/messages 直接
    // 产出管理器实例（不走 api/service）。
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/project.service.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/message.service.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/usage-stats.service.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/message-transcript-effects.service.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/user-vfs-turn.service.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/port/message.port.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/port/project.port.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/port/usage-stats.port.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/port/message-transcript-effects.port.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/port/user-vfs-turn.port.js",
    // 压缩条件工厂：ProviderModelService 端口类型 + token 用量写口单例；R21/裁决 F 后
    // 另装配 compaction 两服务（DefaultCompactionConditionsService 内组 evaluator、
    // DefaultCompactionRunServiceImpl 持 manual manager）与两端口的类型边。
    "api/factory/compaction-conditions/compaction-factory.ts -> @/api/service/provider/port/provider-model.port.js",
    "api/factory/compaction-conditions/compaction-factory.ts -> @/api/service/compaction-conditions/impl/compaction-conditions.service.js",
    "api/factory/compaction-conditions/compaction-factory.ts -> @/api/service/compaction-conditions/impl/run-compaction.service.js",
    "api/factory/compaction-conditions/compaction-factory.ts -> @/api/service/compaction-conditions/port/conditions.service.port.js",
    "api/factory/compaction-conditions/compaction-factory.ts -> @/api/service/compaction-conditions/port/compaction-run.port.js",
    // kkv 工厂：装配保留服务 DefaultKkvService。
    "api/factory/kkv/create-kkv-service.ts -> @/api/service/kkv/impl/kkv.service.js",
    // 偏好工厂：门面（应用消费）+ 端口类型；管理器经 internal/bootstrap/create-persistent-preferences-manager 装配件产出。
    "api/factory/persistent-preferences/create-persistent-preferences.ts -> @/api/service/persistent-preferences/impl/persistent-preferences.service.js",
    "api/factory/persistent-preferences/create-persistent-preferences.ts -> @/api/service/persistent-preferences/port/persistent-preferences.port.js",
    // provider 工厂：装配 provider 管理器（裁定五下沉：impl 引用随门面消失删除，
    // 白名单余 provider-model 门面与端口类型）。
    "api/factory/provider/provider-service-factory.ts -> @/api/service/provider/impl/provider-model.service.js",
    "api/factory/provider/provider-service-factory.ts -> @/api/service/provider/port/provider.port.js",
    "api/factory/provider/provider-service-factory.ts -> @/api/service/provider/port/provider-model.port.js",
    // session-fs 工厂：装配保留服务（回滚已降管理器，工厂只传 deps）。
    "api/factory/session-fs/create-session-fs-service.ts -> @/api/service/session-fs/impl/session-fs.service.js",
    "api/factory/session-fs/create-session-fs-service.ts -> @/api/service/session-fs/port/session-fs.port.js",
    // session-run-state 工厂：端口类型（实现是仓储形态，见裁定三）。
    "api/factory/session-run-state/create-session-run-state-service.ts -> @/api/service/session-run-state/port/session-run-state.port.js",
    // skills 工厂：门面（应用消费）+ 端口类型；管理器经同文件 createManager 产出（bootstrap 直调共用）。
    "api/factory/skills/create-skills-service.ts -> @/api/service/skills/impl/skills.service.js",
    "api/factory/skills/create-skills-service.ts -> @/api/service/skills/port/skill.port.js",
    // smart-sort-rule 工厂：装配保留服务与端口类型。
    "api/factory/smart-sort-rule/create-smart-sort-rule.service.ts -> @/api/service/smart-sort-rule/impl/smart-sort-rule.service.js",
    "api/factory/smart-sort-rule/create-smart-sort-rule.service.ts -> @/api/service/smart-sort-rule/port/smart-sort-rule.port.js",
    // workplace 工厂：直接产出管理器实例（消费面声明在 model 层全量接口上），无 api/service 引用——
    // 本条占位注释说明其缺席是设计内；工厂若未来引 api/service 须在此登记。
    // vfs 域段转出件（layer-exports）：统一 IO 实例本体住 service/vfs/impl，
    // factory/vfs 转出它是装配出口（归位 §4-92 VfsRuntimeFactory 落位后同边）。
    "api/factory/vfs/vfs-runtime-factory.ts -> @/api/service/vfs/impl/vfs-io.service.js",
    // 服务组装（service-composition C7）：chat 工厂对会话/消息运行时切片的端口类型引用
    // （bundle 的 sessions 读口收窄为 SessionRuntimeService）；provider 工厂对模型请求
    // 端口类型引用（实现类引用清零裁决 4：字段类型标注由 DefaultModelRequestService 换
    // ModelRequestService）。两条都是装配面 → api 声明面的端口类型边，按本账本口径逐条登记。
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/port/runtime-slice.port.js",
    "api/factory/provider/provider-service-factory.ts -> @/api/service/provider/port/model-request.port.js",
    // —— service-rules（2026-12-10）§七：零件收回与工厂重塑改边集，新装配边逐条登记 ——
    // agent 工厂：runner 与流登记表端口化（§四 4.1 / §5.4 工厂只返回端口面，
    // 实现宿主 DefaultAgentRunner / createAgentStreamRegistry 是 manager/agent 管理器）。
    "api/factory/agent/agent-service-factory.ts -> @/api/service/agent/port/agent-stream-registry.port.js",
    "api/factory/agent/agent-service-factory.ts -> @/api/service/agent/port/agent-runner.port.js",
    // chat 工厂：sessions/messages 运行时切片门面实例（§5.2，值换门面类、类型仍是
    // SessionRuntimeService / MessageRuntimeService 接口）。
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/session-runtime.service.js",
    "api/factory/chat/chat-service-factory.ts -> @/api/service/chat/impl/message-runtime.service.js",
    // mcp 组合工厂（§4.2 createMcpRuntime：三工厂收进组合工厂内部装配，返回接缝接口）。
    "api/factory/mcp/create-mcp-runtime.ts -> @/api/service/mcp/impl/mcp-config.service.js",
    "api/factory/mcp/create-mcp-runtime.ts -> @/api/service/mcp/port/mcp-config.port.js",
    // message-checkpoint 工厂：message-checkpoint 端口类型 + 装配 session-fs 端口类型。
    "api/factory/message-checkpoint/message-checkpoint-factory.ts -> @/api/service/message-checkpoint/port/message-checkpoint.port.js",
    "api/factory/message-checkpoint/message-checkpoint-factory.ts -> @/api/service/session-fs/port/session-fs.port.js",
    // persistent-state 工厂（§四 PersistentState：伪服务出口转真，工厂返回接口）。
    "api/factory/persistent-state/create-persistent-state.ts -> @/api/service/persistent-state/impl/persistent-state.service.js",
    "api/factory/persistent-state/create-persistent-state.ts -> @/api/service/persistent-state/port/persistent-state.port.js",
    // provider 工厂：服务商装配门面（裁决⑥逐方法转调门面类）+ 重试策略端口类型。
    "api/factory/provider/provider-service-factory.ts -> @/api/service/provider/impl/default-provider.service.js",
    "api/factory/provider/provider-service-factory.ts -> @/api/service/provider/port/model-retry-policy.port.js",
    // search 工厂（§四 SearchConfigStore 收回：新 SearchConfigService 类持 store）。
    "api/factory/search/search-config-factory.ts -> @/api/service/search/impl/search-config.service.js",
    "api/factory/search/search-config-factory.ts -> @/api/service/search/port/search-config.port.js",
    // session-run-state 工厂：升真服务（§四，实现不再只是仓储形态）。
    "api/factory/session-run-state/create-session-run-state-service.ts -> @/api/service/session-run-state/impl/session-run-state.service.js",
    // vfs 工厂：装配出口对 vfs-io 端口类型的类型边（与既有 impl 边同源）。
    "api/factory/vfs/vfs-runtime-factory.ts -> @/api/service/vfs/port/vfs-io.port.js",
    // workplace 工厂：产出逐方法转调的服务实例（R4 扩成员后不再直出管理器）。
    "api/factory/workplace/create-workplace-service.ts -> @/api/service/workplace/impl/workplace.service.js",
    // prompt 编排装配出口（§二 R6/R7 下沉 + R15 读口的工厂侧挂载槽）：mount-prompt-orchestration
    // 装配 PromptService 门面（mountOrchestration 编排挂载），宿主切片的 4 条都是端口类型边。
    "api/factory/tokenizer/mount-prompt-orchestration.ts -> @/api/service/prompt/impl/prompt.service.js",
    "api/factory/tokenizer/mount-prompt-orchestration.ts -> @/api/service/persistent-state/port/persistent-state.port.js",
    "api/factory/tokenizer/mount-prompt-orchestration.ts -> @/api/service/agent/port/agent-registry.port.js",
    "api/factory/tokenizer/mount-prompt-orchestration.ts -> @/api/service/chat/port/runtime-slice.port.js",
    "api/factory/tokenizer/mount-prompt-orchestration.ts -> @/api/service/provider/port/provider-model.port.js",
    // —— internal/bootstrap → api/factory（启动/装配线保留的边）——
    // 偏好管理器装配件（原 api/factory/persistent-preferences 同文件入口，归位
    // internal/bootstrap）：构造 PersistentPreferencesManager 仍取 kkv 工厂；
    // novel-master-bootstrap 改经装配件取偏好，对偏好工厂的直接边随迁消失。
    // seed-builtin-skills 的技能工厂边已消失（改直构 SkillsManager，service-rules §4.2）。
    "internal/bootstrap/create-persistent-preferences-manager.ts -> @/api/factory/kkv/create-kkv-service.js",
]);

/** ② 的边收集：internal 全树与 api/factory 装配树扫 api/service、api/factory 引用；
 * 装配账本（factory→service、bootstrap→factory）放行并单独回报（供失效核对），
 * api/factory 组织内互引不记账直接放行。 */
function collectApiFaceEdges(rootDir: string, allowed: Set<string> = ASSEMBLY_FACES_ALLOWED): { violations: Violation[]; whitelisted: { key: string; line: number }[]; dangling: number } {
    const violations: Violation[] = [];
    const whitelisted: { key: string; line: number }[] = [];
    let dangling = 0;
    const files = [...walkTsFiles(join(rootDir, "internal")), ...walkTsFiles(join(rootDir, "api/factory"))];
    for (const file of files) {
        const rel = relPosix(rootDir, file);
        for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
            if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) {
                dangling += 1;
                continue;
            }
            const targetRel = relPosix(rootDir, target);
            if (!isApiFaceTarget(targetRel)) continue;
            const key = `${rel} -> ${spec}`;
            if (rel.startsWith("api/factory/") && targetRel.startsWith("api/factory/")) continue;
            if ((rel.startsWith("api/factory/") || rel.startsWith("internal/bootstrap/")) && allowed.has(key)) {
                whitelisted.push({ key, line });
            } else {
                violations.push({ key, rule: `R1②: ${rel.split("/").slice(0, 2).join("/")} → api 声明面`, line });
            }
        }
    }
    return { violations, whitelisted, dangling };
}

/** 通用 import 边收集：按来源树过滤 + 逐条判定（规则①②③共用）。 */
function collectImportEdgeViolations(rootDir: string, sourceTrees: string[], judge: (sourceRel: string, targetRel: string) => string | null): { violations: Violation[]; dangling: number } {
    const violations: Violation[] = [];
    let dangling = 0;
    for (const file of walkTsFiles(rootDir)) {
        const rel = relPosix(rootDir, file);
        if (!sourceTrees.some((t) => rel.startsWith(t))) continue;
        for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
            if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) {
                dangling += 1;
                continue;
            }
            const rule = judge(rel, relPosix(rootDir, target));
            if (rule != null) violations.push({ key: `${rel} -> ${spec}`, rule, line });
        }
    }
    return { violations, dangling };
}

// —— ① api/service 不同域互引（绝对规则：阶段二起零互引，无账本） ——

function judgeCrossDomainServiceImport(sourceRel: string, targetRel: string): string | null {
    const srcDomain = sourceRel.match(/^api\/service\/([^/]+)/)?.[1];
    const dstDomain = targetRel.match(/^api\/service\/([^/]+)/)?.[1];
    if (srcDomain == null || dstDomain == null || srcDomain === dstDomain) return null;
    return `R1①: api/service 跨域互引 ${srcDomain} → ${dstDomain}`;
}

// —— ③ 仓储禁引管理器/服务 ——

function judgeRepoDownwardImport(sourceRel: string, targetRel: string): string | null {
    if (!sourceRel.startsWith("internal/domain/repo/")) return null;
    if (targetRel.startsWith("internal/domain/manager/")) return "R1③: 仓储 → 管理器";
    if (targetRel.startsWith("api/service/")) return "R1③: 仓储 → 服务";
    return null;
}

const REPO_DOWNWARD_DEBT = new Map<string, string>([
    // 与 domain-layer-direction.test.ts 的 MIGRATION_DEBT 同一条债的两处记账：
    // 阶段二收口（2026-12-08）：persistent-state 复用 SavedModelUuid.isFormat 的那笔 repo→manager
    // 账随「指针格式校验下沉 model/provider/saved-model-id-format」清偿删除；本表保空后，
    // 仓储任何对管理器/服务的 import 都是账外即红（绝对化）。
]);

// —— ④ 服务实现调另一服务（编译器版） ——

/** 服务形态声明：api/service/<域>/port/ 下 *.port.ts 的接口、impl/*.service.ts 的类（结构②③布局同口径）。 */
function isServiceFormDecl(targetRel: string, decl: ts.Declaration): boolean {
    const m = targetRel.match(/^api\/service\/([^/]+)\/(.*)$/);
    if (m == null) return false;
    if (m[2].startsWith("port/") && m[2].endsWith(".port.ts")) {
        if (!ts.isInterfaceDeclaration(decl)) return false;
        // port 文件里的依赖/选项载体（spec §2.2 的 XxxDeps 与 XxxOptions）不是服务面：
        // 成员是工厂签名与回调、没有实例语义，调用 `deps.vfs()` / `options.onRunFailed()`
        // 不构成「服务调服务」。服务端口面 = 名字不带这两后缀的 port 接口。
        const name = decl.name?.text ?? "";
        return !/(?:Deps|Options)$/.test(name);
    }
    if (m[2].startsWith("impl/") && targetRel.endsWith(".service.ts")) return ts.isClassDeclaration(decl);
    return false;
}

/** 收集服务实现对另一服务的调用：键 `<文件> -> <服务类型>.<成员> ×<次数>`。 */
function collectServiceToServiceCalls(rootDir: string, options: ts.CompilerOptions): { keys: Map<string, number>; detail: string[] } {
    const implFiles = walkTsFiles(join(rootDir, "api/service"))
        .filter((f) => f.endsWith(".service.ts") && relPosix(rootDir, f).includes("/impl/"));
    const program = ts.createProgram({ rootNames: implFiles, options });
    const checker = program.getTypeChecker();
    const lines = new Map<string, string[]>();
    for (const sf of program.getSourceFiles()) {
        const rel = relPosix(rootDir, sf.fileName);
        if (!rel.startsWith("api/service/") || !rel.endsWith(".service.ts") || !rel.includes("/impl/")) continue;
        // 本文件类 implements 的端口接口名：门面对自身沉没实现（裁定五）的转调经端口类型
        // 字段（裁决 4 实现类引用清零后字段只能标端口），`this.manager.listBySession()` 的
        // 接收者类型 = 自身端口——调的是自己服务的实现，不是「另一服务」，放行。
        const selfPortNames = new Set<string>();
        const collectSelfPorts = (node: ts.Node): void => {
            if (ts.isClassDeclaration(node)) {
                for (const heritage of node.heritageClauses ?? []) {
                    if (heritage.token !== ts.SyntaxKind.ImplementsKeyword) continue;
                    for (const typeExpr of heritage.types) {
                        const name = checker.getTypeAtLocation(typeExpr).symbol?.getName() ?? typeExpr.expression.getText(sf);
                        selfPortNames.add(name);
                    }
                }
            }
            ts.forEachChild(node, collectSelfPorts);
        };
        collectSelfPorts(sf);
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
                const receiver = node.expression.expression;
                if (receiver.kind !== ts.SyntaxKind.ThisKeyword && receiver.kind !== ts.SyntaxKind.SuperKeyword) {
                    const type = checker.getTypeAtLocation(receiver);
                    for (const part of type.isUnion() ? type.types : [type]) {
                        const sym = part.symbol ?? part.aliasSymbol;
                        const decls = sym?.declarations ?? [];
                        if (decls.length === 0) continue;
                        const declRels = decls.map((d) => relPosix(rootDir, d.getSourceFile().fileName));
                        if (declRels.every((f) => f === rel)) continue; // 文件内自用（自类/本地类型）
                        if (selfPortNames.has(sym.getName())) continue; // 自身端口字段（门面 → 自家沉没实现）
                        if (!decls.some((d, i) => isServiceFormDecl(declRels[i], d))) continue; // 非服务形态（仓储/管理器/窄结构）
                        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
                        const key = `${rel} -> ${sym.getName()}.${node.expression.name.getText(sf)}`;
                        lines.set(key, [...lines.get(key) ?? [], `${rel}:${line + 1}（decl=${declRels.join(",")}）`]);
                        break;
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    const keys = new Map<string, number>();
    const detail: string[] = [];
    for (const [key, ls] of lines) {
        keys.set(`${key} ×${ls.length}`, ls.length);
        detail.push(`${key} ×${ls.length}｜${ls.join("；")}`);
    }
    return { keys, detail };
}

function realProgramOptions(): ts.CompilerOptions {
    const cfg = ts.readConfigFile(join(CORE_ROOT, "tsconfig.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, CORE_ROOT);
    return parsed.options;
}

let cachedServiceCallScan: { keys: Map<string, number>; detail: string[] } | null = null;
function scanRealServiceCalls(): { keys: Map<string, number>; detail: string[] } {
    if (cachedServiceCallScan == null) cachedServiceCallScan = collectServiceToServiceCalls(SRC_ROOT, realProgramOptions());
    return cachedServiceCallScan;
}

const SERVICE_CALL_DEBT = new Map<string, string>([
    // 阶段二清偿记录（2026-12-08）：run-agent-turn→AgentRegistryService.list、
    // provider-model→ProviderService.get、vfs-io→角色卡/批量/zip 三子服务共 11 键
    // 随裁定五下沉清偿——AgentRegistry/Provider 实现整体沉管理器（门面按
    // SearchConfigStore 先例消失，结构满足端口）、三子服务搬 manager/vfs（*Manager），
    // 服务方法体现在只剩管理器调用。
    // service-rules（2026-12-10）§七：原 2 键清偿——run-agent-turn→
    // AgentRegistryService.list ×2 随 AgentTurnDeps 重塑清偿（turn 构造器直构
    // AgentRegistryManager，不再经端口字段拉定义）；session-fs→
    // MessageRollbackService.rollbackToMessage ×1 随回滚编排进 manager 清偿。
    // 工厂端口化与对象字面量改类（§5.1/§5.4）显形的新形态，逐条人工复核入账：
    // - run-agent-turn 编排调 runner 与流登记表：实现宿主 DefaultAgentRunner /
    //   createAgentStreamRegistry 都是 manager/agent 管理器，工厂按 §5.4 只返回端口面
    //   （§四 4.1 端口化定案）——服务→管理器合法方向的端口形态，不是服务互调；
    // - default-prompt-usage 的 4 键（resolve/estimateSession/estimateText/
    //   cancelSessionCounts，复核轮确认是真实服务互调）随 PromptTokenUsage 本体
    //   归位管理器清偿（prompt-usage.service.ts → internal/domain/manager/
    //   tokenizer/prompt-usage.manager.ts，类改 PromptUsageManager）——服务→管理器
    //   合法方向，键随 decl 不再是服务形态而消失。
    ["api/service/agent/impl/run-agent-turn.service.ts -> AgentRunnerPort.run ×2", "turn 编排调 runner：实现宿主 DefaultAgentRunner 是 manager/agent 管理器，工厂按 §5.4 只返回端口面——服务→管理器合法方向的端口形态"],
    ["api/service/agent/impl/run-agent-turn.service.ts -> AgentStreamRegistryPort.register ×2", "§四 4.1 端口化定案：流登记表类型面落 agent port（createStreamRegistry 返回端口），服务登记子会话流是操作登记表（裁决②核心内部持有），非服务互调"],
    ["api/service/agent/impl/run-agent-turn.service.ts -> AgentStreamRegistryPort.unregister ×2", "同上：子会话流反注册"],
]);

// —— 夹具 ——

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-service-boundary-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

function withImportViolations(files: Record<string, string>, sourceTrees: string[], judge: (sourceRel: string, targetRel: string) => string | null): { keys: string[]; dangling: number } {
    const root = fixtureRoot(files);
    try {
        const { violations, dangling } = collectImportEdgeViolations(root, sourceTrees, judge);
        return { keys: violations.map((v) => v.key).sort(), dangling };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

/** ④ 夹具用的迷你编译选项：夹具只用本地声明类型，noLib 免 lib.d.ts 依赖。 */
const FIXTURE_PROGRAM_OPTIONS: ts.CompilerOptions = {
    noLib: true,
    skipLibCheck: true,
    types: [],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
};

describe("服务层边界守卫（服务降级阶段二目标态）", () => {
    it("①：api/service 不同域互引为零（绝对规则，阶段二存量账已清偿，无账本）", () => {
        const { violations, dangling } = collectImportEdgeViolations(SRC_ROOT, ["api/service/"], judgeCrossDomainServiceImport);
        const report = violations.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            violations.length,
            0,
            `api/service 出现跨域互引（目标态零互引，悬空 import ${dangling} 条未判）：\n${report}\n——类型落 model / 经管理器编排；装配类引用归 api/factory（见②白名单）`,
        );
    });

    it("②：internal 全树与 api/factory 对 api/service、api/factory 声明面的账外引用为零——装配边按账本逐条放行（账外即红、账内失效也红）", () => {
        const { violations, whitelisted, dangling } = collectApiFaceEdges(SRC_ROOT);
        const report = violations.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            violations.length,
            0,
            `internal 与 api/factory 出现对 api/service、api/factory 的账外引用（悬空 import ${dangling} 条未判）：\n${report}\n——domain/infra 绝对禁止；装配引用在 ASSEMBLY_FACES_ALLOWED 逐条登记`,
        );
        const actualWhitelisted = new Set(whitelisted.map((w) => w.key));
        const stale = [...ASSEMBLY_FACES_ALLOWED].filter((k) => !actualWhitelisted.has(k));
        assert.equal(
            stale.length,
            0,
            `ASSEMBLY_FACES_ALLOWED 以下条目已不再对应真实装配边，删一条少一条：\n${stale.join("\n")}`,
        );
    });

    it("③：仓储对管理器/服务的引用全部登记在 REPO_DOWNWARD_DEBT（账外为 0、账内无失效条目）", () => {
        const { violations, dangling } = collectImportEdgeViolations(SRC_ROOT, ["internal/domain/repo/"], judgeRepoDownwardImport);
        const actualKeys = violations.map((v) => v.key);
        const unexpected = violations.filter((v) => !REPO_DOWNWARD_DEBT.has(v.key));
        const stale = [...REPO_DOWNWARD_DEBT.keys()].filter((k) => !actualKeys.includes(k));
        const unexpectedReport = unexpected.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            unexpected.length,
            0,
            `仓储出现账外向下引用（悬空 import ${dangling} 条未判）：\n${unexpectedReport}\n——仓储只能被注入；确属存量的，在 REPO_DOWNWARD_DEBT 登记键并带理由`,
        );
        assert.equal(
            stale.length,
            0,
            `REPO_DOWNWARD_DEBT 以下条目已不再违规，清一项删一项（悬空 import ${dangling} 条未判）：\n${stale.join("\n")}`,
        );
    });

    it("④：服务实现对另一服务的调用全部登记在 SERVICE_CALL_DEBT（账外为 0、账内无失效条目；键带 ×次数）", () => {
        const { keys, detail } = scanRealServiceCalls();
        const actualKeys = [...keys.keys()];
        const unexpected = actualKeys.filter((k) => !SERVICE_CALL_DEBT.has(k));
        const stale = [...SERVICE_CALL_DEBT.keys()].filter((k) => !keys.has(k));
        const unexpectedReport = unexpected
            .map((k) => detail.filter((d) => d.startsWith(`${k} ×`)).join("；") || k)
            .join("\n");
        assert.equal(
            unexpected.length,
            0,
            `服务实现出现账外服务调服务（${actualKeys.length} 个键）：\n${unexpectedReport}\n——「另一服务」= port/*.port.ts 接口（XxxDeps/XxxOptions 载体除外，spec §2.2）/ impl 类（this 自调用、文件内本地窄结构与自身端口字段转调不算，SessionKkvService 归位 repo port 后按仓储读口放行）；确属存量的，在 SERVICE_CALL_DEBT 登记键并带理由`,
        );
        assert.equal(
            stale.length,
            0,
            `SERVICE_CALL_DEBT 以下条目已不再违规（或调用次数变了），清一项删一项：\n${stale.join("\n")}`,
        );
    });
});

describe("守卫有牙（夹具）", () => {
    it("①：api/service 跨域 import 被报出；同域与 internal 来源放行", () => {
        const { keys } = withImportViolations(
            {
                "api/service/alpha/port.ts": "export const A = 1;",
                "api/service/beta/port.ts": "export const B = 1;",
                "api/service/alpha/impl/alpha.service.ts": `import { A } from "./port.js";\nimport type { B } from "@/api/service/beta/port.js";\nimport { M } from "@/internal/domain/model/x/y.js";`,
                "internal/domain/model/x/y.ts": "export const M = 1;",
            },
            ["api/service/"],
            judgeCrossDomainServiceImport,
        );
        assert.deepEqual(keys, ["api/service/alpha/impl/alpha.service.ts -> @/api/service/beta/port.js"]);
    });

    it("②：internal 全树引 api/service、api/factory 被报出；api/factory→api/service 账本边与 internal/bootstrap→api/factory 登记边放行、组织内互引放行，账本外引用与 manager 的 api/factory 引用都抓出", () => {
        const fixtureAllowed = new Set([
            "api/factory/ta/a.factory.ts -> @/api/service/foo/allowed.js",
            "internal/bootstrap/tg/boot.ts -> @/api/factory/ta/a.factory.js",
        ]);
        const { violations, whitelisted } = collectApiFaceEdges(
            fixtureRoot({
                "api/factory/ta/a.factory.ts": `import { A } from "@/api/service/foo/allowed.js";\nimport { S } from "@/api/service/foo/s.js";\nimport { G } from "@/api/factory/tb/b.factory.js";\nimport { M } from "@/internal/domain/model/x/y.js";`,
                "api/factory/tb/b.factory.ts": "export const G = 1;",
                "internal/bootstrap/tg/boot.ts": `import { G } from "@/api/factory/ta/a.factory.js";\nimport { X } from "@/api/factory/tb/extra.factory.js";`,
                "api/factory/tb/extra.factory.ts": "export const X = 1;",
                "internal/domain/manager/tb/b.manager.ts": `import { S } from "@/api/service/foo/s.js";\nimport { F } from "@/api/factory/index.js";`,
                "internal/domain/repo/tc/c.repository.ts": `import { S } from "@/api/service/foo/s.js";`,
                "internal/domain/component/td/d.ts": `import { S } from "@/api/service/foo/s.js";`,
                "internal/domain/model/te/e.ts": `import { S } from "@/api/service/foo/s.js";`,
                "internal/infra/tf/f.ts": `import { S } from "@/api/service/foo/s.js";`,
                "api/service/foo/allowed.ts": "export const A = 1;",
                "api/service/foo/s.ts": "export const S = 1;",
                "api/factory/index.ts": "export const F = 1;",
                "internal/domain/model/x/y.ts": "export const M = 1;",
            }),
            fixtureAllowed,
        );
        assert.deepEqual(
            whitelisted.map((w) => w.key).sort(),
            [
                "api/factory/ta/a.factory.ts -> @/api/service/foo/allowed.js",
                "internal/bootstrap/tg/boot.ts -> @/api/factory/ta/a.factory.js",
            ],
            "白名单内的装配边放行并回报",
        );
        assert.deepEqual(
            violations.map((v) => v.key).sort(),
            [
                "api/factory/ta/a.factory.ts -> @/api/service/foo/s.js",
                "internal/bootstrap/tg/boot.ts -> @/api/factory/tb/extra.factory.js",
                "internal/domain/component/td/d.ts -> @/api/service/foo/s.js",
                "internal/domain/manager/tb/b.manager.ts -> @/api/factory/index.js",
                "internal/domain/manager/tb/b.manager.ts -> @/api/service/foo/s.js",
                "internal/domain/model/te/e.ts -> @/api/service/foo/s.js",
                "internal/domain/repo/tc/c.repository.ts -> @/api/service/foo/s.js",
                "internal/infra/tf/f.ts -> @/api/service/foo/s.js",
            ],
            "账本外的工厂引用与启动加载引用、domain 四层与 infra 的引用（含 api/factory）都要被抓出；api/factory 组织内互引放行",
        );
    });

    it("③：仓储引管理器/服务被报出；同域 port 放行", () => {
        const { keys } = withImportViolations(
            {
                "internal/domain/repo/ta/impl/a.repository.ts": `import { M } from "@/internal/domain/manager/tm/m.manager.js";\nimport { S } from "@/api/service/foo/s.js";\nimport { P } from "../port/a.port.js";`,
                "internal/domain/repo/ta/port/a.port.ts": "export const P = 1;",
                "internal/domain/manager/tm/m.manager.ts": "export const M = 1;",
                "api/service/foo/s.ts": "export const S = 1;",
            },
            ["internal/domain/repo/"],
            judgeRepoDownwardImport,
        );
        assert.deepEqual(keys.sort(), [
            "internal/domain/repo/ta/impl/a.repository.ts -> @/api/service/foo/s.js",
            "internal/domain/repo/ta/impl/a.repository.ts -> @/internal/domain/manager/tm/m.manager.js",
        ]);
    });

    it("④：服务实现调另一服务（port 接口 / impl 类，跨域与同域都算）被报出；仓储读口、this 自调用、文件内窄结构、自身端口转调（门面→自家沉没实现）与 Deps/Options 载体放行", () => {
        const root = fixtureRoot({
            "api/service/beta/port/beta.port.ts": "export interface BService { hello(): string }",
            "api/service/alpha/port/alpha.port.ts": `export interface AlphaHelper { ping(): string }
export interface AlphaDeps { ping(): string }
export interface AlphaOptions { onPing(): void }
export interface AlphaSelf { ping(): string }`,
            "internal/domain/repo/r/port/r.port.ts": "export interface RRepo { get(): number }",
            "api/service/alpha/impl/a.service.ts": `import type { BService } from "../../beta/port/beta.port.js";
import type { AlphaHelper, AlphaDeps, AlphaOptions, AlphaSelf } from "../port/alpha.port.js";
import type { RRepo } from "../../../internal/domain/repo/r/port/r.port.js";

interface NarrowDeps { hello(): string }

export class AService implements AlphaSelf {
    constructor(private readonly cross: BService, private readonly same: AlphaHelper, private readonly repo: RRepo, private readonly narrow: NarrowDeps, private readonly selfManager: AlphaSelf, private readonly deps: AlphaDeps, private readonly options: AlphaOptions) {}
    go(): void {
        this.cross.hello();
        this.same.ping();
        this.repo.get();
        this.narrow.hello();
        this.self();
        this.selfManager.ping();
        this.deps.ping();
        this.options.onPing();
    }
    ping(): void {}
    self(): void {}
}`,
        });
        try {
            const { keys, detail } = collectServiceToServiceCalls(root, FIXTURE_PROGRAM_OPTIONS);
            assert.deepEqual(
                [...keys.keys()].sort(),
                [
                    "api/service/alpha/impl/a.service.ts -> AlphaHelper.ping ×1",
                    "api/service/alpha/impl/a.service.ts -> BService.hello ×1",
                ],
                "同域与跨域的另一服务调用都要被抓出",
            );
            assert.equal(detail.some((d) => d.includes("BService.hello")), true, "明细带行号定位");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
