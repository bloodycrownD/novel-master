/**
 * hygiene 三合一规则（spec §3.3）：check-inline + check-methods + find-fake-exports 合并为单一规则，
 * 判定全部吃 symbol-index（spec §3.2 八值 form），不再按形态各自开一套计数。
 * 旧名映射：DEAD_LOCAL/DEAD_METHOD/DEPRECATED_DEAD→DEAD（deprecated 只进 note，删除旧 methods
 * 「deprecated 优先于一切」分支——已证误报源）；INLINE_LOCAL/INLINE_METHOD→INLINE_CANDIDATE；
 * PASS_THROUGH_METHOD→PASS_THROUGH；fake-exports 正向 KEEP→KEEP_PUBLIC；AMBIGUOUS_METHOD→AMBIGUOUS。
 * 每行 Finding 附 face（private / class-public / exported）、form 与 note（并入 detail 列）。
 *
 * 求值顺序（spec §3.3 钉死）：同名多定义 → AMBIGUOUS 短路一切（driver-system 拍板形态例外：
 * 驱动登记表常量族 / 登记表转手绑定 / 端口契约成员在同名多定义上不按符号入账；契约钉名成员
 * ——对象形态的端口契约成员——整族不按符号入账；缓存类成员（分词器缓存对象化拍板，方法体
 * 逐字保留）与「确保就绪」生命周期名成员（D.2 拍板 ParentDirs 的 ensure 方法名，跨容器同形
 * 是拍板名与领域惯用的机械结果）撞名不按符号入账，登记表行只会 new 类的行体（object-wiring
 * 红线「行体只能是 () => new 类()」，行值经字符串键消费、按名计数不可见）撞名不按符号入账，
 * 仓储类成员（SQL 载体）与 @Transactional 接缝成员（D.1-3
 * `<名>InTransaction` 形态）撞名落回引用计数）→ object-binding
 * 存活让位 → PASS_THROUGH 形态判定（两旧版判据并集：inline 的对象字面量实参分支覆盖 methods 的
 * this/super callee 分支——无 callee 形态限制是超集；@Transactional 事务接缝豁免——D.1 第 3 条
 * InTransaction 委托 Via）→ 引用计数分支（0/1/多）→ keep 指令裁决
 * （keep-local 现行语义 = 单点引用且 >20 行；keep-public 不再限容器成员面；keep 指令是拍板
 * 记录，命中即不按符号入账——无指令的同类形态照旧 DEAD/INLINE_CANDIDATE/PASS_THROUGH；
 * 同名多定义分支同样认 keep-public——撞名在第①步短路、走不到④，指令在分支入口先行裁决，
 * keep-local 与无指令的撞名照旧 AMBIGUOUS）。
 *
 * 阻断矩阵（编码为 blocking 布尔，mode 由 cli 层传入）：AMBIGUOUS / KEEP_* 恒不阻断；
 * private 与 class-public 的 DEAD / INLINE_CANDIDATE / PASS_THROUGH 任何模式阻断（旧 inline+methods
 * 白名单）；exported 的 FAKE_PUBLIC / DEAD / TEST_ONLY / INLINE_CANDIDATE 仅 changed/all/strict 阻断
 * （旧 check-style 的 fakeTargets 口径）。
 *
 * face 判定：private（私有顶层/嵌套函数、private class 方法、未导出 namespace 成员）用 localRefs
 * （同文件计数）；class-public（公有 class 方法）与 exported（顶层导出、namespace 导出成员、
 * object 容器全部成员——工厂返回对象/数组元素对象走 globalRefs 保守归因，见 faceOf 注释）
 * 用 globalRefs（prod/test 分桶）。
 *
 * 审计口径树：仅审计 packages/ 或 apps/ 前缀下的定义。引用模型（import 感知、prod-test 分桶、
 * 成员归因）以 packages+apps 工作区为界校准，树外定义的跨文件消费结构性不可见，审计必然误报
 * （旧 fake-exports 实践中也只在 packages 目标上跑）；private 面虽是同文件计数，为口径一致同收树内。
 *
 * 引用面恒全仓（hygieneUnits = packages+apps 全量 ∪ 扫描面），--changed / --range 的行过滤只作用于
 * 报出（isAdded），不影响计数本身——Step 5 验收项「--changed 行过滤 + 引用面恒全仓语义保形」。
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { lineOf, parseSource, toPosix, walk } from "../lib/core.js";
import { keepDirectiveOf, type KeepDirective } from "../lib/directives.js";
import type { AddedLinePredicate } from "../lib/git.js";
import type { Finding, HygieneFace } from "../lib/report.js";
import type { ScanEntry } from "./signatures.js";
import { buildSymbolIndex, type SymbolBinding, type SymbolIndex, type SymbolInfo, type SymbolUnit } from "../lib/symbols.js";

export type HygieneMode = "changed" | "all" | "paths" | "strict";

export interface HygieneScanContext {
    /** 扫描面（与 signatures 同构；file 仓根相对 posix 或绝对，text null=磁盘）。 */
    entries: readonly ScanEntry[];
    /** 引用面恒全仓：packages+apps 全量 ∪ 扫描面（file 仓根相对 posix，text 必有）。 */
    units: readonly SymbolUnit[];
    /** (file, line) => 是否该 diff/模式的新增行；false 的行不报。 */
    isAdded: AddedLinePredicate;
    mode: HygieneMode;
    /** public snapshot allowlist 目录（CLI 层传 <repoRoot>/packages/core/test/package-exports/snapshots）。 */
    snapshotDir?: string;
}

/**
 * 引用面构造：packages+apps 全量走盘（prod/test 分桶与成员归因的口径树）∪ 扫描面 overlay
 * （--range 的 blob 覆盖磁盘文本）。目录缺失静默跳过（测试夹具仓常无 packages/apps）。
 */
export function hygieneUnits(entries: readonly ScanEntry[]): SymbolUnit[] {
    const byFile = new Map<string, string>();
    for (const root of ["packages", "apps"]) {
        const absolute = path.resolve(process.cwd(), root);
        if (!fs.existsSync(absolute)) continue;
        for (const file of walk(absolute)) byFile.set(toPosix(file), fs.readFileSync(file, "utf8"));
    }
    for (const entry of entries) {
        const absolute = path.resolve(process.cwd(), entry.file);
        byFile.set(toPosix(absolute), entry.text ?? fs.readFileSync(absolute, "utf8"));
    }
    return [...byFile].map(([file, text]) => ({ file, text }));
}

/** 扫描一批符号：引用面 index + 扫描面锚点表，逐符号裁决，按 location 再按 verdict 排序（与 signatures 同口径）。 */
export function scanHygiene(ctx: HygieneScanContext): Finding[] {
    const scanSet = new Set(ctx.entries.map((entry) => toPosix(entry.file)));
    const index = buildSymbolIndex(ctx.units, { snapshotDir: ctx.snapshotDir });
    const anchors = buildDeclAnchors(ctx.entries);
    const driverRegistries = driverRegistryNames(ctx.units);
    const portMembers = portMemberIndex(ctx.units);
    const contracts = contractShapesOf(ctx.units);
    const exitRefs = driverExitTreeRefIndex(ctx.units);
    const findings: Finding[] = [];
    for (const symbol of index.symbols) {
        if (!scanSet.has(symbol.file) || !inModeledTree(symbol.file)) continue;
        const finding = judgeSymbol(symbol, index, anchors, scanSet, ctx.mode, driverRegistries, portMembers, contracts, exitRefs);
        if (finding != null && ctx.isAdded(finding.file, finding.line)) findings.push(finding);
    }
    findings.sort((a, b) => locationKey(a).localeCompare(locationKey(b)) || a.verdict.localeCompare(b.verdict));
    return findings;
}

function locationKey(finding: Finding): string {
    return `${finding.file}:${finding.line}`;
}

// ---------- 声明锚点 ----------

interface DeclAnchor {
    /** 函数体节点（var-fn/object-arrow 为 initializer；绑定与容器对象为 null）。 */
    fnNode: ts.Node | null;
    declNode: ts.Node;
    isStatic: boolean;
    /** 函数节点行跨度（keep-local >20 行门槛）；无函数体为 0。 */
    lines: number;
}

function parseText(file: string, text: string): ts.SourceFile {
    return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function memberNameText(name: ts.Node): string | null {
    return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name) ? name.text : null;
}

