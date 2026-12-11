// nm-parallel-dev 工作流脚本骨架。复制到 .zcode/workflow-drafts/<任务名>.dwf.ts 后按注释替换。
// 提交前先用 Skill 工具加载 dynamic-workflows。

interface Finding {
    where: string;
    what: string;
    evidence: string;
    status: "verified" | "unconfirmed";
    severity: "low" | "medium" | "high";
}
interface Done {
    summary: string;
    deviations: string[];
    checks: string[];
}
interface GateSpec { name: string; code: string; timeoutMs: number }
interface GateResult { ok: boolean; name: string; out: string }

const WT = "D:/worktree/<工作区名>";
const MAIN = "D:/Dev/Js/novel-master";
const CORE = WT + "/packages/core";

function gate(code: string, timeoutMs: number) {
    return world.run("node", ["-e", code], { timeoutMs });
}
const tail = "const {spawnSync}=require('child_process');";
// TODO 按任务补全各检查项，写法见 references/script-patterns.md「检查项怎么写」
const BUILD = tail + "/* 删 tsbuildinfo → npm run clean → npm run build */";
const TESTS = tail + "/* node scripts/run-tests.mjs */";
const GATE_SPECS: GateSpec[] = [
    { name: "核心包清空后重建", code: BUILD, timeoutMs: 900_000 },
    { name: "核心包全量测试", code: TESTS, timeoutMs: 2_400_000 },
    // …其余检查项
];
const RERUN_HINTS = "重跑办法（只跑你负责的那一项，不要跑全量）：\n- …";

const LINE_RULES = [
    // 见 references/script-patterns.md「并行纪律」，原样抄七条
];

async function commitPaths(label: string, paths: string[]): Promise<string> {
    await world.run("git", ["-C", WT, "add", "-A", "--", ...paths]);
    const staged = await world.run("git", ["-C", WT, "diff", "--cached", "--name-only"]);
    const count = staged.stdout.split(/\r?\n/).filter((l) => l.trim() !== "").length;
    if (count === 0) return "里程碑跳过（这些路径下没有改动）：" + label;
    const c = await world.run("git", ["-C", WT, "commit", "-m", "refactor(<scope>): milestone - " + label]);
    if (c.exitCode !== 0) return "里程碑提交 " + label + " 失败：" + (c.stderr || c.stdout).slice(0, 500);
    const h = await world.run("git", ["-C", WT, "rev-parse", "--short", "HEAD"]);
    return "里程碑提交 " + label + "：" + h.stdout.trim() + "（" + count + " 个文件）";
}

async function rebuildCoreOnly(stage: string): Promise<void> {
    const r = await gate(BUILD, 900_000);
    log(stage + "：核心包清空重建" + (r.exitCode === 0 ? "通过；不跑测试，问题留给统一收口" : "没过；不修，留给统一收口"));
}

async function runAllGates(stage: string, only?: string[]): Promise<GateResult[]> {
    const wanted = GATE_SPECS.filter((g) => !only || only.includes(g.name));
    const failed: GateResult[] = [];
    const build = wanted.find((g) => g.name === GATE_SPECS[0].name);
    const rest = wanted.filter((g) => g.name !== GATE_SPECS[0].name);
    if (build) {
        const r = await gate(build.code, build.timeoutMs);
        if (r.exitCode !== 0) return [{ ok: false, name: build.name, out: r.stdout + r.stderr }];
    }
    const results = await Promise.all(rest.map((g) => gate(g.code, g.timeoutMs)));
    rest.forEach((g, i) => {
        if (results[i].exitCode !== 0) failed.push({ ok: false, name: g.name, out: results[i].stdout + results[i].stderr });
        else log("通过：" + g.name);
    });
    return failed;
}

async function closeOut(stage: string): Promise<GateResult> {
    let failed = await runAllGates(stage);
    for (let round = 0; round < 8 && failed.length > 0; round++) {
        log(stage + "第 " + (round + 1) + " 轮并行修复，没过的是：" + failed.map((f) => f.name).join("、"));
        await Promise.all(
            failed.map((f, i) =>
                agent(`收口修复者-${stage}-第${round + 1}轮-${i + 1}`).ask<Done>(
                    "下面这一项检查没过，你只负责把它修到通过，别的检查项有别人在同时修。\n没过的检查：" + f.name + "\n输出：\n" + f.out.slice(0, 16000) + "\n" + RERUN_HINTS + "\n" +
                    "要求：只修真问题；不许删测试、不许弱化断言、不许改成 any、不许缩小守卫范围；每次编辑前重读文件；修完只重跑这一项；分不清是测试错了还是代码错了就停下来升级提问。\n",
                ),
            ),
        );
        failed = await runAllGates(stage, failed.map((f) => f.name));
    }
    if (failed.length === 0) return { ok: true, name: "", out: "" };
    return { ok: false, name: failed.map((f) => f.name).join("、"), out: failed.map((f) => f.out).join("\n") };
}

// ---------- 一、方案审查循环 ----------
phase("写方案并审查");
// TODO：撰写者 → 多路只读审查 → 有阻断项就修订再审（最多五轮）

// ---------- 二、前置步（只有真依赖才单独成步）----------
phase("前置改动");
// TODO：完成后 await rebuildCoreOnly("…")，再提交

// ---------- 三、大并行开发 ----------
phase("并发开发");
const group = async (label: string, paths: string[], members: PromiseLike<Done>[]) => {
    const r = await Promise.all(members);
    log(await commitPaths(label, paths));
    return r;
};
// TODO：按目录/业务域拆，一条条目一个人；各组同时开跑，不要 await 完一组再开下一组
const results = await Promise.all([
    group("line-a", ["packages"], [agent("执行者-a1").ask<Done>("…\n" + LINE_RULES.join("\n"))]),
    group("line-b", ["apps/mobile"], [agent("执行者-b1").ask<Done>("…\n" + LINE_RULES.join("\n"))]),
]);

// ---------- 四、落共享文件申报 ----------
phase("落共享文件申报");
// TODO：一个人把各线申报的守卫、基线、配置改动统一落进去

// ---------- 五、统一收口 ----------
phase("统一收口");
const firstClose = await closeOut("开发完成后");
if (firstClose.ok) log(await commitPaths("dev-complete", ["."]));

// ---------- 六、多路复核 ----------
phase("多路复核");
const TARGETS: { name: string; prompt: string }[] = [
    // TODO：每个验收目标一路，提示里写清查什么、给证据的方式
];
const reviews = await Promise.all(TARGETS.map((t) =>
    agent("复核员-" + t.name, { system: "你只读代码做核对，不改任何文件。用 grep 与 git diff 给证据。" }).ask<Finding[]>(t.prompt),
));
const findings = reviews.flat();
const serious = findings.filter((f) => f.severity !== "low");
if (serious.length > 0) {
    await agent("复核问题修复者").ask<Done>("逐条处理：成立的修掉，不成立的说明为什么不成立。\n" + JSON.stringify(serious, null, 1));
}
const lastClose = await closeOut("复核修复后");
if (lastClose.ok) log(await commitPaths("review-fixes", ["."]));

// ---------- 七、报告 ----------
for (const f of findings) report({ stage: "独立复核", ...f, status: "unconfirmed" });
await artifact.markdown("report", "# <任务名>报告\n\n- 统一收口通过：" + (firstClose.ok ? "是" : "否") + "；复核修复后通过：" + (lastClose.ok ? "是" : "否") + "\n", { title: "<任务名>报告", primary: true });
