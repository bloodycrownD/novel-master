# 脚本各段的现成写法

配合 `assets/workflow-template.dwf.ts` 用。下面的片段都在真实运行过的工作流里验证过。

## 类型

```ts
interface Finding {
    /** 文件路径加行号，例如 packages/core/src/api/chat.ts:47。 */
    where: string;
    /** 一句话说明发现了什么。 */
    what: string;
    /** 证据：读到的代码行，或跑的命令与输出。 */
    evidence: string;
    /** 经独立复核员或脚本检查确认属实才是 verified，否则 unconfirmed。 */
    status: "verified" | "unconfirmed";
    /** 严重程度。high 只留给会丢数据、崩溃或算错结果的问题。 */
    severity: "low" | "medium" | "high";
}
interface Done {
    /** 做了什么，一两句。 */
    summary: string;
    /** 与方案的偏离，每条写清偏离了什么、为什么。没有就空数组。 */
    deviations: string[];
    /** 跑过的检查命令与结果（尾部几行）。 */
    checks: string[];
}
```

## 并行纪律（LINE_RULES）

```ts
const LINE_RULES = [
    "并行纪律：此刻有十几个人同时在别的地方改代码。只改你这条线范围内的文件，范围外的文件一个字符都不许动；发现范围外的东西必须跟着改才能通过检查，不要改，把它写进 summary 的『需要别人改』清单（文件、要改什么、为什么）。",
    "唯一的例外：你搬走了某个文件，而别的文件（包括别人范围内的）还引用着它的旧路径。这时只许改那一行 import 或 require 路径，改之前先把那个文件重新读一遍，不许顺手改别的。别人也可能这样改你范围内文件的引用行，所以你每次编辑前都要重新读文件；编辑工具报文件内容对不上时，重新读再改。",
    "共享文件（守卫测试、各种基线表与 allowlist、jest 与 metro 与 tsconfig 配置、package.json、knip 配置）不许直接改：把你需要加的断言、需要调的基线数字、需要改的配置写进 summary 的『共享文件申报』清单，最后由一个人统一落进去。",
    "并行期间不要跑全量检查，只跑你自己范围的检查。做类型检查时如果报找不到核心包下的模块，那是别人正在重建产物，等几分钟重跑，不要去『修』它。",
    "机械性的搬运鼓励用 Python 脚本做（git mv 或脚本搬文件、批量改引用路径、按对照表替换、生成基线表），不必逐个文件手改，也不必为此请示；脚本必须按字节读写、保持每个文件原有的换行符，只动你范围内的文件，改完抽查确认只有预期的行变了。涉及逻辑判断的改动（函数体、断言、守卫规则）仍然用编辑工具逐处改。",
    "行为一律不变，不许削弱任何测试与断言，不许删除或改写 nm-style:、nm-throw: 这类标记本身。",
    "交卷之前把你负责的范围重新扫一遍：别人可能又往你的目录搬了新文件，新文件同样要做你该做的清理。",
];
```

## 按条目分片：一条条目一个人

```ts
const shards: string[][] = [];
const width = Math.min(12, Math.max(1, items.length));
for (const [i, it] of items.entries()) (shards[i % width] ??= []).push(it);
const done = await Promise.all(
    shards.map((shard, si) =>
        agent(`执行者-${si + 1}`).ask<Done>(
            "按下面这些条目执行。条目：\n" + JSON.stringify(shard, null, 1) +
            "\n注意：之前有人可能已经为这些条目干过，工作区里有半成品。先打开涉及的文件看现状，做完的不要重做，做了一半的补完。只做你分到的条目，做完立刻交卷。\n" + LINE_RULES.join("\n"),
        ),
    ),
);
```

被打断重来时，新来的人接着磁盘上的半成品做，所以提示里要写「先看现状」。

## 一片人交卷就提交：按目录提交

并行期间不能全量 `git add`，会把别人做了一半的东西卷进去。

```ts
async function commitPaths(label: string, paths: string[]): Promise<string> {
    await world.run("git", ["-C", WT, "add", "-A", "--", ...paths]);
    const staged = await world.run("git", ["-C", WT, "diff", "--cached", "--name-only"]);
    const count = staged.stdout.split(/\r?\n/).filter((l) => l.trim() !== "").length;
    if (count === 0) return "里程碑跳过（这些路径下没有改动）：" + label;
    const c = await world.run("git", ["-C", WT, "commit", "-m", "refactor(scope): milestone - " + label]);
    if (c.exitCode !== 0) return "里程碑提交 " + label + " 失败：" + (c.stderr || c.stdout).slice(0, 500);
    const h = await world.run("git", ["-C", WT, "rev-parse", "--short", "HEAD"]);
    return "里程碑提交 " + label + "：" + h.stdout.trim() + "（" + count + " 个文件）";
}
```

某条线交卷时提交（`ask` 返回的不是 `Promise`，所以类型写 `PromiseLike`）：

