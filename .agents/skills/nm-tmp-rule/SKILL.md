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

已落脚本的条目由 `npm run check:tmp-rule` 把关（`nm-style tmp-rule --gate`）：管理器不发领域事件、服务类用方法、
注释不讲来历（日期 / 期数 / 原文件名）、文件名里的词要出现在导出里、测试钩子不进生产方法的参数、管理器方法的参数里
不带自己查得到的事实（按 contentHash / mtimeMs 这类名字认，是启发式）、文件名三条（1.7：组件文件名带功能后缀、`common` 根下不留散文件、`common/util` 只许一个词）。存量登记在 `scripts/tmp-rule-baseline.json`，只许降
不许升；确属例外在声明上方写 `// nm-style: keep-tmp-rule — 理由`（理由必填）。

读法：先看第 0 节（最容易犯的），再按手头的活挑小节。第 6 节是从 `nm-code-style` 抄来的常用速查，
内联、死代码、一行写完、错误走返回值这几类问题直接翻它。例子都取自本仓真实改动，不是编的。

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
`internal/domain/repository/project/`。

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
- 核心包仓储端口的类型叫 `XxxPort`，实现类叫 `XxxRepository`、文件 `xxx.repository.ts`（不带 `Sqlite`）。
  project、session 两个已经照此做完；其余实现的 `Sqlite` 前缀**未统一，待逐个服务清**。
- 模型名不带 `Chat` 前缀（`Project`、`Session`），服务实例的类型叫 `XxxService`，管理器叫 `XxxManager`，
  行名 `xxxManager`。
- **行名写全**：行名 = 类名首字母小写，服务行也一样——`DefaultVfsService` 的行叫 `vfsService`，不缩写成 `vfs`
  （短名看不出取出来的是哪一层的东西）。存量里 `projects`、`sessions`、`kkv`、`smartSortRule` 这类服务行的短名
  **未统一，待逐个服务清**。
- 服务类用**方法**，不用「属性存一个箭头函数」（`readonly list: Port['list'] = id => …` 这种）。（已落脚本）
  方法有名字、签名就在眼前，不用去端口文件里查这个属性是什么类型；入参的类型写在参数上。
- 迁一个服务是核心包和两端一起迁。只迁核心包不算迁完。
- **手机端的新规范（负责人 2026-12-17 定）：一个功能只有一个服务，不要再分仓储 / 管理器 / 服务三层。**
  手机端的仓储和管理器没有自己的职责（仓储只是一行转调核心包），只有手机端才做的事才留在服务里：
  选通道（会话内还是直接落盘）、文案和提示、手机端自己的内存状态。形状：一个文件
  `apps/mobile/src/api/<功能>/<功能>.service.ts`，一个类，`implements` 核心包导出的端口类型，不写端口文件、
  不写 `index.ts`；手机端多出来的成员直接加在类上。服务里用 `CoreServices.get('行名')` 取核心包的服务，
  不经过手机端仓储。仍然登记进 `Container`，行名 = 类名首字母小写。
  **适用范围：只用于重写过的功能（project、session、vfs、provider）；`lib` 里其余功能不重写，保持原样。**
  provider 的写法（2026-12-19）：服务商和已保存模型各一个类、各在自己的文件里（`api/provider/provider.service.ts`、`api/provider/provider-model.service.ts`），分别实现核心包的两个端口；手机端多出来的成员（把拉取结果等出来的 `fetchModels`、算展示文本的 `modelLabelText`）直接加在类上。原来 `lib/service/providers` 那个只做逐个方法转发的窗口删掉；界面经 `Container.get('providerService')` / `Container.get('providerModelService')` 取，「当前服务商 / 当前模型」属于工作区状态，经 `Container.get('state')` 取，会话的智能体配置经 `Container.get('sessionService')` 取。
  注意手机端的 `src/api` 是「访问核心包」的那一层，和核心包的 `api`（对外暴露）不是一回事。
  例：文件树 `apps/mobile/src/api/vfs/vfs.service.ts` 直接实现核心包的 `VfsService`，十三个方法逐个薄转发。

### 1.6 模型层只放数据，行为不放进去 —— 未落脚本

- `api/model` 下只放数据类型和常量。带行为的东西不放：错误 → 文案的翻译归 `api/common/errors`
  （收进现成的 `Errors` 对象，当一个成员），校验、映射、计算归 `internal/domain/component`。
