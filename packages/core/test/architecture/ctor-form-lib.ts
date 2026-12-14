/**
 * 构造参数整改守卫引擎（两份守卫共用同一套，勿复刻第二套口径）：
 *   核心包 packages/core/test/architecture/constructor-form.test.ts
 *   手机端 apps/mobile/__tests__/constructor-form-static-guard.test.ts
 *
 * 四条规则按「引用了什么、声明了什么」判，不枚举业务类名（docs/Iterations/object-wiring/spec.md
 * 与负责人 2026-12-12/13 构造参数定稿）：
 * ① 行表里的类构造函数不收参数——行表行体 new 出的类，声明处 constructor 参数表必须为空；
 *    依赖经取值属性取（用的时候才取件），调用那一刻才知道的值（rootPath、tx、会话号）是方法参数。
 * ② 行体只许纯 new 形态——不许嵌套 new（一个 new 的实参里又有 new，闭包体里的 new 不算，
 *    那是调用期才造）；不许把取件调用（.get(…)：CoreContainer.get / CoreServices.get /
 *    Services.get / tx.get / this.repos.get）的返回值直接作为 new 的实参；不许「按参数现造」
 *    （带参数的箭头体里 new 对象，workplaceAt: (rootPath) => new DefaultWorkplaceService(
 *    new WorkplaceManager(rootPath)) 这种「行缓存一个函数、调用时按参数现造」不合规）。
 * ③ 服务目录与管理器目录下，类的构造函数参数类型里不许出现仓储类、取件口类型、事务取件口、
 *    连接类型、别的服务或管理器类——按参数类型的 import 来源目录判；本地 interface / type alias
 *    收进去的 options 参数往里看一层（成员类型命中同判，堵「options 走私依赖」）；构造参数
 *    默认值里现造 / 现取同红。同文件声明的类参数不判（无 import 来源可判——行表类由规则①兜、
 *    管理器现造由规则④兜）；放行清单内的值对象 / 错误类不判（构造参数是调用数据本身，
 *    依赖面由清单自检兜住）。
 * ④ 管理器目录下的类只许行表 new——生产代码其它文件 new 管理器类即红；值对象与错误类按各端
 *    守卫文件里的有名字放行清单放行（清单条目由本引擎机械校验「构造参数零依赖」，新增要过人）。
 *
 * 判定全走 TypeScript AST（createSourceFile 解析，不查类型），注释与字符串里的形态字面量
 * 不误伤。每个函数就地 parse、只留摘要，不全局缓存整棵语法树。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

/** 一条违规：规则号、文件（相对该端 srcRoot 的 POSIX 路径）、行号、对象、原因与改法提示。 */
export interface Violation {
    rule: string;
    rel: string;
    line: number;
    what: string;
    why: string;
}

/** 受限 import 来源：规则③按参数类型的 import 来源判——目录形按解析后的相对路径判，跨包说明符按原文判。
 *  family 分两族：「storage」存储与取件（仓储/连接/事务取件口/取件口），放行清单校验时一律算依赖；
 *  「object」服务/管理器目录来的名字，放行清单校验时只有解析到类声明（实例参数）才算依赖，
 *  类型形状（interface / type alias，如值对象包着 AgentSession 联合）不算——规则③本身不受族别影响，照目录判红。 */
export interface RestrictedSource {
    kind: string;
    family: "storage" | "object";
    matchesRel?: (rel: string) => boolean;
    matchesSpec?: (spec: string, importedNames: string[]) => boolean;
}

export interface EndConfig {
    /** 端名（报错可读：核心包 / 手机端） */
    end: string;
    /** 该端生产代码根 */
    srcRoot: string;
    /** 行表：文件绝对路径 + 行表对象名 */
    rowTables: Array<{ abs: string; objectName: string }>;
    /** 服务目录（相对 srcRoot 的 POSIX 前缀） */
    serviceDirs: string[];
    /** 管理器目录（同上） */
    managerDirs: string[];
    /** 受限 import 来源（规则③） */
    restricted: RestrictedSource[];
    /** 规则④的额外生产代码扫描根（如核心包守卫带上桌面端 src） */
    extraNewScanRoots?: string[];
    /** 值对象与错误类放行清单（有名字；清单新增要过人） */
    allowlist: string[];
}