```ts
const group = async (label: string, members: PromiseLike<Done>[]) => {
    const r = await Promise.all(members);
    log(await commitPaths(label, ["apps/mobile"]));
    return r;
};
// 各组同时开跑，互不等待；别写成「await 完第一组再开第二组」，那是降低并发
const all = await Promise.all([group("mobile-a", [...]), group("mobile-b", [...])]);
```

一条线内部有先后依赖的几步，每步做完提交一次。

## 阶段之间：只重建产物，不验证

```ts
async function rebuildCoreOnly(stage: string): Promise<void> {
    // BUILD：删 packages/core 下的 *.tsbuildinfo → npm run clean → npm run build
    const r = await gate(BUILD, 900_000);
    log(stage + "：核心包清空重建" + (r.exitCode === 0 ? "通过；这一步不跑测试，问题留给最后统一收口" : "没过；这一步不修，留给最后统一收口"));
}
```

## 统一收口：检查并发跑、修复者并发修

```ts
interface GateSpec { name: string; code: string; timeoutMs: number }
interface GateResult { ok: boolean; name: string; out: string }

const GATE_SPECS: GateSpec[] = [
    { name: "核心包清空后重建", code: BUILD, timeoutMs: 900_000 },
    { name: "其余各包构建", code: SIBLINGS, timeoutMs: 1_800_000 },
    { name: "生成物一致性", code: GEN, timeoutMs: 600_000 },
    { name: "核心包全量测试", code: TESTS, timeoutMs: 2_400_000 },
    { name: "公开面归属检查", code: OWN, timeoutMs: 600_000 },
    { name: "风格检查（相对主线零新增）", code: STYLE, timeoutMs: 900_000 },
    { name: "桌面端类型检查", code: appTypecheck("desktop", "typecheck"), timeoutMs: 1_200_000 },
    { name: "桌面端渲染层类型检查", code: appTypecheck("desktop", "typecheck:renderer"), timeoutMs: 1_200_000 },
    { name: "手机端类型检查", code: MOBILE_TSC, timeoutMs: 1_200_000 },
    { name: "桌面端全量测试", code: DESKTOP_TESTS, timeoutMs: 2_400_000 },
    { name: "手机端全量测试", code: MOBILE_JEST, timeoutMs: 2_400_000 },
];

/** 全部检查同时发出去（核心包构建先行），返回没过的；传 only 就只重跑指定项。 */
async function runAllGates(stage: string, only?: string[]): Promise<GateResult[]> {
    const wanted = GATE_SPECS.filter((g) => !only || only.includes(g.name));
    const failed: GateResult[] = [];
    const build = wanted.find((g) => g.name === GATE_SPECS[0].name);
    const rest = wanted.filter((g) => g.name !== GATE_SPECS[0].name);
    if (build) {
        const r = await gate(build.code, build.timeoutMs);
        if (r.exitCode !== 0) return [{ ok: false, name: build.name, out: r.stdout + r.stderr }]; // 产物不可信，其余不跑
    }
    const results = await Promise.all(rest.map((g) => gate(g.code, g.timeoutMs)));
    rest.forEach((g, i) => {
        if (results[i].exitCode !== 0) failed.push({ ok: false, name: g.name, out: results[i].stdout + results[i].stderr });
        else log("通过：" + g.name);
    });
    return failed;
}

/** 统一收口：没过的每一项各派一个修复者同时修 → 只重跑没过的 → 直到全过。 */
async function closeOut(stage: string): Promise<GateResult> {
    let failed = await runAllGates(stage);
    for (let round = 0; round < 8 && failed.length > 0; round++) {
        log(stage + "第 " + (round + 1) + " 轮并行修复，没过的是：" + failed.map((f) => f.name).join("、"));
        await Promise.all(
            failed.map((f, i) =>
                agent(`收口修复者-${stage}-第${round + 1}轮-${i + 1}`).ask<Done>(
                    "下面这一项检查没过，你只负责把它修到通过，别的检查项有别人在同时修。\n没过的检查：" + f.name + "\n输出：\n" + f.out.slice(0, 16000) + "\n" + RERUN_HINTS + "\n" +
                    "要求：\n" +
                    "1. 只修真问题。不许删测试、不许跳过或弱化断言、不许把类型改成 any、不许为了让检查变绿而缩小守卫的检查范围；守卫因为结构已经变了而需要跟着改的，必须仍然检查原来那件事。\n" +
                    "2. 每次编辑前重新读文件，只改与这一项失败直接相关的行。\n" +
                    "3. 修完只重跑你负责的这一项检查，确认通过就交卷。\n" +
                    "4. 判断不了是不是测试本身写错了的，停下来升级提问，不要自行取舍。\n",
                ),
            ),
        );
        failed = await runAllGates(stage, failed.map((f) => f.name));
    }
    if (failed.length === 0) return { ok: true, name: "", out: "" };
    return { ok: false, name: failed.map((f) => f.name).join("、"), out: failed.map((f) => f.out).join("\n") };
}
```