- 无状态的纯函数不写顶层裸 `export function`，归 object namespace（`nm-code-style` §5.3、§9.7）；
  错误文案并入已有的 `Errors`，不另起一个函数。只有一个函数时也一样。
  例：`formatVfsErrorForUser` 曾被放在 `api/model/vfs` 下、写成裸函数 → 应是 `Errors.vfsMessageForUser(error)`。

### 1.7 组件文件名带功能后缀 —— 已落脚本（`nm-style tmp-rule --gate`，只看文件名）

`internal/domain/component` 下的文件名是「<对象>.<功能>.ts」：前面说它服务哪个对象（领域的缩写或名字），后面一个名词
说明这个组件**是什么**。组件是有明确功能的零件——计算器、校验器、组装器、编解码器这类——后缀就是它的功能，
这也是 DDD 里对组件的定位。不起「helpers」「utils」「types」这种看不出功能的名字，也不用动词开头
（`build-…`、`parse-…`、`validate-…`）——动词是方法的事，文件名要说这个零件是什么。
（负责人 2026-12-18 定）

常见的功能后缀，新增先从这里面挑，确实都不贴切再加新的并写进这里：

| 后缀 | 干什么 | 例子 |
| --- | --- | --- |
| `calculator` | 按输入算出一个结果，不碰外部 | `effective-skills.calculator.ts` |
| `validator` | 判断输入合不合法，返回结论 | `agent-prompt-layout.validator.ts` |
| `codec` | 两种形态互转（对象与文本、线格式） | `application-model-id.codec.ts` |
| `builder` | 把几样东西组装成一个成品 | `agent-session-message.builder.ts` |
| `parser` | 把文本读成结构 | `character-card-to-md-tree.parser.ts` |
| `formatter` | 把数据排成给人看的形状 | `dir-attach-tree.formatter.ts` |
| `scanner` | 过一遍输入收集信息 | `skill-zip.scanner.ts` |
| `policy` | 回答「许不许」的规则 | `agent-run-lifecycle.policy.ts` |
| `registry` | 按名字登记、取用一组东西 | `tool-definitions.registry.ts` |
| `detector` | 判断有没有某种形态 | `doom-loop-detector.ts` |
| `resolver` | 把一个标识解析成目标 | `skill-paths.resolver.ts` |
| `classifier` | 把输入归到某一类 | `chat-message.classifier.ts` |
| `compiler` | 把规则编译成可执行形态 | `smart-sort-rule-compiler.ts` |
| `filter` | 按条件筛掉一部分 | `thinking-context.filter.ts` |
| `reader` | 读出一份数据 | `message-metadata-reader.ts` |
| `selector` | 从候选里挑一个 | `last-prompt-usage-selector.ts` |
| `tracker` | 记住跨调用的进度 | `attachment-budget.tracker.ts` |
| `coalescer` | 把多次写合成一次 | `run-state-writethrough.coalescer.ts` |
| `mapper` | 把一种结构对应到另一种结构 | `sksp-env-ref-mapper.ts` |
| `rewriter` | 改写已有文本的一部分 | `skill-front-matter.rewriter.ts` |
| `guard` | 守住一条约束，不合规就拦 | `tool-wiring-guard.ts` |
| `factory` | 造出一个成品 | `abort-scope-factory.ts` |

脚本认的后缀表和动词表在 `tools/nm-style/src/rules/tmp-rule.ts`（`COMPONENT_FILE_SUFFIXES`）；要加新后缀，先改那里再补这张表。
脚本只看文件名：组件目录下（含子目录）的 `.ts` 文件最后一段必须是上表后缀（`<对象>-<功能>`，`<对象>.<功能>` 也认），
不许 helpers / utils / types / constants，不许动词开头；`api/common` 根下只许 `index.ts`；`api/common/util/` 下文件名是
不含连字符、点的一个词。存量登记在 `scripts/tmp-rule-baseline.json`，只拦新写的。

对象名写全，不缩写。例：`vfs-grep-calculator.ts`（给文件树做内容搜索的计算器）。
`api/common` 下按功能分了子目录的工具（`tokenizer/`、`serialization/`、`net/`、`log/` 这些）多数也照这条起名，
因为它们同样是有明确功能的零件。**例外是真 util**：`xml.ts`、`json.ts`、`text.ts`、`path.ts` 这种与业务无关、
真 util 统一放进 `api/common/util/`（负责人 2026-12-18 定：`common/util` 表示「真工具」，换一个项目也用得上的才进去），
一个词的文件名，按功能分子目录的工具不进这里。`common` 根下不留散文件：真 util 在 `util/`，属于某个功能的在自己的
`common/<功能>/` 子目录，服务端口的类型（`XxxService` 接口）放 `api/model` 而不是 `common`，运行时的实现类放 `internal`。
`common` 根下那批不是工具的文件的去向（负责人 2026-12-18 定）：`kkv.ts`、`session-kkv.ts` 的服务端口类型进 `api/model`；
`events.ts` 的总线类型进 `api/model`、`SimpleEventBus` 实现进 `internal`；`driver-registry.ts`、`tdbc-bindings.ts`、
`tdbc-open.ts` 是当初做驱动系统时从 `internal/infra` 搬出来的、外面没人引用，搬回 `internal/infra` 的驱动目录；
`update-check.ts`、`release.ts` 进 `common/update-check/`。

