---
name: nm-inflight-rule
description: novel-master 的在途请求（InFlightRequest / Outcome / AbortSignal）开发规范（nm inflight rule）。凡是写、改、审任何「可以按停的操作」——工具的 run、读文件、发网络请求、模型请求、子代理派生、耗时读数——或者看到 `InFlightRequest`、`abort()`、`AbortController`、`checkpoint()`、`Cancelled`、`Promise.race` 这些词，即使只是一行改动也先读本文件。回答「按停之后什么时候落定、落哪个分支」「要不要抽个通用封装」「abort 为什么没反应」这类问题时也用它。
---

# nm 在途请求规范

一句话：**`abort()` 是真按下信号。活在下一个检查点自己停下，结果那时候才落定；停下之前不交结果，停下的活不留后台。**

这条是负责人 2026-12-30 定的（原话是「inflight 做不到立刻停止吗？abort 是假的吗？……非得做封装？」）。2026-12-31 全仓库普查（37 个构造站点）后把写法收成这份规范。通用的错误通道规矩（`Result` / `Outcome` / 取消不是错误）在 `nm-code-style` §3，本文件只管在途请求怎么造、怎么停、怎么等。

---

## 0. 动手前先回答三个问题

1. **这活停得了吗？** 有可中断的 IO（网络请求、子请求）或者有可以插检查点的循环 → 停得了。纯计算、一次数据库读、没有循环的短活 → 停不了。
2. **停不了的活，别装样子。** 用 `InFlightRequest.wrap(work)`，`abort()` 对它无效，这是诚实的写法。给它套一个带 `abort()` 的壳、而壳里的活根本不读信号，是最常见的假动作。
3. **停得了的活，信号递到哪一站？** 写清楚第一个检查点在哪、递给谁。答不上来就是信号会断在半路（见反例表的 task 工具）。

---

## 1. 五条规矩

### 1.1 按停后活停下才落定，不赛跑

`abort()` 只做一件事：按下信号。结果由活自己在检查点交还。不要用 `Promise.race([活, 取消])` 抢先交一个「已取消」——那样调用方拿到结果时活还在后台跑，它读的文件、发的请求、写的缓存都停不下来，而且两边都在写同一个结果。

```ts
// ❌ 结果立刻落定，活还在后台跑
return { result: Promise.race([computed, cancelled]), abort: () => controller.abort() };

// ✅ 结果在活走到检查点、交还中断时落定
return { result: computed, abort: () => controller.abort() };
```

有 IO 或副作用的活还要**先交句柄再起工**：`result: Promise.resolve().then(async () => {…})`。异步函数一创建就同步跑到第一个 `await`，调用方拿到句柄时活已经开始、第一个 IO 已经发出去了；让出一个微任务，调用方在拿到句柄的同一行按停才能拦在副作用之前（`ToolRunner.runParallel` 与 `PromptInputBuilder.build` 都是这么写的）。

### 1.2 取消落中断分支，不是错误

按停的结果是 `new Cancelled(reason)`（或活内部检查点交还的 `Interrupt`）。`Completed(Result.err(…))` 是「活跑完了、结果是失败」，不是取消。`outcome.ts` 开头写着：中断不带错误码、不进 i18n、不计入错误率。

失败放哪看 `T` 的形状，全仓库统一：**`T` 是 `Result`（工具、读口）→ 失败在 `Completed(Result.err(e))` 里；`T` 是裸值（HTTP 客户端、协议仓储）→ 失败走 `new Failed(e)`。** 一个站点只选一种，别混。

> 过渡现状（未定，别扩大）：四个会取消的工具内部把取消写成 `Result.err(TOOL_CANCELLED)`，这个码保留作落库后的展示标签。新写的站点不要照抄；要动它得负责人先定「工具边界上取消怎么表示」。

### 1.3 `abort()` 必须真的被活消费