/** 排除的目录名：测试、产物、快照不是生产代码。 */
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "test", "tests", "__tests__", "__mocks__", "__snapshots__"]);

function isNonProductionFile(name: string): boolean {
    return /\.test\.(ts|tsx)$/.test(name) || /\.d\.ts$/.test(name);
}

/** 收集生产源文件（.ts/.tsx，排除测试目录、测试文件与声明文件），排序保证输出稳定。 */
export function walkSources(root: string): string[] {
    const out: string[] = [];
    if (!existsSync(root)) return out;
    const visit = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (!SKIP_DIRS.has(entry.name)) visit(join(dir, entry.name));
            } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !isNonProductionFile(entry.name)) {
                out.push(join(dir, entry.name));
            }
        }
    };
    visit(root);
    return out.sort();
}

function parseSourceFile(abs: string): ts.SourceFile {
    const text = readFileSync(abs, "utf8");
    const kind = abs.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    return ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, kind);
}

function toPosix(p: string): string {
    return p.split("\\").join("/");
}

function relFrom(srcRoot: string, abs: string): string {
    return toPosix(relative(srcRoot, abs));
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function clip(text: string): string {
    return text.length > 80 ? text.slice(0, 77) + "…" : text;
}

/** file 内 import 表：具名（含 import type 与别名）与 namespace，new / 参数类型按它解析别名。 */
interface FileImports {
    named: Map<string, { imported: string; spec: string }>;
    namespace: Map<string, string>;
}

function collectImports(sf: ts.SourceFile): FileImports {
    const named = new Map<string, { imported: string; spec: string }>();
    const namespace = new Map<string, string>();
    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
            const spec = node.moduleSpecifier.text;
            const clause = node.importClause;
            if (clause != null) {
                if (clause.name != null) named.set(clause.name.text, { imported: "default", spec });
                const bindings = clause.namedBindings;
                if (bindings != null && ts.isNamedImports(bindings)) {
                    for (const el of bindings.elements) named.set(el.name.text, { imported: (el.propertyName ?? el.name).text, spec });
                }
                if (bindings != null && ts.isNamespaceImport(bindings)) namespace.set(bindings.name.text, spec);
            }
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { named, namespace };
}

/** 解析模块说明符到该端 srcRoot 下的相对路径（@/ 别名形与相对形，.js 映射 .ts/.tsx）；跨包说明符回 null。 */
function resolveSpecToRel(spec: string, fromAbs: string, srcRoot: string): string | null {
    let base: string;
    if (spec.startsWith("@/")) base = join(srcRoot, spec.slice(2));
    else if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(dirname(fromAbs), spec);
    else return null;
    const withoutJs = base.endsWith(".js") ? base.slice(0, -3) : base;
    const candidates = base.endsWith(".js") ? [withoutJs + ".ts", withoutJs + ".tsx"] : [withoutJs + ".ts", withoutJs + ".tsx", join(withoutJs, "index.ts"), join(withoutJs, "index.tsx")];
    const found = candidates.find((c) => existsSync(c));
    return found != null ? relFrom(srcRoot, found) : null;
}

function restrictedHitFor(config: EndConfig, spec: string, importedNames: string[], resolvedRel: string | null): RestrictedSource | null {
    for (const r of config.restricted) {
        if (r.matchesRel != null && resolvedRel != null && r.matchesRel(resolvedRel)) return r;
        if (r.matchesSpec != null && r.matchesSpec(spec, importedNames)) return r;
    }
    return null;
}

/** 类型位置上引用到的类型名：TypeReference（含限定名的最左标识符）与 typeof 查询；函数类型的参数/返回位同样下钻。 */
function typeIdsIn(node: ts.Node): string[] {
    const out: string[] = [];
    const visit = (n: ts.Node): void => {
        if (ts.isTypeReferenceNode(n)) {
            let name = n.typeName;
            while (ts.isQualifiedName(name)) name = name.left;
            if (ts.isIdentifier(name)) out.push(name.text);
        } else if (ts.isTypeQueryNode(n) && ts.isIdentifier(n.exprName)) {
            out.push(n.exprName.text);
        }
        ts.forEachChild(n, visit);
    };
    visit(node);
    return out;
}

/** 文件内本地声明：interface / type alias（往里看一层的 options 形状）与类（同文件类参数不判）。 */
interface LocalTypes {
    typeShapes: Map<string, ts.Node>;
    classNames: Set<string>;
}

function collectLocalTypes(sf: ts.SourceFile): LocalTypes {
    const typeShapes = new Map<string, ts.Node>();
    const classNames = new Set<string>();
    const visit = (node: ts.Node): void => {
        if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) typeShapes.set(node.name.text, node);
        if (ts.isClassDeclaration(node) && node.name != null) classNames.add(node.name.text);
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { typeShapes, classNames };
}

function isPickupCall(node: ts.Node): boolean {
    if (!ts.isCallExpression(node)) return false;
    const expr = node.expression;
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text === "get";
    return ts.isIdentifier(expr) && expr.text === "get";
}

function newTargetName(ne: ts.NewExpression): string | null {
    const expr = ne.expression;
    if (ts.isIdentifier(expr)) return expr.text;
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    return null;
}

/** 值子树判定：不进闭包体（箭头 / 函数表达式 / 方法体是调用期才执行的），命中即真。 */
function valueHit(node: ts.Node, test: (n: ts.Node) => boolean): boolean {
    let found = false;
    const visit = (n: ts.Node): void => {
        if (found) return;
        if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) return;
        if (test(n)) {
            found = true;
            return;
        }
        ts.forEachChild(n, visit);
    };
    visit(node);
    return found;
}