放哪个项目都能用的通用工具，一个词就是它的功能，不加后缀。（负责人 2026-12-18 定）

判断办法：问「换一个项目这个文件还用得上吗」。用得上的是 util，一个词；用不上的说明它属于某个功能，
文件名带上对象，并且放进 `common/<功能>/` 子目录，不散在 `common` 根下。`workplace-eval.ts`、`smart-sort.ts`
散在根下是放错了：它们是工作区功能的计算，应该在 `common/workplace/` 下。


---

### 1.8 仓储是通用的表操作，SQL 与方法都按「条件不同」复用 —— 🔴 已落脚本（规划中，落脚本前人审）

仓储只管自己那张表，对外是一套**通用的增删改查**；条件不同不算新方法，更不算新语句。
仓储上不许带业务属性：没有「导出用」「导入用」「回滚链专用」「glob 用」的方法，也不在注释里写这些来历。

**SQL 复用。** 同一张表、同一组列，只是 `WHERE` 不同，就是**一条**语句，用可选条件拼：

```xml
<select id="list">
  SELECT entry_id, path, entry_kind, content_hash, head_version, mtime_ms, rule_json FROM vfs_entry
  <where>
    <if test="path != null">AND path = #{path}</if>
    <if test="paths != null">AND path IN (<foreach collection="paths" item="p" separator=", ">#{p}</foreach>)</if>
    <if test="parentPath != null">AND parent_path = #{parentPath}</if>
    <if test="rootPath != null and rangeEnd != null">AND path &gt;= #{rootPath} AND path &lt; #{rangeEnd}</if>
  </where>
  ORDER BY path
  <if test="limit != null">LIMIT #{limit}</if>
</select>
```

- 投影列固定取全：按调用方需要裁列（只取路径、只取哈希）是重复的来源，映射成同一个行类型即可。
- 写入同理：插入收成一条 `insert`，种类、是否为空由参数传，不写死 `'file'` / `'directory'`；按主键改某几列收成一条
  `update`（`<set>` + `<if>`，只改传了值的列）。
- 「有上限地取前几条」用可选的 `limit` 参数，不为「取一条」「探一下有没有」各留一条语句。
- 形状确实不同的才单独留：`?` 占位的批量插入、一条语句里按行改不同值（`CASE path WHEN …`）、带子查询的删除、聚合。

**方法与命名。** 端口方法名 = 动词 + 条件，条件写在名字里；不写调用方用法和事务细节
（`InScope`、`IfAny`、`Recursive`、`setXxx` 一律不要）。

| 动词 | 命名 | 说明 |
|---|---|---|
| 查 | `queryByPath`、`queryByPaths`、`queryByParent`、`queryByPrefix` | 参数都是可选条件；`…ByPaths` / `…ByPrefix` 不存在时返回空集合、空 Map，不报错 |
| 增 | `insert`、`insertBatch` | 选择性插入：字段由参数传 |
| 改 | `updateByPath`、`updateByPaths` | 选择性更新：只改传了值的列 |
| 删 | `deleteByPath`、`deleteByPrefix` | — |
| 聚合 | `maxVersion` 这类「算什么就叫什么」 | 一条聚合语句带可选范围条件，不为带不带范围各留一个 |

- 点查不存在返回 `null`；批查不存在的路径不在结果里。调用方要「不存在算 null」自己写 `map.get(p)?.x ?? null`，
  仓储不为这个差异再开一个方法。
- 「只要文件行」是查询条件（`entryKind`），不是另一个方法；调用方要目录还是文件自己按条件取。
- **改名也是更新。** 路径是条目的主键列，改路径就是 `updateByPath` / `updateByPrefix`，不设单独的 `rename` 动词。改路径的条件写进更新方法的参数
  （旧前缀、新前缀），由同一条 `update` 语句完成，同时把派生的父路径列一起改掉。
