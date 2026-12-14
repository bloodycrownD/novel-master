---
name: nm-tmp-rule
description: novel-master 代码优化的临时准则（nm tmp rule）。负责人逐条点评代码时定下的规矩，还没并入 nm-code-style，之后优化、重构、清理、点评代码都用它。凡是改 novel-master 的代码（核心包 packages/core 或两端 apps/mobile、apps/desktop），或者要决定「这个东西放哪、叫什么、要不要做成行、事务怎么写、分支怎么摆、要不要抽方法」，先读本文件再动手——哪怕只是改一个方法。负责人说了「不着急」「慢慢改」时更要照这里来，不要照旧惯例写。
---

# nm 代码优化临时准则（nm tmp rule）

这里是负责人 2026-12-14 ~ 12-15 逐条点评代码时定下的规矩。它是**临时**的：稳定下来的条目会并入
`nm-code-style`，并入后从这里删。在并入之前，它的效力等同于 `nm-code-style`，两者冲突时以本文件为准
（本文件更新）。

每条规矩后面标了来历：`已落脚本` 表示 `nm-style` 已经会拦；`未落脚本` 表示目前靠人看。
新增规矩直接往对应小节里加一条，写清「规矩 + 为什么 + 一个真实例子」，并在文末的反例表里
补上引发它的那次错误。

读法：先看第 0 节（最容易犯的），再按手头的活挑小节。例子都取自本仓真实改动，不是编的。

---

## 0. 先判断，别套惯例

这一节是其余所有规矩的根。下面的反例全是同一个毛病：**拿「以前这么写」代替「这东西是干什么的」**。

- 行表里有先例，就把它做成行 → `Transactional`、`ProjectCopyGuard` 都做错过。
- 上一轮有装饰器，就留着装饰器 → `@Transactional` 是个空壳，留了好几轮。
- 两处重复就抽方法 → `ensureProjectDirs`、`ChatEntity.trim` 都被退回。
- 这么写过，下一轮还这么写 → `if` 风格连错两次。

动手前先回答三个问题：它是原子能力还是复合能力？它的状态要不要跨实例、跨代保留？调用方为了
迁就它多写了什么？答不上来就先别写。

被纠正时，先用一句话复述自己的理解再改。两次纠正都说明理解还偏了，不要第三次凭感觉改。

---

## 1. 归属：东西住哪、归谁管

### 1.1 层看职责，不看名字

管理器层的原子能力接口不许叫 `XxxService`；`Service` 只留给 `api/service` 下对管理器做编排的复合
能力。四层：repo 读写、manager 是 repo 的组合（原子能力，可有限互调）、service 是 manager 的编排
（对外，互不调用）、component 纯计算。名字和层对不上时**改名字**，不要靠注释解释。
例：`VfsService`、`WorkplaceService` 住管理器层，名字错了；`HeuristicTokenCounter` 被三个管理器复用，
是原子能力，不是驱动。

### 1.2 一个功能的东西住一个目录

`project` 的模型、服务、管理器、仓储端口、仓储实现全在各自的 `project/` 下，不再有东西留在 `chat/`
里。新加功能照此；发现哪个功能的零件散在别处，搬。
例：`api/model/project/`、`api/service/project/`、`internal/domain/manager/project/`、
`internal/domain/repo/project/`。

### 1.3 不托管的东西不要做成行

一个对象做成登记表的行，前提是它**有要跨代保留的状态**，或者**调用方需要按行名换掉它**。两样都不占
的，做成普通对象或管理器自己的字段。`Transactional` 全应用一个、连接用的时候才取，是普通对象；
`ProjectCopyGuard` 只有一个管理器用，是那个管理器的字段。
例：`private readonly copyingIds = new Set<string>();`

### 1.4 实例上的状态想清楚「事务内外要不要共用」