const hasNewInValue = (node: ts.Node): boolean => valueHit(node, ts.isNewExpression);
const hasPickupInValue = (node: ts.Node): boolean => valueHit(node, isPickupCall);

/** 构造参数默认值里的现造 / 现取（闭包体不算）。 */
export function valueFindingsIn(node: ts.Node): { kind: string; text: string } | null {
    let hit: { kind: string; text: string } | null = null;
    const visit = (n: ts.Node): void => {
        if (hit != null) return;
        if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) return;
        if (ts.isNewExpression(n)) {
            hit = { kind: "现造", text: `new ${newTargetName(n) ?? "?"}` };
            return;
        }
        if (isPickupCall(n)) {
            hit = { kind: "现取", text: clip(n.getText()) };
            return;
        }
        ts.forEachChild(n, visit);
    };
    visit(node);
    return hit;
}

/**
 * 一个构造参数的依赖命中清单：类型标识符按 import 来源判受限（kind = 仓储类/管理器类/服务类/
 * 连接、事务取件口/取件口…），本地 interface / type alias 往里看一层（path 记命中链），
 * 默认值里的现造 / 现取（kind = 现造/现取）。classNames 传入时（放行清单校验用），
 * object 族的命中只有「该名字解析得到类声明（实例参数）」才算依赖，类型形状放行。
 */