- 删旧方法时连端口声明、专属语句、只为测它写的用例一起删；过期注释（「某某管理器经端口调用」）随方法走。

反例（都出自文件树三个仓储，已改）：

| 写过的 | 问题 | 改成 |
|---|---|---|
| `findContentHashesByPaths`、`findExistingPaths`、`findEntryHeadersByPaths` 三个并存 | 同一个按路径批查，只是取的列不同 | `queryByPaths` |
| `listSubtree`、`listFileHeadsUnderSubtree`、`listDirectoryPathsUnderSubtree`、`listEntryHeadersUnderSubtree` 四个并存 | 同一个范围查询，只是投影和种类条件不同 | `queryByPrefix` + 条件 |
| `deleteRecursiveIfAny` | 名字在描述调用方怎么用 | `deleteByPrefix` |
| `renamePathInScope`、`renamePrefixInScope` | 单独起了改名动词，还带着事务细节 | `updateByPath`、`updateByPrefix` |
| `insertFileEntry`、`insertDirectoryEntry`、`reviveEntryAtPath` 三条 INSERT | 同一条插入，字面量写死 | 一条 `insert` |
| `selectHeadVersionByPath` | 只为了少取几列 | `queryByPath` |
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
要让一个管理器能进事务：把它登进范围名单 `CORE_SCOPE_KEYS`、继承 `BaseManager`，依赖一律经
`this.container.get("行名")` 取，取法见 3.11（写成私有取值属性，不在方法体里现取）。
存量里按参数收取件口的方法记在事务写法守卫的账本里，迁一个删一个。

### 2.2 回调里不抛错，分支用 `new`

成败中断写成返回 `Outcome` 的四个分支，它们是只有构造的类：`new Completed(v)`、`new Failed(e)`、
`new Cancelled(r)`、`new Replaced()`。不写 `{ kind: "failed", error: e }` 这种字面量。
`Result` 保持 `Result.ok(x)` / `Result.err(e)`。

---

## 3. 写法

### 3.1 调用方不为仓储的形状多写一步 —— 未落脚本

先 `insert` 再 `updateAgentConfig`，是因为 `insert` 没带上该带的列；`for` 循环里逐个查，是因为仓储
没给批量口；先查「存在」再查「已删」，是因为仓储没有一个「在用的那一行」。遇到这种别扭**改仓储**，
别在调用方绕。落到仓储的形状上是三条：

- 写口只有三个：`insert(行, 侧信道列?)`、`update(id, { 给了才改的字段 })`、`markDeleted` / `delete`。
  不为单列开 `setXxx`（`updateTitle`、`setComposerDraftJson`、`touchUpdatedAt` 这类都并进 `update`）。
- 读口按调用方要问的问题起名：`findAliveById(id)` 一条查询回答「这行在不在用」，
  不用 `findById` + `isDeleted` 两次往返。
- 要「有没有」更要「是哪个」时直接给列表：`listActiveBySessionIds(ids)` 取代先 `count` 再循环逐个查。

例：`insert(session, agentConfigJson?)`；`update(id, { title, updatedAtMs })`；`countActiveByProjectIds(ids)`、
`deleteBySessionIds(ids)`、`listAllByProject(ids)`。顺带：字符串不可变，`JSON.stringify(JSON.parse(s))` 是白写。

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
三元。**有一个例外（负责人 2026-12-15 定）：只是把上一步的错原样交还的判断可以提前返回**——
`if (!x.ok) { return Result.err(x.error); }` 这种失败分支没有自己的逻辑，挡在开头不打扰主线，连着写
几层也比肯定条件嵌套清楚。脚本已认这个形态（条件是 `!….ok`，体里一条 `return …err(x.error)` 或 `return x;`）。「长 / 短」按行数比，比的是 `if` 体和它后面同层到块尾的那段（最后一条得是 `return` / `throw`）。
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

**长三元改成 `if`（负责人 2026-12-16 定）**：三元只留给短的取舍——两边是一个名字、一个字面量这种。`return`、变量初始化、赋值里的三元写成一行超过 160 列，或者要折成多行才放得下，就不写三元，写 `if / else`。上面那条「两边都只有一条短 `return` 就写三元」只在这种写法放得下一行时才成立；拼出来会超宽的两条 `return` 保持 `if`，或者把长的主体放进肯定条件的 `if`。门禁 `npm run check:branch` 认这种长三元（形态 `long-ternary`），存量在基线里只降不升。
单语句的 `if` 也带花括号。存量在 `scripts/branch-baseline.json`，只许降不许升；豁免写
`// nm-style: keep-branch — 理由`。