只有真发网络请求的**叶子**才建 `AbortController()`、把信号递给 `fetch`。不做网络请求的单元（只是循环，或者手里握着内层请求）不往下游递信号：停止状态就是「我被按停过没有」，握着内层请求的单元用一个 `AbortController()` 表达它（`signal.aborted` 就是那个布尔，控制器本身满足 `AbortHandle`，可以直接登记）；握内层请求是把它的 `abort` 挂到信号上（`signal.addEventListener("abort", request.abort, { once: true })`，已停就立刻按一下），不自己手搓「布尔 + 内层槽 + hold」。只循环、不握内层请求的单元一个布尔就够。参考 `AgentTurnManager.run` / `runChildAgent` 与 `AgentRunner.run`。叶子的写法：

```ts
// ✅ 信号递到 fetch 上：网络层当场断
const controller = new AbortController();
return { result: this.execute(input, ctx, controller.signal).then((value) => new Completed(value)), abort: () => controller.abort() };
// execute 内部：fetch(url, { signal })；循环里：if (signal.aborted) return new Cancelled(reason);
```

递给下游的信号，下游**必须读**。上游递了、下游没接，`abort()` 就是空转——测试里不会红，用户按停止也没反应。站点之间要传「停了没有」，传读函数 `isStopped: () => boolean`，不传信号；下层本身就交回在途请求的什么都不传。外部调用方递进来的裸信号（端口上的 `cancel.signal`）在单元入口监听一次，回调里做本单元的 `abort()`，finally 里解绑。仓库里没有 `AbortScope`（2027-01-01 负责人删：接口 + 工厂 + 实现类太重）；上面说的控制器只是本单元自己的停止状态，不是往下游递的信号。

停不了的步骤两头都要处理：按停落在它里面的，等它跑完，在它后面放一个检查点把中断交还、**不交它的结果**。

```ts
const prepared = await this.promptAssembler.prepare(visible, {...}); // 没有检查点
if (stopped) {
    return new Cancelled(reason); // 本侧已按停：不交结果
}
return prepared;
```

### 1.4 不做通用封装

`InFlightRequest` 上只有一个成员：`wrap(result)`（把停不了的活包成在途请求的形状；2027-01-01 负责人定名：它干的是「包」，不是造完成分支）。**不要加别的工厂或拆壳助手**（2027-01-01 负责人删掉了 `completedValue`：一个句柄既然能按停、又被断言必须完成，读起来自相矛盾），也不要写 `abortableRequest((signal) => work)` 这类外壳，更不要把它从接口改成带级联的 class——2027-01-01 人家这么干过一轮，被负责人当场叫停后回滚。原因不是风格：会取消的活各有各的形状——父信号、超时、多步流程只留当前步、去重共享同一个请求——壳要么装不下、要么靠选项堆成一团；而最简单的「信号透传」本来就只有一行。叶子自己写自己的控制器，其余站点写布尔加握着的内层请求，都手写 `{ result, abort }`。

在途请求是**返回值**：干活的单元自己造一个交出去，上层接住。不要把它当成参数往下传（`chat(kind, req, parent)`、`callTool(serverId, toolName, args, request)` 都是反例）；层间传递停止用 `isStopped` 读函数（见 1.3）。

「在途请求里等另一个在途请求」也是各写各的：把接住的内层请求记到「当前这一步」上，本侧 `abort()` 按停它；等它停下，再查本侧停了没有。`AgentRunner` 的 `settleInner` 是这个写法的参考实现，别的域要用就在自己那边写同款，不搬成公共函数。

### 1.5 按停的原因不抹平

原因有三种：`"user-stop"`（用户按停）、`"parent"`（上级级联）、`"timeout"`。上级级联是上级按停它握着的内层请求；要区分原因的站点在自己的 `abort()` 里记。向上交还时原样带回去，不要在中途改成固定的 `"user-stop"`，也不要把 `Failed` 并进取消——消费方靠分支决定提示不提示、算不算失败。