export function ctorParamFindings(config: EndConfig, abs: string, sf: ts.SourceFile, param: ts.ParameterDeclaration, classNames?: Set<string>): Array<{ kind: string; path: string; text: string }> {
    const imports = collectImports(sf);
    const local = collectLocalTypes(sf);
    const findings: Array<{ kind: string; path: string; text: string }> = [];
    const seen = new Set<string>();
    const checkTypeNode = (typeNode: ts.Node, path: string): void => {
        for (const id of typeIdsIn(typeNode)) {
            const entry = imports.named.get(id);
            if (entry != null) {
                const rel = resolveSpecToRel(entry.spec, abs, config.srcRoot);
                const hit = restrictedHitFor(config, entry.spec, [entry.imported], rel);
                if (hit != null && !(hit.family === "object" && classNames != null && !classNames.has(entry.imported))) {
                    findings.push({ kind: hit.kind, path, text: `${id} ← ${entry.spec}` });
                }
            } else if (imports.namespace.has(id)) {
                const spec = imports.namespace.get(id)!;
                const rel = resolveSpecToRel(spec, abs, config.srcRoot);
                const hit = restrictedHitFor(config, spec, [], rel);
                if (hit != null) findings.push({ kind: hit.kind, path, text: `${id}. ← ${spec}` });
            } else if (local.classNames.has(id)) {
                // 同文件类参数不判：无 import 来源可判（本文件头注释「规则③边界」）
            } else if (local.typeShapes.has(id) && !seen.has(id)) {
                seen.add(id);
                checkTypeNode(local.typeShapes.get(id)!, path.length > 0 ? `${path} → ${id}` : id);
            }
        }
    };
    if (param.type != null) checkTypeNode(param.type, "");
    if (param.initializer != null) {
        const hit = valueFindingsIn(param.initializer);
        if (hit != null) findings.push({ kind: hit.kind, path: "", text: hit.text });
    }
    return findings;
}

function findCtor(cls: ts.ClassDeclaration): ts.ConstructorDeclaration | null {
    let ctor: ts.ConstructorDeclaration | null = null;
    const visit = (node: ts.Node): void => {
        if (ctor == null && ts.isConstructorDeclaration(node)) ctor = node;
        if (ctor == null) ts.forEachChild(node, visit);
    };
    ts.forEachChild(cls, visit);
    return ctor;
}