### 3.7 写口的语义只有一个：覆盖 —— 未落脚本

同理，**操作方法不加「视为成功」「跳过校验」这类选项**：`mkdir` 遇到已存在就返回「已存在」，调用方自己决定这个错误码对它算不算成功；
校验是这条写口的规矩，不为某一条通道开「不校验」的口子——通道觉得规矩不对，应该改规矩或让那几条输入失败并报出来，不是绕过去。

不做「局部更新」的 patch 入参。同一个字段的三种意思各归各位：**保持**就是不调用；**清除**就是
写入时不带它（值本身就是「没有」），值得单独一个动作才开 `deleteXxx`；**覆盖**才是写口本身。
所以写口收完整的值，由调用方给——它本来就知道当前是什么。「不传保持、传 null 清除、传值覆盖」
这种三态，是把调用方该做的合并塞进了被调的方法，判断条件就是这么长出来的。
例：`updateSessionAgentConfig(id, patch)` 读基线、合并、两遍校验，五十行；改成
`setSessionAgentConfig(id, config)` 整体覆盖后十几行，`SessionAgentConfigPatch` 类型删除。
顺带：一个值如果总是跟着行一起读，就把它放进行的模型（`Session.agentConfig`），不要另开一个
「取某一列」的读口让每个调用方再解析一遍。

### 3.8 多步可能失败的编排：错误原样交还的用提前返回 —— 已落脚本

「校验 → 查 → 写 → 收尾」这类顺序，每一步没成功就把它的错交还、成功就往下走，写成从上往下的
提前返回，主线一眼可见。另两种试过、负责人 2026-12-15 比过后没选：肯定条件嵌套（失败返回堆在末尾、
缩进四层）和 `ResultAsync` 链（最短，但后面的步骤要用前面的值，得打包成 `{ validated, session }`
往下带，是为了迁就链）。链式那个类已撤掉，不要再加回来。
```ts
const validated = SerializationDecode.decode(config, sessionAgentConfigSchema);
if (!validated.ok) {
    return Result.err(validated.error);
}
const existing = await this.get(id);
if (!existing.ok) {
    return Result.err(existing.error);
}
…主体…
return Result.ok(validated.value);
```

### 3.9 结果靠 `await`，副作用靠事件；事件由服务层发 —— 「管理器不发事件」已落脚本

新建、复制、删除这类「做完一件事」的操作，分两条路把消息送出去，各管各的（负责人 2026-12-15 定）：

- **结果走 `await`**：调用方拿到 `Result`，知道成没成、造出来的是什么 id、错在哪。调用方永远要 `await`。
- **事情发生了走事件总线**：订阅方做内存收尾（运行现场、界面缓存、草稿、保活通知）和界面刷新。手机端订阅在流管理器里
  （`SESSION:DELETE`、`PROJECT:DELETE`），会话清单的刷新经服务转成「清单变了」再给 hook；桌面端主进程转发给渲染进程。

**谁发：服务层，不是管理器。** 管理器只返回事实（删掉了哪些会话及归属项目、造出来的副本是谁），不碰事件总线；
`api/service` 下的服务拿到成功结果后发布。原因：事件说的是产品层面「发生了一件事」，这是服务的词汇；管理器是原子能力，
让它发事件等于把对外的语义塞进对内的实现，还会为了发事件在事务里多攒数据。

**叫什么：一个领域一簇，「领域:动作」，和服务的对外方法一一对应。** 现有全集（常量在 `api/model/events/event-types.ts`，
带类型的订阅走 `EventPayloadMap`）：`PROJECT:CREATE`、`PROJECT:COPY`、`PROJECT:DELETE`、`SESSION:CREATE`、
`SESSION:COPY`、`SESSION:DELETE`、`SESSION:RENAME`。不加「后台某一步做完了」这种实现细节事件（试过 `session.copy.finished`，已撤：
复制是先落占位、后台搬运，占位落库时发 `SESSION:COPY` 就够了，搬运结束和没有事件时一样处理）。以后加事件先看能不能归进
已有的领域簇，名字跟着服务方法走。

为什么不用「`await` 完自己清一遍」：那只覆盖从这一个入口触发的操作。项目删除会连带删掉一批会话，别的入口触发的删除
手写的那一遍收不到。事件不要求你是调用方。

事件里带够订阅方要的东西：会话的内存缓存多按「项目 id + 会话 id」键，所以 `SESSION:DELETE` 的负载是
`{ sessions: [{ sessionId, projectId }] }`。服务是在管理器的事务提交、返回成功之后才发布，所以永远在事务外。