超时不是取消：要么走 `Failed`（握手预算用完），要么站点自己的定时器到点调自己的 `abort()`、落 `Cancelled("timeout")`，一个站点选一种并在注释里写明。

---

## 2. 五种合法形状（按活的样子挑）

| 活的样子 | 写法 | 仓库里的例子 |
| --- | --- | --- |
| 停不了 | `InFlightRequest.wrap(work)` | 七个文件类工具、执行器早退 |
| 真发网络请求的叶子 | 自己建 `AbortController`，信号递给 `fetch`，`{ result, abort: () => controller.abort() }` | curl、MCP 适配器、website、task 四个工具、HTTP 客户端 |
| 只是循环，或握着内层请求 | 只循环：一个布尔 `stopped`；握内层请求：一个 `AbortController()` 当停止状态，内层请求的 `abort` 挂到它的信号上。`abort()` 按下它；超时用自己的 `setTimeout(() => abort(), ms)`；外部 `cancel.signal` 入口监听一次 | 发送管理器、运行器、提示词输入、手动压缩、长任务维护、用量统计 |
| 多步流程 | 只留「当前一步」的句柄，`abort()` 转给它；子请求的分支原样透传 | mcp-client、mcp-fetch、model-fetch |
| 边收边出增量的流式请求 | 返回 `LlmStreamRequest`（在途请求 + 一个 `next()`）：增量从 `next()` 逐个取，结果只从 `result` 等；生产端把增量 `push` 进一个 `StreamQueue`，请求落定时 `close()`。非流式与流式是两个方法（`chat` / `streamChat`），不靠请求上的开关分叉 | 三家协议仓储的 `streamChat` |

流式这条（2027-01-03 负责人定）：**增量不走回调，结果不走事件。** 以前是请求对象上挂 `onStream`、再靠一条「结束事件」把结果夹带出来——被按停时取消的分支装不下值，只好用事件走私。现在回调删除：协议层交一个可取增量的在途请求，按停落在 `Cancelled`（照旧不带值），已吐出的块都以定型事件的形式进了增量，消费方（运行循环）拿自己流式行里攒的块拼出这一步的半截结果。`next()` 在请求落定的那一刻结束（起工前按停也不干等），收尾里交出的定型块先入队、队列再关，取完最后一个增量才看到结束。`StreamQueue` 是只有一个消费方的增量队列，不是在途请求的封装；不要给它加多消费者、背压或 `Symbol.asyncIterator`（运行循环手写 `next()` 循环，避开手机端打包对 `for await` 的处理）。

包装别人的在途请求（映射结果、早退）时：`abort` 委托给子请求，分支原样透传或按 §1.2 映射，别改写原因。

---

## 3. 消费方

- **从来不按停、只要值**：像别处一样 `await request.result` 后按分支处理（不可能的分支交 `INFRA_UNEXPECTED_ERROR`），不要断言「必须完成」。按停另有来路（按会话 id 找到同一个请求再 `abort`，如 `cancelRun`）不改变「单元交回在途请求」这一条（`AgentTurnManager.run` 交回的请求本身就登记在表里）；能按停但结果永远是值的站点交 `{ result: Promise<Result>, abort }` 这种只有结果和停止两个成员的句柄（`AgentRunner.run` 的 `AgentRunHandle`），不套四分支。
- **会按停**：监听本侧信号、回调里 `request.abort()`，`await request.result`，按 `kind` 分支。`cancelled` 与 `replaced` 现在都没有真实生产者的区别对待需求，但别把 `failed` 并进「已取消」。
- 手机端界面：`cancelled` 静默、`failed` 提示；写注释时说清核心侧落哪个分支。
- 接口与端口的注释要如实写「按停落在哪个分支、什么时候落定」。「重复发起返回同一个在途请求」只有取模型列表、取 MCP 工具两处做到，别的站点别这么写。

---

## 4. 交付前检查