事务范围容器会为一个管理器造出事务内、事务外两个实例，实例字段各一份。放实例字段的前提是**用到
这个状态的方法只从一边进入**。前提成立才放字段，并把前提写进类的头注释；不成立就挪到常驻行。
例：`copy` 只从事务外实例进入，所以在途集合可以是字段。

### 1.5 两端风格对齐，别各写各的

- 都是「容器 + 行」：手机端 `Container`，核心包 `CoreContainer`。
- 仓储行名两边都是小驼峰全称：`projectRepository`、`sessionRepository`。
- 仓储端口的类型叫 `XxxPort`（手机端先改的，核心包已跟；还剩 `WorkplaceRepository`、
  `SessionKkvRepository` 因撞名未改）。
- 核心包仓储实现类还叫 `SqliteXxxRepository`，手机端叫 `XxxRepository`——**未统一，待定**。

---

## 2. 事务怎么写

### 2.1 落不落进事务，看实例从哪个容器取出

事务回调收到的是范围容器（`scope`），从它取到的管理器是事务内实例，它取到的仓储绑在事务连接上。
所以方法签名里**不带**任何事务参数：没有 `tx`、没有 `repos: TxRepositories`、没有
`xxxInTransaction(repos, ...)` 这种孪生方法，也没有标注。开事务只有一个入口 `Transactional.execute`，
它不是行。
```ts
return Outcome.toResult(await Transactional.execute(async (scope) => {
    await scope.get("projectRepository").insert(project);
    const dirs = await scope.get("parentDirs").ensureDirs(VfsRoots.projectDirs(project.id));
    if (dirs.ok) {
        return new Completed(project);
    }
    return new Failed(dirs.error);
}));
```
要让一个管理器能进事务：把它登进范围名单 `CORE_SCOPE_KEYS`、继承 `ManagerBase`，依赖一律
`this.container.get("行名")`。存量里按参数收取件口的方法记在事务写法守卫的账本里，迁一个删一个。

### 2.2 回调里不抛错，分支用 `new`

成败中断写成返回 `Outcome` 的四个分支，它们是只有构造的类：`new Completed(v)`、`new Failed(e)`、
`new Cancelled(r)`、`new Replaced()`。不写 `{ kind: "failed", error: e }` 这种字面量。
`Result` 保持 `Result.ok(x)` / `Result.err(e)`。

---

## 3. 写法

### 3.1 调用方不为仓储的形状多写一步 —— 未落脚本

先 `insert` 再 `updateAgentConfig`，是因为 `insert` 没带上该带的列；`for` 循环里逐个查，是因为仓储
没给批量口。遇到这种别扭**改仓储**，别在调用方绕：该一条语句的一条语句，该批量的批量。
例：`insert(project, agentConfigJson?)`；`countActiveByProjectIds(ids)`、`deleteByProjectIds(ids)`、
`listAllByProject(ids)`。顺带：字符串不可变，`JSON.stringify(JSON.parse(s))` 是白写。

### 3.2 写法上的小重复：先内联，再看要不要抽 —— 未落脚本

两处使用的三行代码不值得抽方法，直接写两遍。抽的线是「它有没有自己的名字和含义」：表达一条领域
规则的留下（`VfsRoots.projectDirs(projectId)` = 项目有哪些目录），只是「重复了两次」的删掉
（`ensureProjectDirs`、`ChatEntity.trim`、`ChatEntity.notFound`）。没有现成工具函数时内联，别为了一行
`trim` 造一个工具。

### 3.3 同一组数据，要么是裸值，要么是只有构造的类 —— 未落脚本

模型不要停在「接口 + 对象字面量」中间：构造要写五行、改名要展开一次。改成只有构造的类，用
**构造函数重载**区分「新建」和「已有」，不要另造 `create` / `renamed` 静态方法当壳。
```ts
new Project(name);                                        // 新建：id 现生成，时间取当前
new Project(id, name, createdAtMs, updatedAtMs);          // 已有的一行
```
只有公开字段、没有方法的类，JSON 往返之后的普通对象在类型上照样算数，跨进程传递不受影响——
`Outcome` 的四个分支就是这么改的。