**列表刷新只靠事件。** 两端的调用点不许在 `await` 成功之后再手动刷一遍列表（手机端经服务的 `subscribeChanges`
转给 hook，桌面端主进程转发给渲染进程）；成功 / 失败提示是结果通道的事，照常留在调用点。手机端改名原来用
`DeviceEventEmitter` 广播 `session-renamed`，已换成 `SESSION:RENAME`；以后也不要用广播发领域消息。

以后给别的操作（移动、导入……）发现两端在 `await` 之后各写一遍收尾，就照这条加事件，名字跟着服务方法走。

### 3.10 管理器方法只收调用方才知道的东西 —— 「参数里带自己查得到的事实」已落脚本（启发式）

参数里只放调用方才知道的：哪个路径、想干什么（source 这类意图）。管理器自己查得到的事实（条目的内容哈希、
修改时间、是文件还是目录）不许让调用方查好了再传进来——那是把管理器的活推给每一个调用方，调用方多一处就多一处
漏查、查错的机会。事务里的依赖同样不传：管理器从所在容器取仓储和别的管理器（事务内实例取自事务容器），
`xxxInTransaction(repos, …)` 这种带仓储参数的孪生方法不要新增，碰到就改掉。

---
### 3.11 管理器、服务的依赖写成私有取值属性 —— 人审（重写时最容易漏的一条）

类里用到的每个仓储、管理器、服务，都在类的最上面写一个私有取值属性，一个依赖一个，名字就是行名的驼峰形式；
方法体里只用这些属性取依赖，不在方法体里写 `this.container.get(…)`，也不写方法体里的 `const xxx = this.container.get(…)`。
事务回调里用回调给的那个实例（`this.transactional(async (self) => …)` 里的 `self`）去取，这样取到的是事务内实例。
```ts
export class VfsManager extends BaseManager {
    readonly row = "vfsManager";

    private get entryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }

    async rm(path: string) {
        return this.transactional(async (vfs) => {
            const found = await vfs.entryRepository.queryByPath(path);
            …
        });
    }
}
```
不要的做法：方法体里现取（`self.container.get("vfsEntryRepository").queryByPath(p)`，一个方法里取好几次）；
不写只包一层的 `private get repos() { return this.container.get("repositoryManager"); }` 再在方法里
`this.repos.get(SqliteXxxRepository)`（那是给按类取件的旧写法留的口子，新代码直接取具名的那一行）；
不用一个 getter 包住所有依赖再层层点下去。依赖只有一个使用点也照写取值属性——写法统一，不按用处多少变。
两端的转发服务同理：`private get coreVfsService() { return CoreServices.get("vfsService"); }`。
这条还没有门禁脚本，靠人审；派活给别人重写管理器时，任务书里要点名这一条。

---

## 4. 怎么干

- **批量改用脚本**：重命名、搬文件、改导入，写成一次跑完的脚本，跑完只看类型检查。别手改几十个文件。
  脚本里三个坑（都踩过）：正则不带 `g` 只会改第一处；先搬文件再收集文件清单，否则新路径不在清单里；
  替换目标若要拼字符串，先拼好再传，别把函数当替换文本传进去。