function hasStaticModifier(node: ts.Node): boolean {
    return (ts.getCombinedModifierFlags(node as unknown as ts.Declaration) & ts.ModifierFlags.Static) !== 0;
}

/**
 * 扫描面的声明节点锚点：(file, name, line) → 节点。symbol-index 只给 file+line+name，
 * PASS_THROUGH 形态 / keep 指令 / 行跨度需要节点——扫描面就地重解析建立锚点表（引用面文件不需要）。
 * 覆盖面与 symbol-index 的定义收集一一对应（spec §3.2）：函数声明、变量声明、方法/访问器、
 * 属性赋值、简写属性、`X.y = fn`、namespace。
 */
function recordDeclAnchor(anchors: Map<string, DeclAnchor>, sourceFile: ts.SourceFile, name: string, node: ts.Node, fnNode: ts.Node | null, isStatic = false): void {
    anchors.set(`${name}#${lineOf(sourceFile, node)}`, { fnNode, declNode: node, isStatic, lines: fnNode == null ? 0 : lineOf(sourceFile, fnNode.getEnd()) - lineOf(sourceFile, fnNode) + 1 });
}

function visitDeclNodes(node: ts.Node, anchors: Map<string, DeclAnchor>, sourceFile: ts.SourceFile): void {
    if (ts.isFunctionDeclaration(node) && node.name != null) recordDeclAnchor(anchors, sourceFile, node.name.text, node, node);
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer != null) {
        const init = node.initializer;
        recordDeclAnchor(anchors, sourceFile, node.name.text, node, ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? init : null);
    } else if (ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
        const name = memberNameText(node.name);
        if (name != null) recordDeclAnchor(anchors, sourceFile, name, node, node, hasStaticModifier(node));
    } else if (ts.isPropertyAssignment(node)) {
        const name = memberNameText(node.name);
        if (name != null) {
            const init = node.initializer;
            recordDeclAnchor(anchors, sourceFile, name, node, ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? init : null);
        }
    } else if (ts.isShorthandPropertyAssignment(node)) recordDeclAnchor(anchors, sourceFile, node.name.text, node, null);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.name)) {
        recordDeclAnchor(anchors, sourceFile, node.left.name.text, node, ts.isArrowFunction(node.right) || ts.isFunctionExpression(node.right) ? node.right : null);
    } else if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name) && node.body != null) recordDeclAnchor(anchors, sourceFile, node.name.text, node, null);
    ts.forEachChild(node, (child) => visitDeclNodes(child, anchors, sourceFile));
}

function buildDeclAnchors(entries: readonly ScanEntry[]): Map<string, Map<string, DeclAnchor>> {
    const byFile = new Map<string, Map<string, DeclAnchor>>();
    for (const entry of entries) {
        const sourceFile = entry.text == null ? parseSource(entry.file) : parseText(entry.file, entry.text);
        const anchors = new Map<string, DeclAnchor>();
        visitDeclNodes(sourceFile, anchors, sourceFile);
        byFile.set(toPosix(entry.file), anchors);
    }
    return byFile;
}

// ---------- PASS_THROUGH 形态（旧 check-inline 判据原样移植） ----------

/** 函数体是「单 return 调用 / new」或表达式体时返回该调用；否则 null（旧 passThroughCall 同口径）。 */
function passThroughCall(node: ts.Node): ts.CallExpression | ts.NewExpression | null {
    const fn = node as ts.FunctionLikeDeclaration;
    if (fn.body == null) return null;
    if (!ts.isBlock(fn.body)) return ts.isCallExpression(fn.body) || ts.isNewExpression(fn.body) ? fn.body : null;
    if (fn.body.statements.length !== 1) return null;
    const statement = fn.body.statements[0];
    if (!ts.isReturnStatement(statement) || statement.expression == null) return null;
    return ts.isCallExpression(statement.expression) || ts.isNewExpression(statement.expression) ? statement.expression : null;
}

/** 实参由该形参派生（两旧版判据并集，原样移植）：identifier 直传 / 包裹解包 / 形参方法调用 / String·Number·Boolean 转换 / 对象字面量逐属性派生。 */
function isParamDerived(arg: ts.Expression, paramName: string): boolean {
    if (ts.isIdentifier(arg)) return arg.text === paramName;
    if (ts.isParenthesizedExpression(arg) || ts.isAsExpression(arg) || ts.isSatisfiesExpression(arg) || ts.isNonNullExpression(arg)) return isParamDerived(arg.expression, paramName);
    if (ts.isCallExpression(arg)) {
        if (ts.isPropertyAccessExpression(arg.expression) && ts.isIdentifier(arg.expression.expression) && arg.expression.expression.text === paramName) return true;
        if (ts.isIdentifier(arg.expression) && ["String", "Number", "Boolean"].includes(arg.expression.text)) return true;
    }
    // 对象字面量包裹（旧 inline 版）：`new Impl({conn})` / `f({conn, opts})` —— 每个属性值都必须由该参数派生；
    // 有一处不是（如 `{conn, extra: other}` 或 spread `...deps(x)`）就判「不是纯转发」，避免把真组装误报。
    if (ts.isObjectLiteralExpression(arg)) {
        if (arg.properties.length === 0) return false;
        return arg.properties.every((prop) => {
            if (ts.isShorthandPropertyAssignment(prop)) return prop.name.text === paramName;
            if (ts.isPropertyAssignment(prop)) return isParamDerived(prop.initializer, paramName);
            return false;
        });
    }
    return false;
}

/** 两旧版判据并集：形参全为普通 identifier（无默认值、无 rest）且实参等长、全部形参派生。 */
function isPassThroughShape(fnNode: ts.Node): boolean {
    const fn = fnNode as ts.FunctionLikeDeclaration;
    const call = passThroughCall(fnNode);
    if (call == null) return false;
    const paramNames: string[] = [];
    for (const param of fn.parameters) {
        if (!ts.isIdentifier(param.name) || param.initializer != null || param.dotDotDotToken != null) return false;
        paramNames.push(param.name.text);
    }
    const args = call.arguments ?? [];
    return args.length === paramNames.length && args.every((arg, index) => isParamDerived(arg, paramNames[index]));
}

// ---------- 拍板形态识别（docs/Iterations/object-wiring/spec.md） ----------
// 对象装配方案钉死、nm-style 旧判定不认识的三种形态：取值属性一行取件（「取值属性只许取件」）、
// 登记表行只会 new 类（「行体只能是 () => new 类()」）、服务逐方法转调与现造工厂（「服务实现类
// 变成逐方法转调…的薄类」「带数据参数、每次调用现造的对象不算依赖，照旧在方法里 new」）。
// 这四种形态在规则层豁免薄包装/内联裁决；形参派生判据复用 isParamDerived，换一种写法仍会被抓到。

/** 取件口名字集（spec「取件口」表）：CoreContainer / CoreServices / Container。 */
const PICKER_NAMES = new Set(["CoreContainer", "CoreServices", "Container"]);

/** 函数体的单表达式视图：表达式体原样；块体恰一条 return / 表达式语句时返回其表达式。 */
function singleBodyExpression(node: ts.Node): ts.Expression | null {
    const fn = node as ts.FunctionLikeDeclaration;
    if (fn.body == null) return null;
    if (!ts.isBlock(fn.body)) return fn.body;
    if (fn.body.statements.length !== 1) return null;
    const statement = fn.body.statements[0];
    if (ts.isReturnStatement(statement)) return statement.expression ?? null;
    if (ts.isExpressionStatement(statement)) return statement.expression;
    return null;
}

function plainParamsOf(fnNode: ts.Node): string[] | null {
    const names: string[] = [];
    for (const param of (fnNode as ts.FunctionLikeDeclaration).parameters) {
        if (!ts.isIdentifier(param.name) || param.initializer != null || param.dotDotDotToken != null) return null;
        names.push(param.name.text);
    }
    return names;
}

/** 取值属性只许取件：get 访问器体恰为 `return <取件口>.get("行名");`。 */
function isPickerGetter(fnNode: ts.Node): boolean {
    if (!ts.isGetAccessorDeclaration(fnNode)) return false;
    const expression = singleBodyExpression(fnNode);
    if (expression == null || !ts.isCallExpression(expression)) return false;
    const callee = expression.expression;
    if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression) || !PICKER_NAMES.has(callee.expression.text) || callee.name.text !== "get") return false;
    return expression.arguments.length === 1 && ts.isStringLiteral(expression.arguments[0]);
}