- [ ] 停不了的活用的是 `completed`，没有带假 `abort()` 的壳？
- [ ] 没有 `Promise.race` 抢先交结果？
- [ ] 信号递到了检查点或 IO？递给下游的，下游读了？
- [ ] 每个停不了的步骤后面有检查点，按停后不交它的结果？
- [ ] 取消落 `Cancelled`，失败按 `T` 的形状放对地方，没把失败当取消？
- [ ] 有 IO 的活先交句柄再起工？
- [ ] 没有往 `InFlightRequest` 加新工厂，没有写通用外壳？
- [ ] 测试至少盖三条：起工前按停、跑到一半按停、完成后再按停无效。
- [ ] 注释写的是实际行为（没有「落 Replaced」「立刻落定」这类与代码不符的话）？

测试里手搓在途请求时，别写 `new Promise<Outcome<Result<…>>>((resolve) => …)`——测试运行器会把连续的尖括号解析坏；用类型标注的写法 `const result: Promise<Outcome<T>> = new Promise((resolve) => …)`。

---

## 5. 反例表（都是本仓真实改过的）

| 当时写的 | 错在哪 | 对应规矩 |
| --- | --- | --- |
| `InFlightRequest.cancelable(worker)`：`Promise.race` 让结果立刻落「已取消」，worker 后台继续；加在 `api/common` 当通用工厂 | 赛跑 + 通用封装，两条都反了；两个调用点的 worker 根本不读作用域，`abort()` 是假的 | 1.1 / 1.3 / 1.4 |
| 文件树渲染停不了，却用带 `abort()` 的壳包着 | 装样子；按停后它照样跑完、照样发布缓存 | 0 / 1.3 |
| task 工具建了控制器、把信号递进了 `runChildAgent` 的选项，`runChildAgent` 从不读它 | 信号断在半路：按停 task 句柄停不掉子代理，只有父运行级联能停。2027-01-01 改成子运行交回在途请求、task 工具握住它，选项里的 `signal` 删除 | 1.3 |
| `ToolRunner.call` 把工具交还的任何非完成分支改写成 `Cancelled("user-stop")` | 工具的 `Failed` 被当成取消，原因丢失 | 1.5 |
| 端口注释写「按停落 `Replaced`」，实现早已落 `Cancelled`；接口注释写「重复发起返回同一个请求」，只有两处做到 | 注释说的不是代码做的 | 3 |
| 用量估算读口的注释说「按停只是让结果立刻落定，跑完的那份就地丢弃」 | 承认了活停不下来还留着 `abort()` | 0 / 1.3 |
| 协议仓储的 `chat` 靠请求上的 `stream` 开关分叉，增量走挂在请求上的 `onStream` 回调，结果靠一条 `CHAT:END` 事件夹带（被按停时取消的分支装不下值，只能走私） | 在途请求成了参数；回调把函数调用伪装成事件发布；结果有两个来路。2027-01-03 改成 `chat` / `streamChat` 两个方法 + `LlmStreamRequest`，回调与结束事件删除 | 1.4 / 2 |

---

## 6. 还没定的

- 工具边界上的取消表示：仍有工具内部把取消写成 `Result.err(TOOL_CANCELLED)`，`ToolRunner.runParallel` 再转成「已取消」标记，运行器又压回错误码落库。要不要收成「工具直接交还 `Cancelled`、展示标签只在落库那一步造」，等负责人定（MCP 这一条 2027-01-03 已经先走：`McpManager.callTool` 返回在途请求，按下落 `Cancelled`，不再包 `TOOL_CANCELLED`）。
- `Replaced` 分支：全仓库没有真实的生产者，但有一个手机端界面和两处代码按它会来写。留不留等负责人定；定了之前新代码不要产生它，也不要为它写分支。
- 共享同一个在途请求（取模型列表、取 MCP 工具用 `Map` 去重）时，一个调用方按停会打断所有共享者；要不要引用计数等负责人定。