- **一个服务一个服务清**：负责人 2026-12-15 定的节奏。轮到一个服务时把它清干净——归属目录、模型、
  仓储端口与实现、管理器、两端里属于它的服务与处理器、它的分支站点；相邻服务的问题记下不顺手改。
  project、session 已清。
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
| 会话删除先数「在生成的有几个」，数出来再整树重走一遍找是哪个 | 仓储直接给列表 | 3.1 |
| 会话的 `get` 查两次（存在、已删），四个方法都先 `this.get` 再干活 | 仓储给 `findAliveById` | 3.1 |
| 手机端复制在途锁做成模块级单例 `copyLocks` | 是服务自己的字段 | 1.3 |
| 桌面端会话处理器十一个方法各写一遍「取 runtime、失败短路」 | 分支写反了；重复本身待定（见第 7 节） | 3.6 |
| `updateSessionAgentConfig(id, patch)`：不传保持、传 null 清除、传值覆盖 | 保持就不调，清除就不带，写口只管覆盖 | 3.7 |
| 智能体配置不在 `Session` 上，另开 `getSessionAgentConfig` 读原始 JSON，十个调用方各解析一遍 | 跟着行读的值放进行的模型 | 3.7 |
| 为了不写提前返回，把纯传错的判断改成四层肯定条件嵌套；又为了拍平加了 `ResultAsync` 链 | 纯传错的判断就提前返回 | 3.6 / 3.8 |
| 会话服务只迁了核心包，手机端的 `sessions.service.ts` 还在 `lib/service/chat` 下就报「清完」 | 两端一起迁才算迁完 | 1.5 |
| 项目删除靠事件清内存，会话删除却在手机端服务里 `await` 完手写四行清理 | 一种操作一个通知方式：结果 `await`，副作用订阅事件 | 3.9 |
| 复制后台搬运完界面不知道该刷新，想为此单发一个事件；`eventBus` 只用一次就没做成取值属性 | 不加实现细节事件，占位落库发 `SESSION:COPY` 就够；常用依赖写成取值属性 | 3.9 / 1.3 |
| 把事件发在管理器里，还起了 `project.created`、`session.copy.finished` 这种一个实现步骤一个事件的散名 | 事件由服务层发，名字是「领域:动作」、跟着服务方法走 | 3.9 |
| 版本记录入口写成 `recordInTransaction(repos, { path, contentHash, status, source, mtimeMs })`：仓储当参数传，还把管理器自己查得到的 contentHash / mtimeMs 让调用方传进来 | 管理器方法只收调用方才知道的东西（路径、意图）；查得到的事实自己查；事务里的依赖从事务容器取，不传 repos | 3.10 |
| `mkdir` 加了「已存在视为成功」的选项替调用方吞掉「已存在」；`write` 加了「跳过文件名校验」让导入绕过校验 | 操作方法该报错就报错，不加「视为成功」「跳过校验」的选项；幂等由调用方自己认错误码，或用专门的 ensure | 3.7 |
| `copyProject` 只是为了躲开分支嵌套才抽出来的，没有任何独立含义 | 没有自己名字和含义的抽取就内联 | 3.2 |
| 文件树服务 `DefaultVfsService` 登记成行 `vfs` | 行名写全：服务行也叫 `vfsService` | 1.5 |
| 把文件树错误的文案翻译写成裸函数 `formatVfsErrorForUser`，放进 `api/model/vfs` | 模型只放数据；错误文案归 `api/common/errors` 的 `Errors`，当对象成员 | 1.6 |
| 组件文件起名 `agent-run-lifecycle-helpers.ts`、`vfs-zip-validate.ts`：一个看不出功能，一个用动词开头 | 文件名是「<对象>.<功能>.ts」，后缀说明这个组件是什么 | 1.7 |
| 把 `workplace-eval.ts`、`workplace-labels.ts`、`workplace-tree.ts` 搬进 `api/common` 时直接扔在根下，文件头注释还写着 `domain/component/workplace`；`smart-sort.ts` 也一直散在根下 | 属于某个功能的进 `common/<功能>/` 子目录；只有真 util 才留根下 | 1.7 |
| 导入、导出管理器的方法体里写 `self.container.get("vfsEntryRepository").findByPath(...)`，一个方法里取三四次；多次重写都漏了这条 | 依赖写成类的私有取值属性，方法体里不现取 | 3.11 |

---

## 6. 常用速查（摘自 `nm-code-style`，全文以那边为准）

这一节不是新规矩，是把 `nm-code-style` 里改动代码时最常用到的几条抄过来，省得每次翻那份长文。只列判断口径，
细节、先例和例外都去看原文（括号里是它在那边的章节号）。两边不一致时，以本文件前面的第 0 ~ 5 节为准。

### 6.1 先内联，再判断（§1、§4）

- **单点调用先内联**：只有一个调用点的私有函数、类内 private 方法、`return this.f()` 这种单行转手的包装，先内联到调用点。
  零引用的直接删。它「看起来像一个阶段」不是保留理由。
- **保留的唯一理由**是内联之后仍然成立的**状态、不变量或独立的 IO 管线**，要写 `nm-style: keep-local — 理由` 点名它。
  行数不是理由：超过一百行既不是保留理由，也不是拆分理由。
- **顺序是内联 → 简化 → 观察重复 → 再抽象**：内联到调用点之后先简化（合并重复条件、去掉只为下一步服务的中间变量），
  再看是不是真有两处以上相同语义、或多个函数共享同一组可变状态，是才重新抽。抽的时候优先对象或服务，不要造自由函数前缀。
- **包装层只在加了东西时才留**：策略、校验、默认值、协议转换，或者隔离不稳定的依赖。只有 `return f(x)` 的包装删掉，
  调用点直接用 `f`。