/** 登记表行只会 new 类：对象容器的零参行体恰为 `new 类()`（行值经字符串键消费，按名计数不可见）。
 *  new 实参必须为零——带实参的 `() => new AppError(...)` 是延迟构造的错误工厂行，不在行表拍板
 *  形态（「行体只能是 () => new 类()」）内。 */
function isRegistryRowFactory(fnNode: ts.Node): boolean {
    if (!ts.isArrowFunction(fnNode) && !ts.isFunctionExpression(fnNode)) return false;
    if ((fnNode as ts.ArrowFunction).parameters.length !== 0) return false;
    const expression = singleBodyExpression(fnNode);
    return expression != null && ts.isNewExpression(expression) && (expression.arguments ?? []).length === 0;
}

/** 跨对象接收者：this.<成员>（本类之外的对象）、取件口/工厂调用链，或已知命名容器裸名（组件层
 *  容器/静态类名——object-wiring 拍板「逻辑本体逐字搬到 Component…无状态类或静态方法」后，
 *  转调目标就是这类裸容器名）；裸 `this` 与非容器裸名不算——同类内转发与本地函数转发仍是薄包装。 */
function isCrossObjectReceiver(receiver: ts.Expression, containerNames: ReadonlySet<string>): boolean {
    if (ts.isPropertyAccessExpression(receiver)) return receiver.expression.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(receiver.expression) && containerNames.has(receiver.expression.text));
    if (ts.isCallExpression(receiver) || ts.isNewExpression(receiver)) return true;
    return ts.isIdentifier(receiver) && containerNames.has(receiver.text);
}

/** 容器零参取件实参：`Container.fetch()` 形态（零参、接收者是已知命名容器）——方法体先取件再转调的取件腿（依赖经取值属性取的拍板写法），与形参派生同列。带参即有加工，不算。 */
function isContainerFetchCall(arg: ts.Expression, containerNames: ReadonlySet<string>): boolean {
    if (!ts.isCallExpression(arg) || arg.arguments.length !== 0) return false;
    const callee = arg.expression;
    return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && containerNames.has(callee.expression.text);
}

/** 服务逐方法转调：体恰一条对「另一对象成员」的调用（含 void 转发语句），实参由形参派生 / 容器零参取件。
 *  取件实参（依赖经取值属性取的拍板写法，D.1 第 3 条「取件再委托、实参允许夹取件口」同源）不进
 *  等长比对——滤掉后其余实参与形参逐一对应，丢一个形参的薄包装照样对不上、照报。
 *  转调对象成员的接收者是成员/静态容器裸名，但**本容器自己**不算（同类内转发仍是薄包装，
 *  与裸 `this` 同理）。 */
function isPerMethodDelegation(fnNode: ts.Node, containerNames: ReadonlySet<string>, ownerContainerName: string | null): boolean {
    const expression = singleBodyExpression(fnNode);
    if (expression == null || !ts.isCallExpression(expression)) return false;
    const callee = expression.expression;
    if (!ts.isPropertyAccessExpression(callee)) return false;
    if (ownerContainerName != null && ts.isIdentifier(callee.expression) && callee.expression.text === ownerContainerName) return false;
    if (!isCrossObjectReceiver(callee.expression, containerNames)) return false;
    const paramNames = plainParamsOf(fnNode);
    if (paramNames == null) return false;
    const args = expression.arguments.filter((arg) => !isContainerFetchCall(arg, containerNames));
    return args.length === paramNames.length && args.every((arg, index) => isParamDerived(arg, paramNames[index]));
}

/** 现造工厂：类方法体恰一条 `return new 类(...)`，零参（依赖在实参里自取）或实参由形参派生。 */
function isPerCallFactory(fnNode: ts.Node): boolean {
    if (!ts.isMethodDeclaration(fnNode)) return false;
    const expression = singleBodyExpression(fnNode);
    if (expression == null || !ts.isNewExpression(expression)) return false;
    const paramNames = plainParamsOf(fnNode);
    if (paramNames == null) return false;
    if (paramNames.length === 0) return true;
    const args = expression.arguments ?? [];
    return args.length === paramNames.length && args.every((arg, index) => isParamDerived(arg, paramNames[index]));
}

// ---------- driver-system 拍板形态识别（docs/Iterations/driver-system/spec.md） ----------
// 驱动整改钉死的三族形态：驱动登记表就是一个导出常量（§0；成员名 A.6 名字表只有一种写法），
// 服务/传输端口一个成员名多家实现（§0「一个服务端口，每家一个实现类」），依赖经取值属性从
// 登记表常量取（§0「依赖经取值属性取」+ A.3 cloudSyncStorage 行退役改走 ObjectStorageRegistry）。
// 这三族在规则层不按符号入账：登记表常量本体与其成员、把登记表常量经参数对象转手的
// object-binding、实现类上端口接口声明过的成员（同名多定义是钉名契约的结果，不是欠账）、
// 以及「return <登记表常量>.<方法>()」的取值属性，都不产出 finding；形态之外的写法照常落
// AMBIGUOUS / PASS_THROUGH / 引用计数分支（反例测试见 test/hygiene.test.mjs driver-system 段）。

/** 驱动出口文件路径（spec A.2：api/driver/<种类>.ts，仓库根相对或绝对 posix 均可）。 */
const DRIVER_EXIT_FILE = /(^|\/)api\/driver\/[^/]+\.ts$/;

/** 驱动登记表导出常量名集：api/driver/ 出口文件里 `export const X = {…}` / `export const X = {…} as const` / `export const X = createDriverRegistry(…)`（spec A.4：出口只放端口与登记入口）。 */
function driverRegistryNames(units: readonly SymbolUnit[]): ReadonlySet<string> {
    const names = new Set<string>();
    for (const entry of units) {
        if (!DRIVER_EXIT_FILE.test(toPosix(entry.file))) continue;
        const sourceFile = parseText(entry.file, entry.text);
        for (const statement of sourceFile.statements) {
            if (!ts.isVariableStatement(statement) || (ts.getCombinedModifierFlags(statement as unknown as ts.Declaration) & ts.ModifierFlags.Export) === 0) continue;
            for (const declaration of statement.declarationList.declarations) {
                if (!ts.isIdentifier(declaration.name) || declaration.initializer == null) continue;
                let init: ts.Node = declaration.initializer;
                while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isNonNullExpression(init)) init = init.expression;
                if (ts.isObjectLiteralExpression(init) || ts.isCallExpression(init)) names.add(declaration.name.text);
            }
        }
    }
    return names;
}

/** 登记表常量族：常量本体（namespace-object 顶层符号）与其 object 容器成员。
 *  豁免按「出口文件 + 名字」双锚生效——名字表只从 api/driver 文件收集，符号自己也必须住
 *  在出口文件里；仓库其它位置的同名 namespace-object 常量不是登记表，照常入账
 *  （exported 面的 DEAD / FAKE_PUBLIC 不跳过）。 */
function isDriverRegistrySymbol(symbol: SymbolInfo, driverRegistries: ReadonlySet<string>): boolean {
    if (driverRegistries.size === 0) return false;
    if (!DRIVER_EXIT_FILE.test(toPosix(symbol.file))) return false;
    if (symbol.container == null) return symbol.form === "namespace-object" && driverRegistries.has(symbol.name);
    return symbol.container.kind === "object" && driverRegistries.has(symbol.container.name);
}

/** 登记表常量经参数对象转手的 object-binding（`{ registry: TokenizerRegistry }`），同名计数不可靠的假阳性源。 */
function isRegistryBinding(symbol: SymbolInfo, index: SymbolIndex, driverRegistries: ReadonlySet<string>): boolean {
    return symbol.form === "object-binding" && driverRegistries.size > 0 && index.bindings.some((binding) => binding.member === symbol && driverRegistries.has(binding.boundName));
}

interface InterfaceShape {
    members: Set<string>;
    extendsNames: string[];
}