function findClassDeclaration(sf: ts.SourceFile, name: string): ts.ClassDeclaration | null {
    let found: ts.ClassDeclaration | null = null;
    const visit = (node: ts.Node): void => {
        if (found == null && ts.isClassDeclaration(node) && node.name?.text === name) found = node;
        if (found == null) ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return found;
}

function unwrap(node: ts.Expression): ts.Expression {
    let cur = node;
    while (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isTypeAssertionExpression(cur)) cur = cur.expression;
    return cur;
}

/** 类声明摘要：名字、位置与构造参数文本（只留字符串摘要，不留语法树）。 */
export interface ClassCtorSummary {
    name: string;
    abs: string;
    rel: string;
    line: number;
    paramTexts: string[];
}

export interface TreeIndex {
    byName: Map<string, ClassCtorSummary[]>;
    managerNames: Set<string>;
}

/** 全源码类摘要索引：规则①查行表类声明、规则④圈管理器类名、放行清单校验共用一次扫描。 */
export function indexTree(config: EndConfig): TreeIndex {
    const byName = new Map<string, ClassCtorSummary[]>();
    const managerNames = new Set<string>();
    const inManager = (rel: string): boolean => config.managerDirs.some((tree) => rel === tree || rel.startsWith(tree + "/"));
    for (const abs of walkSources(config.srcRoot)) {
        const rel = relFrom(config.srcRoot, abs);
        const sf = parseSourceFile(abs);
        const visit = (node: ts.Node): void => {
            if (ts.isClassDeclaration(node) && node.name != null) {
                const summary: ClassCtorSummary = { name: node.name.text, abs, rel, line: lineOf(sf, node), paramTexts: [] };
                const ctor = findCtor(node);
                if (ctor != null) {
                    summary.line = ctor.parameters.length > 0 ? lineOf(sf, ctor.parameters[0]) : lineOf(sf, ctor);
                    summary.paramTexts = ctor.parameters.map((p) => p.getText(sf));
                }
                const list = byName.get(summary.name) ?? [];
                list.push(summary);
                byName.set(summary.name, list);
                if (inManager(rel)) managerNames.add(summary.name);
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    return { byName, managerNames };
}

function findObjectLiteral(sf: ts.SourceFile, objectName: string): ts.ObjectLiteralExpression | null {
    let found: ts.ObjectLiteralExpression | null = null;
    const visit = (node: ts.Node): void => {
        if (found == null && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === objectName && node.initializer != null) {
            const init = unwrap(node.initializer);
            if (ts.isObjectLiteralExpression(init)) found = init;
        }
        if (found == null) ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return found;
}

function propNameText(sf: ts.SourceFile, prop: ts.PropertyAssignment): string {
    const raw = prop.name.getText(sf);
    return raw.replace(/^["']|["']$/g, "");
}

export interface RowBodyScanResult {
    violations: Violation[];
    newRowClasses: Array<{ name: string; rel: string; line: number }>;
    rowCount: number;
}

/** 规则② + 规则①的材料：行表逐行扫「按参数现造 / 嵌套 new / 取件进构造」，并收集行体 new 出的类名。 */
export function scanRowBodies(config: EndConfig): RowBodyScanResult {
    const result: RowBodyScanResult = { violations: [], newRowClasses: [], rowCount: 0 };
    for (const table of config.rowTables) {
        const rel = relFrom(config.srcRoot, table.abs);
        const sf = parseSourceFile(table.abs);
        const rowsObj = findObjectLiteral(sf, table.objectName);
        if (rowsObj == null) {
            result.violations.push({ rule: "②行表缺失", rel, line: 1, what: table.objectName, why: "行表文件里找不到行表对象——文件被改名或行表被搬走时守卫红，不会静默空扫" });
            continue;
        }
        for (const prop of rowsObj.properties) {
            if (!ts.isPropertyAssignment(prop)) {
                result.violations.push({ rule: "②行表非行体", rel, line: lineOf(sf, prop), what: clip(prop.getText(sf)), why: "行表每个成员都必须是「名字: () => new 类()」形态的属性赋值——展开 / 简写 / 计算键不是行体" });
                continue;
            }
            result.rowCount += 1;
            const rowName = propNameText(sf, prop);
            const paramArrows: ts.ArrowFunction[] = [];
            const news: ts.NewExpression[] = [];
            const walk = (node: ts.Node): void => {
                if (ts.isArrowFunction(node)) {
                    if (node.parameters.length > 0) paramArrows.push(node);
                } else if (ts.isNewExpression(node)) {
                    news.push(node);
                }
                ts.forEachChild(node, walk);
            };
            walk(unwrap(prop.initializer));
            if (paramArrows.length > 0 && news.length > 0) {
                const params = paramArrows.map((a) => a.parameters.map((p) => p.getText(sf)).join(", ")).join("；");
                result.violations.push({ rule: "②行体按参数现造", rel, line: lineOf(sf, paramArrows[0]), what: rowName, why: `行体里带参数的箭头在 new 对象（${clip(params)}）——「行缓存一个函数、调用时按参数现造」不合规：改成一个无参的行，经常变的值（rootPath 等）改成被造类的方法参数，由调用方每个方法传进来` });
            }
            for (const ne of news) {
                const target = newTargetName(ne) ?? "?";
                for (const arg of ne.arguments ?? []) {
                    if (hasNewInValue(arg)) {
                        result.violations.push({ rule: "②行体嵌套new", rel, line: lineOf(sf, arg), what: `${rowName}：new ${target}(… new …)`, why: "行体里把现造的依赖塞进另一个类的构造函数（new 甲(new 乙(…))）——被传的那个依赖改成在被造的类里用取值属性自己取" });
                    }
                    if (hasPickupInValue(arg)) {
                        result.violations.push({ rule: "②行体取件进构造", rel, line: lineOf(sf, arg), what: `${rowName}：new ${target}(${clip(arg.getText(sf))})`, why: "行体里把取件调用（CoreContainer.get / CoreServices.get / Services.get / tx.get / this.repos.get）的返回值传进构造函数——被取的依赖改成在被造的类里用取值属性自己取" });
                    }
                }
                if (target !== "?") result.newRowClasses.push({ name: target, rel, line: lineOf(sf, ne) });
            }
        }
    }
    return result;
}

/** 规则①：行表行体 new 出的类，声明处构造函数必须零参（找不到声明也算违规——行不能挂在死类上）。 */
export function scanRowClassCtors(config: EndConfig, newRowClasses: RowBodyScanResult["newRowClasses"]): Violation[] {
    const index = indexTree(config);
    const out: Violation[] = [];
    for (const row of newRowClasses) {
        const decls = index.byName.get(row.name);
        if (decls == null || decls.length === 0) {
            out.push({ rule: "①行表类无声明", rel: row.rel, line: row.line, what: row.name, why: "行表 new 的类在该端生产源码里找不到声明——行挂在已删除 / 改名的类上" });
            continue;
        }
        for (const d of decls) {
            if (d.paramTexts.length > 0) {
                out.push({ rule: "①行表类构造参数", rel: d.rel, line: d.line, what: `${row.name}：constructor(${clip(d.paramTexts.join(", "))})`, why: "行表里的类构造函数必须不收任何参数——依赖改成取值属性（用的时候才取件），调用那一刻才知道的值（rootPath、tx、会话号）改成方法参数，由调用方每个方法传进来" });
            }
        }
    }
    return out;
}

/** 规则③：服务目录与管理器目录下所有类的构造参数按「import 来源目录」判受限；options 形状往里看一层；默认值现造 / 现取同红。
 *  放行清单里的值对象 / 错误类跳过——它们的构造参数是调用数据本身（装会话号、包 base 会话），
 *  依赖面由 scanAllowlist 的清单自检（存储 / 取件族禁入、对象族只认类实例）兜住。 */
export function scanCtorParamTypes(config: EndConfig): Violation[] {
    const out: Violation[] = [];
    for (const tree of [...config.serviceDirs, ...config.managerDirs]) {
        for (const abs of walkSources(join(config.srcRoot, tree))) {
            const rel = relFrom(config.srcRoot, abs);
            const sf = parseSourceFile(abs);
            const visit = (node: ts.Node): void => {
                if (ts.isClassDeclaration(node) && node.name != null && !config.allowlist.includes(node.name.text)) {
                    const ctor = findCtor(node);
                    if (ctor != null) {
                        for (const param of ctor.parameters) {
                            for (const f of ctorParamFindings(config, abs, sf, param)) {
                                const isValue = f.kind === "现造" || f.kind === "现取";
                                out.push({
                                    rule: isValue ? `③构造参数默认值${f.kind}` : `③构造参数类型·${f.kind}`,
                                    rel,
                                    line: lineOf(sf, param),
                                    what: `${node.name.text}：constructor(… ${clip(param.getText(sf))})`,
                                    why: `服务 / 管理器目录下的类构造函数不收依赖——${f.path.length > 0 ? `参数类型 ${f.path} 命中${f.kind}` : `参数命中${f.kind}`}（${f.text}）；依赖改成取值属性（用的时候才取件），调用那一刻才知道的值改成方法参数`,
                                });
                            }
                        }
                    }
                }
                ts.forEachChild(node, visit);
            };
            ts.forEachChild(sf, visit);
        }
    }
    return out;
}

/** 规则④：管理器目录下的类在生产代码里只许行表 new（行表文件豁免、放行清单豁免），其余命中即红。 */
export function scanManagerNews(config: EndConfig): { violations: Violation[]; managerClassCount: number } {
    const index = indexTree(config);
    const rowTableAbs = new Set(config.rowTables.map((t) => t.abs));
    const violations: Violation[] = [];
    for (const root of [config.srcRoot, ...(config.extraNewScanRoots ?? [])]) {
        for (const abs of walkSources(root)) {
            if (rowTableAbs.has(abs)) continue;
            const sf = parseSourceFile(abs);
            const shown = relFrom(config.srcRoot, abs);
            const imports = collectImports(sf);
            const visit = (node: ts.Node): void => {
                if (ts.isNewExpression(node)) {
                    const local = newTargetName(node);
                    if (local != null) {
                        const original = imports.named.get(local)?.imported ?? local;
                        if (index.managerNames.has(original) && !config.allowlist.includes(original)) {
                            violations.push({
                                rule: "④生产代码new管理器类",
                                rel: shown,
                                line: lineOf(sf, node),
                                what: `new ${original}(…)`,
                                why: `管理器目录（${config.managerDirs.join("、")}）下的类只许登记成内部行（行名 = 类名小驼峰，行体 () => new 类()，构造函数清空）后在行表里 new——这里改成取值属性取内部行，它要的依赖用取值属性取、调用期才知道的值改方法参数；纯值对象 / 错误类才可进守卫文件里的放行清单（新增要过人）`,
                            });
                        }
                    }
                }
                ts.forEachChild(node, visit);
            };
            ts.forEachChild(sf, visit);
        }
    }
    return { violations, managerClassCount: index.managerNames.size };
}

/** 放行清单自检：清单条目必须真是管理器目录下「构造参数零依赖」的值对象 / 错误类——清单走私依赖时红（新增要过人的机械面）。 */
export function scanAllowlist(config: EndConfig): Violation[] {
    const index = indexTree(config);
    const out: Violation[] = [];
    for (const name of config.allowlist) {
        const decls = index.byName.get(name);
        if (decls == null || decls.length === 0) {
            out.push({ rule: "④放行清单条目无声明", rel: "-", line: 0, what: name, why: "放行清单里的类在该端生产源码里找不到声明——清单记错了名" });
            continue;
        }
        for (const d of decls) {
            if (!config.managerDirs.some((tree) => d.rel === tree || d.rel.startsWith(tree + "/"))) {
                out.push({ rule: "④放行清单条目不在管理器目录", rel: d.rel, line: d.line, what: name, why: `放行清单只收管理器目录（${config.managerDirs.join("、")}）下的值对象与错误类` });
                continue;
            }
            const sf = parseSourceFile(d.abs);
            const cls = findClassDeclaration(sf, name);
            const ctor = cls != null ? findCtor(cls) : null;
            if (cls == null || ctor == null) continue;
            for (const param of ctor.parameters) {
                for (const f of ctorParamFindings(config, d.abs, sf, param, new Set(index.byName.keys()))) {
                    out.push({ rule: "④放行清单条目带依赖构造参数", rel: d.rel, line: lineOf(sf, param), what: `${name}：constructor(… ${clip(param.getText(sf))})`, why: `放行清单只收「零依赖构造参数」的值对象与错误类——该条目命中${f.kind}（${f.text}）；清单新增要过人，带依赖的类不收` });
                }
            }
        }
    }
    return out;
}

export interface ScanEndResult {
    violations: Violation[];
    rowCount: number;
    rowNewClassCount: number;
    managerClassCount: number;
}

/** 四条规则 + 放行清单自检一次跑全（解析器失效时会红 / 计数为 0，不会静默空扫）。 */
export function scanEnd(config: EndConfig): ScanEndResult {
    const rows = scanRowBodies(config);
    const ctors = scanRowClassCtors(config, rows.newRowClasses);
    const params = scanCtorParamTypes(config);
    const news = scanManagerNews(config);
    const allow = scanAllowlist(config);
    return {
        violations: [...rows.violations, ...ctors, ...params, ...news.violations, ...allow],
        rowCount: rows.rowCount,
        rowNewClassCount: rows.newRowClasses.length,
        managerClassCount: news.managerClassCount,
    };
}