- **没有第二消费者的抽象不要上**（YAGNI）：没有生产者的错误码、没有调用方的别名，直接删，不占号不占文件。
- **死代码沿调用链删到底**：一个符号只剩测试或出口文件在引用，先找它的调用方；调用方自己也没有生产调用就继续往上，
  整条链一起删，不要只删叶子留下空壳。
- **不给字段再包一层** private getter / setter；状态直接放类里的 private 字段上。

### 6.2 死没死，看生产引用（§4.1）

判断顺序：

1. 只搜生产代码（排除 `test/`、`__tests__/`、`dist/`、`public/`），数真实引用；
2. 生产引用为 0：假公开或死代码，先撤公开导出，再决定删不删；
3. 只有 1 处生产引用：先撤公开导出，不是跨层契约就内联；
4. 只有测试在引：**测试不是保留理由**。测试改走公开入口，或者跟着内联一起删；
5. 服务到管理器的薄门面是跨层的唯一入口，可以留一个内部导出，但不该出现在公开清单里。

两条容易误判的：

- **公开清单是承诺，不是引用。** 一个名字写在 `public` 或导出清单里，不代表有人在用。
- **`export const A = B.c` 是换名，不是导出。** 整个「导出」只是给 `B.c` 换了个名字，没有任何新实现或语义，调用方还要多记一个
  名字。它表达的是用途或配置项语义、或者是为了隔开依赖方向时才留（例如分词器驱动包不该直接引用服务层）。
  「有消费者」也不是保留理由，要问的是「消费者改得动吗」——调用方都是一行改的就删。

### 6.3 一行写完（§2）

- 函数签名、调用参数列表、`new AppError("KEY", {detail})` 都写在一行。放不下先减参数或缩名字，不要换行。
- **超过四个参数收成对象**：依赖和语义参数收进一个 `<概念><操作>Params` 对象，字段名就是文档；成对的参数（起点、终点）
  收成端点对象。四个及以内不动；平台契约形态（fetch 的 init、原生桥协议）不动；测试工厂豁免。
- 导入语句一到一个具名导入不拆行；简单表达式不拆成多行。
- **不写链式或嵌套的三元**（`a ? x : b ? y : z`），改成 `if / else`；按枚举值分支的用 `switch`。单层的二选一可以留。
  `nm-style check` 会拦，确有理由写 `// nm-style: keep-ternary — 理由`。
- 链式调用可以每链一行地折，不算违规。

### 6.4 错误走返回值，不抛（§3）

- 自己写的函数之间用 `Result<T, E>` 传失败，函数体里不 `throw`；要不要抛只在**边界**决定一次（runner、IPC 处理器那层）。
- **取消不是错误**：用户停下来的长任务走 `Outcome` 的取消分支，`Result` 的错误一侧只装业务失败。
- **不给错误工厂再包一层**：只有一句 `new AppError(...)` 的包装函数直接删，调用点写构造。
- **编程错误不占产品错误码**：不变量被破坏用 `assert(cond, msg)`，不要 `throw new AppError("*_INVARIANT_VIOLATION")`。
- 只有平台契约逼着你抛的地方才抛（例如 zod 的 `preprocess`），并在现场写 `// nm-throw: keep — 理由`。
  把 `throw` 包进一个「转抛 helper」不算绕开，helper 和它的调用点一起算抛。

### 6.5 出口文件按归属装（§4.1）

公开出口里每个符号，实现文件应该属于同一个领域。注释里出现「避免新增子路径依赖」「就近转出」，就是按方便塞进去的。
读的人会以为这个符号属于出口文件名对应的领域，找实现时找不到；而且这样的出口会越装越杂。符号该挪到它所在领域的出口，
没有就新建。这类改动不碰逻辑但会波及很多文件，先列全消费方再动手。

---

## 7. 还没定的

- 清理节奏：一个服务一个服务清（负责人 2026-12-15 定），都已定要清、不做整体快跑。已清：project、session。
- `WorkplaceRepository`、`SessionKkvRepository` 改名要先处理撞名的 `WorkplacePort`、`SessionKkvPort`。
- `project-agent-config` 两个文件还在 `model/chat` 下。
- 分支规则存量怎么清：跟着服务走，轮到哪个服务清哪个；其余的另议。
- 桌面端处理器（`apps/desktop/src/main/ipc/handlers/*`）每个方法都重复「取 runtime → 失败短路」三行，
  像是该收进 `IpcResults.from` 的一个变体；涉及全部处理器，没动。
- 会话复制状态机（`session-copy-machine.manager.ts`）还按参数收事务仓储、还有四处分支站点，随「事务收尾」清。