### 3.4 名字写全，带层的后缀 —— 未落脚本

局部变量写全称：`projectRepository`、`sessionRepository`、`sessionRunStateRepository`，不写 `projects`、
`sessions`、`runStates`。类的名字要能看出它是哪一层：`VfsTreeCopyManager`、`LiveHeadRevisionSeedManager`，
行名跟着类名走。

### 3.5 常量数组展开 —— 未落脚本

同一个常量序列出现两次，收成一处有名字的东西（通常是模型上的一个函数），调用处一行。
例：`ensureDirs(VfsRoots.projectDirs(project.id))`。

### 3.6 分支按长短放 —— 已落脚本（`nm-style branch --gate`）

长的内容进 `if`，短的留外面，**不按「提前返回 / 后返回」机械分**。两边都只有一条短 `return` 的写成
三元。「长 / 短」按行数比，比的是 `if` 体和它后面同层到块尾的那段（最后一条得是 `return` / `throw`）。
入口处的参数校验同样照此办理。
```ts
// 写反了：短的占了 if，长的留在外面
if (trimmed.length === 0) {
    return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
}
const existing = await this.getById(id);
…（长主体）…

// 对的
if (trimmed.length !== 0) {
    const existing = await this.getById(id);
    …（长主体）…
}
return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));

// 两边都短：三元
return project != null && !(await projectRepository.isDeleted(id)) ? Result.ok(project) : Result.err(notFound);
```
单语句的 `if` 也带花括号。存量在 `scripts/branch-baseline.json`，只许降不许升；豁免写
`// nm-style: keep-branch — 理由`。

---

## 4. 怎么干

- **批量改用脚本**：重命名、搬文件、改导入，写成一次跑完的脚本，跑完只看类型检查。别手改几十个文件。
- **验证口径听当次的**：负责人说过「先只看编译」「不着急过测试」，就只跑三端 `tsc`，把欠的测试记下
  来，不要自作主张跑全量，也不要偷偷放宽断言。
- **不扩大范围**：被点名改什么就改什么。发现相邻的问题，记下来报告，不顺手改。
- **删东西之前先数调用方**：只剩一个调用方的方法，问要不要删；有多个的，别动。

---

## 5. 反例表（每次纠正补一行）

| 我当时做的 | 负责人的意思 | 对应规矩 |
| --- | --- | --- |
| `VfsService` 想挪到 `api/service` | 它是原子能力，名字错了 | 1.1 |
| 把 `Transactional`、`ProjectCopyGuard` 做成行 | 没有跨代状态就不是行 | 1.3 |
| 留着空的 `@Transactional`、`tx` 参数、`xxxInTransaction` | 事务归属看实例来源 | 2.1 |
| `insert` 后再 `updateAgentConfig`；`for` 循环逐个查 | 该改仓储，不是调用方绕 | 3.1 |
| 两处使用就抽 `ensureProjectDirs`；为 `trim` 造 `ChatEntity` | 小重复先内联 | 3.2 |
| `ChatProject.create()`、`.renamed()` 静态方法 | 用构造函数重载 | 3.3 |
| `if` 风格：先理解成「成功进 if」，又把「开头短校验提前返回」当合规 | 长的进 if，短的留外面 | 3.6 |
| 搬完服务、管理器就报「project 迁出 chat 完成」 | 模型和仓储还在 chat 下 | 1.2 |
| 报「AesGcm 搬迁完成」但没落地 | 没核实的不报完成 | 4 |

---

## 6. 还没定的

- 核心包仓储实现类要不要去掉 `Sqlite` 前缀，和手机端的 `XxxRepository` 对齐。
- `WorkplaceRepository`、`SessionKkvRepository` 改名要先处理撞名的 `WorkplacePort`、`SessionKkvPort`。
- `project-agent-config` 两个文件还在 `model/chat` 下。
- 分支规则存量 2264 处怎么清、先清哪。