/** 接口声明表：接口名 → 自有成员名与 extends 基名（同名接口跨文件合并）。 */
function declaredInterfaces(units: readonly SymbolUnit[]): Map<string, InterfaceShape> {
    const table = new Map<string, InterfaceShape>();
    for (const entry of units) {
        if (!/\binterface\s+\w/.test(entry.text)) continue;
        const sourceFile = parseText(entry.file, entry.text);
        const visit = (node: ts.Node): void => {
            if (ts.isInterfaceDeclaration(node)) {
                const shape = table.get(node.name.text) ?? { members: new Set<string>(), extendsNames: [] };
                table.set(node.name.text, shape);
                for (const member of node.members) {
                    const name = member.name != null ? memberNameText(member.name) : null;
                    if (name != null) shape.members.add(name);
                }
                for (const heritage of node.heritageClauses ?? []) {
                    if (heritage.token !== ts.SyntaxKind.ExtendsKeyword) continue;
                    for (const type of heritage.types) if (ts.isIdentifier(type.expression)) shape.extendsNames.push(type.expression.text);
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sourceFile, visit);
    }
    return table;
}

/**
 * 端口契约成员表：类名 → implements 的接口（含 extends 链）声明过的成员名集，
 * 连带每个成员的 `<名>InTransaction` 事务形态名（driver-system spec D.1 第 3 条：
 * 「@Transactional <名>InTransaction(tx, …)」是端口成员 `<名>` 的钉死事务形态，公开/事务
 * 两形态并列或按第 3 条只留 InTransaction 一种——实现类上的 `<端口成员>InTransaction`
 * 与端口成员同族）。命中即「同名多定义是端口钉名契约的结果」，AMBIGUOUS 不按符号入账；
 * 类上不在任何实现接口（含事务形态名）里的同名成员照旧 AMBIGUOUS（反例测试钉住这条）。
 */
function portMemberIndex(units: readonly SymbolUnit[]): ReadonlyMap<string, ReadonlySet<string>> {
    const declared = declaredInterfaces(units);
    const resolved = new Map<string, ReadonlySet<string>>();
    const resolveOf = (name: string, trail: ReadonlySet<string>): ReadonlySet<string> => {
        const cached = resolved.get(name);
        if (cached != null) return cached;
        const shape = declared.get(name);
        const merged = new Set(shape?.members ?? []);
        if (shape != null && !trail.has(name)) {
            const next = new Set(trail);
            next.add(name);
            for (const base of shape.extendsNames) for (const member of resolveOf(base, next)) merged.add(member);
        }
        for (const member of [...merged]) merged.add(`${member}InTransaction`);
        resolved.set(name, merged);
        return merged;
    };
    for (const name of declared.keys()) resolveOf(name, new Set());
    const portMembers = new Map<string, Set<string>>();
    for (const entry of units) {
        if (!/\bclass\s+\w/.test(entry.text)) continue;
        const sourceFile = parseText(entry.file, entry.text);
        const visit = (node: ts.Node): void => {
            if (ts.isClassDeclaration(node) && node.name != null) {
                const implementsClause = node.heritageClauses?.find((heritage) => heritage.token === ts.SyntaxKind.ImplementsKeyword);
                if (implementsClause != null) {
                    const set = portMembers.get(node.name.text) ?? new Set<string>();
                    portMembers.set(node.name.text, set);
                    for (const type of implementsClause.types) {
                        if (!ts.isIdentifier(type.expression)) continue;
                        for (const member of resolveOf(type.expression.text, new Set())) set.add(member);
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sourceFile, visit);
    }
    return portMembers;
}

function isPortMember(symbol: SymbolInfo, portMembers: ReadonlyMap<string, ReadonlySet<string>>): boolean {
    if (symbol.container?.kind !== "class") return false;
    return portMembers.get(symbol.container.name)?.has(symbol.name) ?? false;
}

/** 驱动实现小包（spec A.1「每平台一个小包实现同一驱动」）：tdbc/tokenizer/cloud-sync 三类 driver 小包、sksp 四平台小包与 llm-sse-native；core 与 tdbc-conformance 不在内。 */
const DRIVER_IMPL_PACKAGE = /^packages\/(?:tdbc-driver-|tokenizer-driver-|cloud-sync-driver-|sksp-|llm-sse-native)[\w-]*\//;

/**
 * 驱动小包孪生同名（spec A.1）：同一名字在 ≥2 个驱动实现小包里都有定义（tokenizer-driver-node
 * 与 tokenizer-driver-rn 各出一份同型模块，EncodingCache/register 注入口等同名跨包是常例）。
 * 包间重复是平台孪生的钉名契约结果，按名计数不可靠的理由与端口契约成员同款——AMBIGUOUS
 * 分支不按符号入账；只挂单个驱动包、或撞名只在非驱动包之间的写法照旧入账（反例测试钉住）。
 */
function driverTwinDupCount(symbol: SymbolInfo, index: SymbolIndex, scanSet: ReadonlySet<string>): number {
    const packages = new Set<string>();
    for (const other of index.symbols) {
        if (other.name !== symbol.name || !scanSet.has(other.file)) continue;
        // 顶层只对顶层（同名多定义的顶层口径还要求 exported），成员只对成员——与 ambiguousCount 同口径。
        if (symbol.container == null ? other.container != null || !other.exported : other.container == null) continue;
        const posix = toPosix(other.file);
        if (DRIVER_IMPL_PACKAGE.test(posix)) packages.add(posix.split("/")[1] ?? posix);
    }
    return packages.size;
}

/** 取值属性从驱动登记表常量取件：get 访问器体恰为 `return <登记表常量>.<方法>();`（零参——取值属性不收参，带参即有加工）。 */
function isRegistryFetchGetter(fnNode: ts.Node, driverRegistries: ReadonlySet<string>): boolean {
    if (!ts.isGetAccessorDeclaration(fnNode)) return false;
    const expression = singleBodyExpression(fnNode);
    if (expression == null || !ts.isCallExpression(expression)) return false;
    const callee = expression.expression;
    if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression) || !driverRegistries.has(callee.expression.text)) return false;
    return expression.arguments.length === 0;
}

// ---------- driver-system 拍板形态识别·契约钉名成员（对象形态端口契约成员） ----------
// spec §0「一个服务端口，每家一个实现」的对象实现形态：端口实现不只 «class X implements P»
// 一种——工厂返回的对象字面量（create(): P => ({…})）与装配条目对象（install({…})）是同一
// 契约的对象形态实现，成员名由契约钉死（runtime.vfsIo / 探针 setPollingEnabled / 桥的
// 四函数 / ExternalTool.run / McpConnectionManager.connect 这类）。类形态端口成员的豁免见
// isPortMember（仅同名多定义——类接收者可静态归因，引用计数仍可靠）；对象形态成员的引用
// 归因按属性名命中全部同名成员（faceOf 注释的保守口径），契约名（run / append / push 这类
// 高频动词）上的 AMBIGUOUS 与引用计数 verdict 全是契约噪音——整族不按符号入账。
// 钉名锚：对象字面量处于契约位（返回类型注解 / 变量注解 / as·satisfies 注解给出契约名，
// 别名链跟随；调用实参位的参数契约跨文件句法不可达，退一档用「成员名被任一命名契约声明」），
// 且成员名被命名契约（interface 或对象形状 type alias）声明。形态之外的写法照常入账
//（反例测试见 test/hygiene.test.mjs 契约钉名成员段）。

/** 契约形状表：命名契约（interface / 对象形状 type alias）的自有成员名与别名引用图。 */
interface ContractTable {
    members: Map<string, Set<string>>;
    aliasRefs: Map<string, string[]>;
}

function typeNameText(type: ts.TypeReferenceNode): string {
    return ts.isIdentifier(type.typeName) ? type.typeName.text : type.typeName.right.text;
}

/** TypeNode 里的契约名：类型引用与交叉类型（type A = B & C），括号展开；联合等其余形状不认。 */
function contractNamesOfType(type: ts.TypeNode): string[] {
    if (ts.isParenthesizedTypeNode(type)) return contractNamesOfType(type.type);
    if (ts.isTypeReferenceNode(type)) return [typeNameText(type)];
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap((inner) => (ts.isTypeReferenceNode(inner) ? [typeNameText(inner)] : []));
    return [];
}

function memberNamesOf(declarations: readonly ts.NamedDeclaration[]): Set<string> {
    const set = new Set<string>();
    for (const declaration of declarations) {
        const name = declaration.name != null ? memberNameText(declaration.name) : null;
        if (name != null) set.add(name);
    }
    return set;
}

/** 契约形状收集：interface 声明与对象形状 type alias（`type A = {…}`）收自有成员名；`type A = B` / `type A = B & C` 收别名引用。 */
function contractShapesOf(units: readonly SymbolUnit[]): ContractTable {
    const members = new Map<string, Set<string>>();
    const aliasRefs = new Map<string, string[]>();
    for (const entry of units) {
        if (!/\b(interface|type)\s+\w/.test(entry.text)) continue;
        const sourceFile = parseText(entry.file, entry.text);
        const visit = (node: ts.Node): void => {
            if (ts.isInterfaceDeclaration(node)) {
                const set = members.get(node.name.text) ?? new Set<string>();
                members.set(node.name.text, set);
                for (const name of memberNamesOf(node.members)) set.add(name);
            } else if (ts.isTypeAliasDeclaration(node)) {
                if (ts.isTypeLiteralNode(node.type)) {
                    const set = members.get(node.name.text) ?? new Set<string>();
                    members.set(node.name.text, set);
                    for (const name of memberNamesOf(node.type.members)) set.add(name);
                } else if (ts.isTypeReferenceNode(node.type)) {
                    aliasRefs.set(node.name.text, [typeNameText(node.type)]);
                } else if (ts.isIntersectionTypeNode(node.type)) {
                    aliasRefs.set(node.name.text, contractNamesOfType(node.type));
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sourceFile, visit);
    }
    return { members, aliasRefs };
}

/** 别名链跟随后的契约成员并集（环安全）。 */
function resolveContractMembers(names: readonly string[], table: ContractTable): Set<string> {
    const resolved = new Set<string>();
    const seen = new Set<string>();
    const visit = (name: string): void => {
        if (seen.has(name)) return;
        seen.add(name);
        for (const member of table.members.get(name) ?? []) resolved.add(member);
        for (const ref of table.aliasRefs.get(name) ?? []) visit(ref);
    };
    for (const name of names) visit(name);
    return resolved;
}

type LiteralPosition = { kind: "contracts"; names: string[] } | { kind: "argument" };

/**
 * 对象字面量的契约位：返回体 / 返回语句（外层函数的返回类型注解）、变量注解、as·satisfies
 * 注解给出契约名；嵌套对象值沿属性值向外层字面量爬；调用实参位返回 argument（参数契约
 * 跨文件句法不可达——install 的参数类型经 LazyRegistry 泛型链，纯句法解析不可达）。
 */
function contextualPositionOf(literal: ts.ObjectLiteralExpression): LiteralPosition | null {
    let current: ts.Node = literal;
    for (;;) {
        const parent = current.parent;
        if (parent == null) return null;
        if (ts.isPropertyAssignment(parent) && parent.initializer === current) {
            current = parent.parent;
            continue;
        }
        if (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent)) {
            current = parent;
            continue;
        }
        if (ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) return { kind: "contracts", names: contractNamesOfType(parent.type) };
        if (ts.isReturnStatement(parent)) {
            for (let owner: ts.Node = parent.parent; owner != null && !ts.isSourceFile(owner); owner = owner.parent) {
                const type = (owner as ts.FunctionLikeDeclaration).type;
                if ((ts.isArrowFunction(owner) || ts.isFunctionExpression(owner) || ts.isFunctionDeclaration(owner) || ts.isMethodDeclaration(owner) || ts.isGetAccessorDeclaration(owner) || ts.isConstructorDeclaration(owner)) && type != null) return { kind: "contracts", names: contractNamesOfType(type) };
            }
            return null;
        }
        if (ts.isVariableDeclaration(parent) && parent.initializer === current) return parent.type != null ? { kind: "contracts", names: contractNamesOfType(parent.type) } : null;
        if ((ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) && parent.type != null) return { kind: "contracts", names: contractNamesOfType(parent.type) };
        if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
            const args = parent.arguments ?? [];
            return args.some((arg) => arg === current) ? { kind: "argument" } : null;
        }
        return null;
    }
}

/** 契约钉名成员：对象容器成员所在的对象字面量处于契约位，且成员名被命名契约声明；
 * 顶层契约注解常量（`export const X: Contract = {…}` 的缺省值 / 装配对象）同族——形状被
 * 命名契约钉死即钉名（常量名不是契约成员名，不查成员名）。 */
function isContractPinnedMember(symbol: SymbolInfo, declNode: ts.Node | null, table: ContractTable): boolean {
    if (symbol.container == null && symbol.form === "namespace-object") {
        if (declNode == null || !ts.isVariableDeclaration(declNode) || declNode.type == null) return false;
        return resolveContractMembers(contractNamesOfType(declNode.type), table).size > 0;
    }
    if (symbol.container?.kind !== "object" || declNode == null) return false;
    // 顶层常量的对象字面量在声明初始化器（子节点）里，先落位再沿父链找契约位；包装（括号 / as·satisfies）展开。
    let literal: ts.Node | null = declNode;
    if (ts.isVariableDeclaration(declNode) && declNode.initializer != null) {
        let init: ts.Node = declNode.initializer;
        while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isNonNullExpression(init)) init = init.expression;
        literal = init;
    }
    while (literal != null && !ts.isObjectLiteralExpression(literal)) literal = literal.parent;
    if (literal == null) return false;
    const position = contextualPositionOf(literal);
    if (position == null) return false;
    if (position.kind === "argument") {
        for (const set of table.members.values()) if (set.has(symbol.name)) return true;
        return false;
    }
    return resolveContractMembers(position.names, table).has(symbol.name);
}

/** @Transactional 事务接缝（事务入口迁移拍板的 @Transactional 双形态）：装饰器标记的方法是接缝本命，单引用不内联。 */
function hasTransactionalDecorator(declNode: ts.Node | null): boolean {
    if (declNode == null || !ts.isMethodDeclaration(declNode)) return false;
    return (declNode.modifiers ?? []).some((modifier) => ts.isDecorator(modifier) && ts.isIdentifier(modifier.expression) && modifier.expression.text === "Transactional");
}

/**
 * D.1 第 3 条三方法形态的事务外公开腿：方法体恰一条对**同类 @Transactional 成员**（`<名>Via`
 * 两形态共用体）的转调——公开形态用 `this.repos` 取件再委托，实参允许夹 `this.<取件口>`，
 * 不要求逐形参派生。锚与 hasTransactionalDecorator 同源：被委托者挂着接缝装饰器才是拍板的
 * 共用体；委托无装饰同类成员的单点转发照旧落回引用计数（反例见 test/hygiene.test.mjs）。
 */
function isTransactionalViaDelegation(fnNode: ts.Node): boolean {
    if (!ts.isMethodDeclaration(fnNode)) return false;
    const expression = singleBodyExpression(fnNode);
    if (expression == null || !ts.isCallExpression(expression)) return false;
    const callee = expression.expression;
    if (!ts.isPropertyAccessExpression(callee) || callee.expression.kind !== ts.SyntaxKind.ThisKeyword) return false;
    const name = memberNameText(callee.name);
    if (name == null) return false;
    let owner: ts.Node | null = fnNode.parent;
    while (owner != null && !ts.isClassDeclaration(owner) && !ts.isClassExpression(owner)) owner = owner.parent;
    if (owner == null || (!ts.isClassDeclaration(owner) && !ts.isClassExpression(owner))) return false;
    for (const member of owner.members) {
        if (!ts.isMethodDeclaration(member) && !ts.isGetAccessorDeclaration(member) && !ts.isSetAccessorDeclaration(member)) continue;
        if (memberNameText(member.name) !== name) continue;
        return hasTransactionalDecorator(member);
    }
    return false;
}

/** 仓储类（名字以 Repository 结尾）：成员是 SQL 载体（红线「SQL 逐字挪成仓储方法」），单引用不内联。 */
function isRepositoryContainer(symbol: SymbolInfo): boolean {
    return symbol.container?.kind === "class" && symbol.container.name.endsWith("Repository");
}

/**
 * 登记表托管类（名字以 Registry 结尾；driver-system §0「有状态或有依赖的现成对象改成类、由
 * 登记表托管」）：成员是登记表语义 API（register / get / list / resolve 这类表读写口），消费方
 * 少是常态，单引用不内联——内联会把表语义搬进消费方、登记表的 API 面就散了。只救引用计数的
 * 单引用分支：PASS_THROUGH 形态（③）与零引用 DEAD 照判，撞名 AMBIGUOUS 照报（反例测试钉住）。
 */
function isRegistryContainer(symbol: SymbolInfo): boolean {
    return symbol.container?.kind === "class" && symbol.container.name.endsWith("Registry");
}

/** 缓存类（名字以 Cache 结尾）：分词器缓存对象化拍板（spec §0/F.3）的类族，成员是进程内缓存词表。 */
function isCacheClassMember(symbol: SymbolInfo): boolean {
    return symbol.container?.kind === "class" && symbol.container.name.endsWith("Cache");
}

/**
 * iife 门禁逼出的 promise 执行器主体具名函数（`new Promise((…)=>{ async function run(){…}
 * void run(); })`）：内联定义即调用被立即函数门禁止（callee 是内联函数定义即命中），收进
 * 具名函数后唯一引用就只剩执行器末尾的 void 触发——「只有一处引用，内联」的判据在两门夹击下
 * 不成立，不按 INLINE_CANDIDATE 入账。漏写 void 触发照判 DEAD（零引用分支照走），执行器外
 * 的单引用具名函数、或 new 的不是 Promise 的同款写法，照旧入账（反例测试钉住）。
 */
function isPromiseExecutorBody(fnNode: ts.Node | null): boolean {
    if (fnNode == null || !ts.isFunctionDeclaration(fnNode)) return false;
    for (let current = fnNode.parent; current != null && !ts.isSourceFile(current); current = current.parent) {
        if (ts.isNewExpression(current) && ts.isIdentifier(current.expression) && current.expression.text === "Promise") return true;
    }
    return false;
}

// ---------- driver-system 拍板形态识别·出口文件转出 ----------
// spec A.1 依赖方向：驱动实现只引用 core 的 api/driver 出口（driver-kit 是密钥库小包用的驱动
// 套件出口）。出口文件（如 api/driver/driver-kit/sksp-node.ts）把 internal 装配零件（AesGcm
// 这类 node:crypto 纯函数族，manager 层承接依赖是纯度守卫的机械要求）转出并组装成驱动对象——
// class 成员的唯一生产引用恰是出口树的装配转调时，「只有一处引用，内联」不成立：出口转出的
// 装配位不是可内联的单点消费，不按符号入账；引用来自非出口树（同款 manager 间转调）照报。

// ---------- driver-system 拍板形态识别·api 编排消费（judgeExported 段） ----------
// spec §3.3 拆层拍板（2026-12-14）：可见性过滤这类纯判定件住 internal/domain/component，包在
// 外面的单树服务装饰壳挪进调用它的编排——编排服务住 packages/core/src/api/service/（既有结构）。
// 生产口径（symbols.isProductionPath）把 core 的 api 树整体排除在 prod/test 分桶外，该口径的
// 历史语义是「api 面=对外出口/装配面」，不认识「api 编排服务逐方法消费 internal 组件」——
// RestrictVfs 一家被 run-agent-turn 的 restrictVfs 工厂逐方法调用却被判生产 0 引用。symbols 层
// 给 core api 编排树（api/driver 出口树除外——出口转出是另一拍板形态，装配位不算消费）单开
// apiUses 桶（不进 prod/test 分桶、不制造单点内联），judgeExported 在 prod 0 的 DEAD /
// TEST_ONLY / FAKE_PUBLIC 判定前救援：apiUses > 0 即真实存活，不按符号入账；出口树转出引用
// 与完全零引用照报（反例测试见 test/hygiene.test.mjs api 编排消费段）。

/** 驱动出口树：packages/core/src/api/driver/ 全树（种类出口 + driver-kit 套件出口）。 */
const DRIVER_EXIT_TREE = /^packages\/core\/src\/api\/driver\//;

/**
 * 出口树引用外观表：`Container.member` → 出口树文件里出现过该限定名引用。AST 级收集
 * （PropertyAccess 形态），注释文本不算；出口树里没有任何该限定名 → 引用必在别处，照报。
 */
function driverExitTreeRefIndex(units: readonly SymbolUnit[]): ReadonlySet<string> {
    const refs = new Set<string>();
    for (const entry of units) {
        if (!DRIVER_EXIT_TREE.test(toPosix(entry.file))) continue;
        const sourceFile = parseText(entry.file, entry.text);
        const visit = (node: ts.Node): void => {
            if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && ts.isIdentifier(node.name)) refs.add(`${node.expression.text}.${node.name.text}`);
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sourceFile, visit);
    }
    return refs;
}

// ---------- face / 门 / 求值 ----------

/** 引用模型口径树：symbol-index 的 import 感知、prod-test 分桶、成员归因都以 packages+apps 工作区为界。 */
function inModeledTree(file: string): boolean {
    return file.startsWith("packages/") || file.startsWith("apps/");
}

function faceOf(symbol: SymbolInfo): HygieneFace {
    if (symbol.container == null) return symbol.exported ? "exported" : "private";
    if (symbol.container.kind === "class") return symbol.isPrivate ? "private" : "class-public";
    if (symbol.container.kind === "object") return "exported";
    // 工厂返回对象 / 数组元素对象（object 容器）：接收者变量（const log = create() → log.debug()）
    // 结构上归因不到容器名，localRefs 的同文件精确归因会连真实消费都看不见（cr-func-hygiene P0：
    // 真仓 52 条假 DEAD）。按 §3.2 统一走 exported 面 = globalRefs 保守归因（不可归因按属性名命中
    // 全部同名成员，宁漏报不误杀），阻断也随之收窄到 strict 通道——该形态无旧口径可保，取保守。
    return symbol.exported ? "exported" : "private";
}

function qualifiedName(symbol: SymbolInfo): string {
    return symbol.container == null ? symbol.name : `${symbol.container.name}.${symbol.name}`;
}

function blockingOf(face: HygieneFace, verdict: string, mode: HygieneMode): boolean {
    if (verdict === "AMBIGUOUS" || verdict === "KEEP_PUBLIC" || verdict === "KEEP_LOCAL") return false;
    if (face === "exported") {
        const strictChannel = mode === "changed" || mode === "all" || mode === "strict";
        return strictChannel && (verdict === "FAKE_PUBLIC" || verdict === "DEAD" || verdict === "TEST_ONLY" || verdict === "INLINE_CANDIDATE");
    }
    // private / class-public：DEAD / INLINE_CANDIDATE / PASS_THROUGH 任何模式阻断（旧 inline+methods 白名单）
    return verdict === "DEAD" || verdict === "INLINE_CANDIDATE" || verdict === "PASS_THROUGH";
}

function emit(symbol: SymbolInfo, face: HygieneFace, verdict: string, detail: string, blocking: boolean): Finding {
    return {
        rule: "hygiene",
        file: symbol.file,
        line: symbol.line,
        symbol: qualifiedName(symbol),
        verdict,
        detail: symbol.deprecated ? `已标 @deprecated；${detail}` : detail,
        face,
        form: symbol.form,
        blocking,
    };
}

const localRefInfo = (refs: { calls: number; refs: number }): string => `${refs.calls} call / ${refs.refs} ref`;
const globalRefInfo = (refs: { prodCalls: number; prodRefs: number; testCalls: number; testRefs: number }): string => `prod ${refs.prodCalls}c/${refs.prodRefs}r · test ${refs.testCalls}c/${refs.testRefs}r`;

function refInfoOf(symbol: SymbolInfo, index: SymbolIndex): string {
    return faceOf(symbol) === "exported" ? globalRefInfo(index.globalRefs(symbol)) : localRefInfo(index.localRefs(symbol));
}

/**
 * 求值顺序第一步：同名多定义 → AMBIGUOUS 短路一切。返回同名定义处数（0=不歧义）。
 * 顶层按旧 find-fake-exports 口径（扫描面内同名导出顶层定义 >1）；成员按旧 check-methods 口径
 * （扫描面内同名跨容器定义 >1；private 不新增扩张，static 方法走可判定计数）。
 */
function ambiguousCount(symbol: SymbolInfo, index: SymbolIndex, scanSet: ReadonlySet<string>, anchor: DeclAnchor | null): number {
    if (symbol.container == null) {
        if (!symbol.exported) return 0;
        const dups = index.symbols.filter((other) => other.container == null && other.exported && other.name === symbol.name && scanSet.has(other.file));
        return dups.length > 1 ? dups.length : 0;
    }
    if (symbol.isPrivate || (anchor?.isStatic ?? false)) return 0;
    const containers = new Set<string>();
    for (const other of index.symbols) {
        if (other.container == null || other.name !== symbol.name || !scanSet.has(other.file)) continue;
        containers.add(`${other.container.name}#${other.file}`);
    }
    return containers.size > 1 ? containers.size : 0;
}

/** object-binding 存活（spec §3.2）：被绑定函数经容器成员有消费者 → 整体让位给成员审计，函数本体不再判。 */
function bindingAlive(index: SymbolIndex, bindings: readonly SymbolBinding[]): boolean {
    return bindings.some((binding) => {
        const refs = index.globalRefs(binding.member);
        return refs.prodCalls + refs.prodRefs + refs.testCalls + refs.testRefs > 0;
    });
}

function judgeSymbol(symbol: SymbolInfo, index: SymbolIndex, anchors: Map<string, Map<string, DeclAnchor>>, scanSet: ReadonlySet<string>, mode: HygieneMode, driverRegistries: ReadonlySet<string>, portMembers: ReadonlyMap<string, ReadonlySet<string>>, contracts: ContractTable, exitRefs: ReadonlySet<string>): Finding | null {
    const face = faceOf(symbol);
    const anchor = anchors.get(symbol.file)?.get(`${symbol.name}#${symbol.line}`) ?? null;
    const directive = anchor == null ? undefined : keepDirectiveOf(anchor.fnNode ?? anchor.declNode);
    const bindings = index.bindings.filter((binding) => binding.bound === symbol);
    // ⓪ driver-system 拍板形态（docs/Iterations/driver-system/spec.md §0/A.4）：驱动登记表
    // 导出常量族——常量本体与其成员不按符号入账（撞名与引用情形都豁免；api/driver 出口只放
    // 端口与登记入口由 A.4 守卫把住，路径+容器形状即钉住这一族）。
    if (isDriverRegistrySymbol(symbol, driverRegistries)) return null;
    // ⓪b driver-system 拍板形态·契约钉名成员（spec §0「一个服务端口，每家一个实现」的对象
    // 实现形态）：工厂返回对象 / 装配条目对象是端口契约的对象形态实现，成员名被命名契约钉死，
    // 对象成员的引用归因按属性名命中全部同名成员（faceOf 注释）——契约名上的 AMBIGUOUS 与
    // 引用计数 verdict 全是契约噪音，整族不按符号入账；类形态端口成员走 ① 的 isPortMember。
    if (isContractPinnedMember(symbol, anchor?.declNode ?? null, contracts)) return null;
    // ① 同名多定义 → AMBIGUOUS 短路一切（信息项，不阻断）。driver-system 拍板形态例外：
    // 登记表常量转手绑定 / 端口契约成员（含 `<名>InTransaction` 事务形态名）的同名多定义是
    // 钉名契约的结果——不按符号入账（return null，不落 ③④）；缓存类 / 仓储类 / @Transactional
    // 接缝成员的撞名见下面分支；其余形态照旧短路。
    const transactional = hasTransactionalDecorator(anchor?.declNode ?? null);
    const ambiguous = ambiguousCount(symbol, index, scanSet, anchor);
    if (ambiguous > 0) {
        // keep 指令是拍板记录（头注释「命中即不按符号入账」）——撞名在第①步短路、走不到④的
        // keep 裁决，指令在分支入口先行裁决：keep-public 命中不按符号入账（拆层判定件的跨容器
        // 同构撞名，标记沿用同文件既有拍板）；无指令的撞名与 keep-local 撞名照旧走族判定与
        // AMBIGUOUS（反例测试见 test/hygiene.test.mjs 撞名分支认 keep 指令段）。
        if (directive === "keep-public") return null;
        if (isRegistryBinding(symbol, index, driverRegistries) || isPortMember(symbol, portMembers) || driverTwinDupCount(symbol, index, scanSet) >= 2) return null;
        // 分词器缓存对象化拍板（spec §0/F.3：带状态缓存改成类、方法体逐字保留）：缓存类
        // （名字以 Cache 结尾）成员的撞名是缓存词表（lookup / record / clear* / stats 这些生命周期名）
        // 跨缓存类同形的结果，其中纯测试观测口（stats / clearAll）落回生产口径计数会误判 DEAD
        // ——缓存类成员的同名多定义不按符号入账；唯一名成员与撞名的非 Cache 一侧照常裁决。
        if (isCacheClassMember(symbol)) return null;
        // 登记表行只会 new 类（object-wiring 红线「行体只能是 () => new 类()」+ driver-system A.6
        // 「各自只写 () => new 对应的类()」）：行值经字符串键消费、按名计数不可见——这正是撞名
        // 豁免的同一理由，登记表行工厂的同名多定义不按符号入账；带参 new、行体调工厂函数的
        // 撞名行不在形态内，照旧 AMBIGUOUS（反例测试钉住）。
        if (symbol.container?.kind === "object" && anchor?.fnNode != null && isRegistryRowFactory(anchor.fnNode)) return null;
        // 「确保就绪」生命周期名（D.2 拍板 `ParentDirs` 的方法名 `ensure` + SchemaMigrationsTable
        // 既有名）：ensure 的跨容器同形是拍板名与领域惯用的机械结果——成员引用的保守归因按属性名
        // 命中全部同名 ensure，按名计数不可靠；ensure 成员的同名多定义不按符号入账。其余撞名成员
        // 与顶层 ensure 函数撞名（container == null）不在族内，照旧 AMBIGUOUS（反例测试钉住）。
        if (symbol.container != null && symbol.name === "ensure") return null;
        // 仓储类（名字以 Repository 结尾）成员不 AMBIGUOUS 短路：成员是 SQL 载体（红线
        // 「SQL 逐字挪成仓储方法」，isRepositoryContainer 单引用救援在引用计数分支），
        // 表级备份原语逐表同名（dump / scrub / restoreBackupRows 三仓储同构，provider-table-backup
        // 归位拍板「表级 SQL 写进各表所属仓储」）落回引用计数；全零引用的仓储撞名照判 DEAD。
        // @Transactional 接缝成员同理落回：装饰器是接缝本命（D.1-2「事务取件口只出现在带
        // @Transactional 的方法参数上」，跨管理器的 `<名>InTransaction` 撞名是 D.1-3 命名约定
        // 的机械结果，按名计数会把两类的事务调用方并在一起）；薄委托已由 ③ 豁免，真死接缝
        // 照判 DEAD。没挂装饰器的撞名（含对象容器的同款形态名）照旧 AMBIGUOUS（反例测试钉住）。
        if (!transactional && !isRepositoryContainer(symbol)) return emit(symbol, face, "AMBIGUOUS", `同名多定义（${ambiguous} 处），按名计数不可靠`, blockingOf(face, "AMBIGUOUS", mode));
    }
    // ② object-binding 存活让位（注册位不计消费的另一半：函数本体经成员存活就不判死）
    if (bindings.length > 0 && bindingAlive(index, bindings)) return null;
    // ②b 对象装配拍板形态（docs/Iterations/object-wiring/spec.md）：登记表行只会 new 类 /
    // 取值属性一行取件（含从驱动登记表常量取件）/ 服务逐方法转调 / 现造工厂——在规则层豁免
    // 薄包装与内联裁决，不按符号记账；形态之外的写法照常落进下面的 PASS_THROUGH / 引用计数分支。
    // D.1 第 3 条的事务外公开腿（spec「公开的 <名>(…) 用 this.repos …都委托给 @Transactional
    // private <名>Via」）同在此列：SessionFiles.encodeRecord 这类事务内外都用的公开形态只有一个
    // 生产调用方是常态（backfill 段），单点引用判内联与拍板的三方法写法冲突。
    if (anchor?.fnNode != null) {
        const agreedForm = (symbol.container?.kind === "object" && isRegistryRowFactory(anchor.fnNode)) || isPickerGetter(anchor.fnNode) || isRegistryFetchGetter(anchor.fnNode, driverRegistries) || isPerMethodDelegation(anchor.fnNode, index.containerNames, symbol.container?.name ?? null) || isPerCallFactory(anchor.fnNode) || isTransactionalViaDelegation(anchor.fnNode);
        if (agreedForm) return null;
    }
    // ③ PASS_THROUGH 形态判定（static 方法豁免——旧 check-methods 语义；@Transactional 豁免——
    // D.1 第 3 条：`@Transactional <名>InTransaction(tx, …)` 委托 `<名>Via` 是拍板的事务接缝写法，
    // 与 hasTransactionalDecorator 同一理由「装饰器标记的方法是接缝本命」；无装饰同款照报）。
    if (anchor?.fnNode != null && !anchor.isStatic && !transactional && isPassThroughShape(anchor.fnNode)) {
        return emit(symbol, face, "PASS_THROUGH", `return f(x) 无策略薄包装（${refInfoOf(symbol, index)}）`, blockingOf(face, "PASS_THROUGH", mode));
    }
    // ④ 引用计数分支（0/1/多）→ keep 指令裁决
    if (face === "private") return judgePrivate(symbol, index, anchor, directive, bindings, mode, transactional);
    if (face === "class-public") return judgeClassPublic(symbol, index, anchor, directive, mode, transactional, exitRefs);
    return judgeExported(symbol, index, directive, mode);
}

/**
 * 私有面（旧 check-inline + check-methods 的 private 分支并集）：localRefs 同文件计数。
 * keep 指令命中即不按符号入账（指令是拍板记录）：keep-public 不再限容器成员面（模块级
 * 共享状态门面同款豁免）；keep-local 现行语义仍是单点引用且 >20 行——小函数标了也照判内联。
 */
function judgePrivate(symbol: SymbolInfo, index: SymbolIndex, anchor: DeclAnchor | null, directive: KeepDirective | undefined, bindings: readonly SymbolBinding[], mode: HygieneMode, transactional: boolean): Finding | null {
    const local = index.localRefs(symbol);
    const external = local.calls + local.refs;
    const memberFace = symbol.container != null && symbol.container.kind !== "namespace";
    if (external === 0) {
        if (directive === "keep-public" && memberFace) return null;
        const note = local.selfRefs > 0 ? "仅自递归，零外部引用" : bindings.length > 0 ? "零引用（绑定位不计消费）" : "零引用";
        return emit(symbol, "private", "DEAD", `${note}（${localRefInfo(local)}）`, blockingOf("private", "DEAD", mode));
    }
    if (external === 1) {
        if (directive === "keep-local" && anchor != null && anchor.lines > 20) return null;
        if (directive === "keep-public") return null;
        if (transactional || isRepositoryContainer(symbol) || isRegistryContainer(symbol)) return null;
        if (isPromiseExecutorBody(anchor?.fnNode ?? null)) return null;
        return emit(symbol, "private", "INLINE_CANDIDATE", `只有一处引用，内联（${localRefInfo(local)}）`, blockingOf("private", "INLINE_CANDIDATE", mode));
    }
    return null;
}

/** class-public 面（旧 check-methods 生产口径）：globalRefs 只看 prod，test 不算消费。keep 指令命中即不按符号入账。 */
function judgeClassPublic(symbol: SymbolInfo, index: SymbolIndex, anchor: DeclAnchor | null, directive: KeepDirective | undefined, mode: HygieneMode, transactional: boolean, exitRefs: ReadonlySet<string>): Finding | null {
    const refs = index.globalRefs(symbol);
    const prod = refs.prodCalls + refs.prodRefs;
    // 出口文件转出（spec A.1 driver-kit）：出口树的装配转调不计生产引用（api 面按生产口径排除），
    // 限定名引用出现在出口树即出口转出形态——真实消费在出口装配位（至多另有同名的保守归因计数），
    // 不按 DEAD / INLINE_CANDIDATE 入账；引用只在非出口树（同款 manager 间转调）照常入账。
    if (prod <= 1 && exitRefs.has(`${symbol.container?.name}.${symbol.name}`)) return null;
    if (prod === 0) {
        if (directive === "keep-public") return null;
        return emit(symbol, "class-public", "DEAD", `生产引用 0（${globalRefInfo(refs)}）`, blockingOf("class-public", "DEAD", mode));
    }
    if (prod === 1) {
        if (directive === "keep-local" && anchor != null && anchor.lines > 20) return null;
        if (directive === "keep-public") return null;
        if (transactional || isRepositoryContainer(symbol) || isRegistryContainer(symbol)) return null;
        return emit(symbol, "class-public", "INLINE_CANDIDATE", `只有一处生产引用，内联（${globalRefInfo(refs)}）`, blockingOf("class-public", "INLINE_CANDIDATE", mode));
    }
    return null;
}

/**
 * 导出面（旧 find-fake-exports 语义）：prod/test 分桶；public snapshot allowlist 命中 → FAKE_PUBLIC。
 * 旧 keepPublicOf 认 keep-public|keep-local|public-one-ref 全部——keep 指令命中即不按符号入账
 * （指令是拍板记录）；无指令的同类形态照旧 DEAD / TEST_ONLY / INLINE_CANDIDATE。
 * INLINE_CANDIDATE 只对 fn 形态（bare/var/object-method/object-arrow）判——类与常量不做内联、
 * object-binding 是成员注册不是可内联包装（spec §3.2）、namespace-object 是容器本身。
 */
function judgeExported(symbol: SymbolInfo, index: SymbolIndex, directive: KeepDirective | undefined, mode: HygieneMode): Finding | null {
    const refs = index.globalRefs(symbol);
    const prod = refs.prodCalls + refs.prodRefs;
    const test = refs.testCalls + refs.testRefs;
    const keepRescue = directive === "keep-public" || directive === "keep-local";
    if (prod === 0) {
        if (keepRescue) return null;
        // api 面装配接缝（对象装配 spec「core-services 造出登记表实例后调用一次 bindCoreContainer」）：
        // 引用面按口径把 api 树排除在生产消费之外，但装配调用真实存在——call 形态的 api 树消费
        // 单列 seamCalls 救援（new 注册不算，类与常量不受影响，FAKE_PUBLIC 的 allowlist 判定不变）。
        if (refs.seamCalls > 0 && (symbol.form === "bare-fn" || symbol.form === "var-fn")) {
            return emit(symbol, "exported", "KEEP_PUBLIC", `api 面装配调用 ${refs.seamCalls} 处（引用面口径外，需在报告说明理由）`, blockingOf("exported", "KEEP_PUBLIC", mode));
        }
        // driver-system 拆层拍板（spec §3.3：编排服务住 api/service、纯判定件住 internal/component；
        // run-agent-turn 的 restrictVfs 工厂逐方法调 RestrictVfs）下的 api 编排消费：core api 树
        // （api/driver 出口树除外，那是出口转出拍板、另有出口树引用判定）里的引用是真实运行时
        // 消费——prod 0 时照判 DEAD / TEST_ONLY / FAKE_PUBLIC 全是假阳性，不按符号入账；
        // 不进 prod 分桶所以单点 api 消费照旧不豁免 INLINE_CANDIDATE，出口树转出与零引用照报（反例测试钉住）。
        if (refs.apiUses > 0) return null;
        if (index.publicNames.has(symbol.name)) return emit(symbol, "exported", "FAKE_PUBLIC", `生产 0 引用且命中 public snapshot allowlist（${globalRefInfo(refs)}）`, blockingOf("exported", "FAKE_PUBLIC", mode));
        if (test > 0) return emit(symbol, "exported", "TEST_ONLY", `生产 0 引用，仅测试消费（${globalRefInfo(refs)}）`, blockingOf("exported", "TEST_ONLY", mode));
        return emit(symbol, "exported", "DEAD", `生产 0 引用（${globalRefInfo(refs)}）`, blockingOf("exported", "DEAD", mode));
    }
    const fnLike = symbol.form === "bare-fn" || symbol.form === "var-fn" || symbol.form === "object-method" || symbol.form === "object-arrow";
    if (prod === 1 && fnLike && refs.prodCalls === 1 && refs.prodRefs === 0) {
        if (keepRescue) return null;
        return emit(symbol, "exported", "INLINE_CANDIDATE", `生产单点调用，内联（${globalRefInfo(refs)}）`, blockingOf("exported", "INLINE_CANDIDATE", mode));
    }
    // 健康导出（生产多处消费点）不是发现，不再出「生产消费正常」行——class-public 面同款
    // 情形本就不出行（judgeClassPublic prod≥2 return null），exported 面对齐；KEEP_PUBLIC
    // 只保留 api 面装配接缝行（上一分支，需在报告说明理由）。DEAD / TEST_ONLY /
    // INLINE_CANDIDATE / FAKE_PUBLIC 与接缝行照旧产出（T-HY3/T-HY4/T-HY7 与 bindRegistry 段钉住）。
    return null;
}