`RERUN_HINTS` 是一张「每项检查怎么单独重跑」的命令表，见模板。

## 检查项怎么写

每项是一个用 `node -e` 跑的小脚本，只打印有用的尾部行，靠退出码判定。

```ts
function gate(code: string, timeoutMs: number) {
    return world.run("node", ["-e", code], { timeoutMs });
}
const tail = "const {spawnSync}=require('child_process');";
const TESTS = tail + "const r=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:'" + CORE + "',encoding:'utf8',maxBuffer:1<<28});const o=(r.stdout||'')+(r.stderr||'');console.log(o.split('\\n').filter(l=>/^# (tests|pass|fail|cancelled|skipped)|^not ok/.test(l)).slice(-80).join('\\n'));process.exit(r.status===0?0:1);";
```

- 核心包构建：先删 `*.tsbuildinfo`，再 `npm run clean`、`npm run build`。
- 手机端类型检查：`node ../../node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json`（在 `apps/mobile` 下；tsc 和 jest 在仓库根的 node_modules）。
- 手机端全量测试：`node ../../node_modules/jest/bin/jest.js --maxWorkers=2`。
- 桌面端测试：`node scripts/run-tests.mjs`（在 `apps/desktop` 下；jest 在这里不可用）。
- 风格对比：一个比较器脚本，把工作区和主线的 `nm-style check` 输出按「规则 + 符号」对齐，只报工作区多出来的；豁免账每行 `规则|符号 理由`，汇总行放在输出最前两行（门禁截尾曾把失败行挤出视野）。

## 方案审查循环

```ts
phase("写方案");
const plan = await agent("方案撰写者").ask<Plan>("对照代码写执行方案…");
for (let round = 1; round <= 5; round++) {
    const reviews = await Promise.all(ANGLES.map((a) =>
        agent(`${a}-审查员-第${round}轮`, { system: "你只读代码做核对，不改任何文件。" }).ask<Finding[]>(a.prompt),
    ));
    const blockers = reviews.flat().filter((f) => f.severity === "high");
    if (blockers.length === 0) break;
    // 需要负责人裁决的：攒起来一次问；能自己定的直接改方案，再进下一轮
}
```

## 多路复核

```ts
const reviews = await Promise.all(TARGETS.map((t) =>
    agent("复核员-" + t.name, { system: "你只读代码做核对，不改任何文件。用 grep 与 git diff 给证据。" }).ask<Finding[]>(t.prompt + "\n" + LINE_RULES.join("\n")),
));
const serious = reviews.flat().filter((f) => f.severity !== "low");
```

## 报告

```ts
await artifact.markdown("report", lines.join("\n"), { title: "<任务名>报告", primary: true });
report({ stage: "<阶段>", where: WT, what: d, evidence: "执行者自述，未经复核", status: "unconfirmed", severity: "medium" });
```

## 汇报文档（每条线交卷前必写，结果类型带 docPath）

```ts
interface LineResult {
  /** 两三句话：这条线做完了什么。 */
  summary: string;
  /** 改动、新增、删除的文件路径（相对工作区根）。 */
  changedFiles: string[];
  /** 汇报文档的路径（相对工作区根），交卷前必须已经写好。 */
  docPath: string;
  /** 行为变化、拿不准的地方、越界改动；没有就空数组。 */
  notes: string[];
}

const HANDOFF = `
交卷前必做：把汇报文档写到 .zcode/handoffs/<主题>/<你的线名>.md（这个目录已被 git 忽略，不提交）。固定六段：
「做了什么」「最终形态」（新增/修改/删除的文件各一行一个，每个文件一句话；名字表落到哪几个名字）「行为变化」（原来怎样、现在怎样，没有写「无」）
「检查结果」（实际跑了什么命令、结果；没跑的明说）「没做完与待裁决」「接手提示」（入口文件的 路径:行、读代码顺序、坑）。
写给下一个接手的人看，每段三五条，不写过程流水账，事实以现在的代码为准。结果里 docPath 填这个路径。没写文档不算交卷。
`;

/** 交卷核对：文档不存在或内容太少，按空手交卷处理。 */
async function handoffOk(path: string): Promise<boolean> {
  try {
    const text = await files.read(path);
    return text.trim().length >= 300;
  } catch {
    return false;
  }
}

// 各线交卷后立刻核对；不成立的当作没做完，派一个人按 diff 补写文档。
const docs = await Promise.all(results.map((r) => handoffOk(r.docPath)));
for (const [i, r] of results.entries()) {
  report({ line: r.docPath, summary: r.summary, changedFiles: r.changedFiles, notes: r.notes, docOk: docs[i] });
}

// 后一波 / 修复者的任务书里拼上上游文档（只拼进还没开跑的线）：
// 先读这几份汇报文档再动手，不要从零探索：${upstream.map((r) => ROOT + "/" + r.docPath).join("、")}
```
