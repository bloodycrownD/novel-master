# service

服务层：对页面而言，core 的出口只有两个入口——**运行时注册表 `Services.get().<域>` 与工厂 `ServiceFactory`**，页面不 import 任何单个域服务文件。

```text
lib/service/
├── service-set.port.ts   契约（纯类型，零运行时导出）：ServiceSet，每个成员的类型来自各域的 port
├── service-factory.ts    ServiceFactory —— 唯一同时 import 各域 createXxxService（impl/）的地方
├── services.ts           Services —— 运行时注册表（应用启动时 provide，各层 get）
├── runtime-holder.ts     持 runtime 的 holder（界面层禁引，有守卫）
└── <feature>/            一个域一个目录：port/<主体>.port.ts 显式接口 + impl/<主体>.service.ts 的 createXxxService(deps) + 该域私有的纯逻辑文件（留域根）
```

当前成员（`ServiceSet` 十三个域）：

| 成员 | 域 | 形态 |
|---|---|---|
| `appearance` | 外观 | 闭包成员 |
| `chatConfig` | 聊天配置 | core 成员直露（`preferences` / `compaction`）+ 绑定键的闭包（`richText` / `notifications`） |
| `updates` | 更新检查 | 真实实现方法（snooze / 已忽略版本 / 结果持久化，键名与落盘形状属于本域）+ core 成员直露（`check` / `app`） |
| `storage` | 存储备份 / 清理 / 日志导出 | 域工厂构造（`backup` / `maintenance`）+ 域内 IO 管线成员（`logExport`）+ 闭包成员（`cancelBackup`）；云同步本地状态在 `cloudSync.config.getLocalStatus`，不在本域 |
| `agents` | 智能体 | core 成员直露 + 闭包成员（`createBlank` / `picker` / `exportYaml` / `importYaml`） |
| `cloudSync` | 云同步 | 域工厂构造（`config`，换库后重绑记账）+ 成员直露（`progressUi` 与流程四方法 `getStatusView` / `testConnection` / `pull` / `push`）+ 闭包成员（`cancel`） |
| `usageStats` | 数据统计 | core 成员直露（`service`） |
| `smartSortRule` | 智能排序规则 | core 成员直露（`rule`）+ `importRules` / `exportRules` |
| `providers` | 服务商与模型 | core 成员直露 + `modelLabelText`（模型行展示文本，关闭/缺失态口径单源） |
| `search` | 搜索引擎 | 成员就是 core 的 `SearchConfigStore`，没有域服务文件 |
| `mcp` | MCP | 切片与 SKSP 直露 + 域内闭包成员（`oauth`：发起 / 授权态 / deep link 监听）；`McpRuntimeSlice` 类型住在 `mcp/mcp-runtime.port.ts`，runtime 反过来引它 |
| `skills` | 技能 | core 成员直露 + `exportZip` |
| `notifications` | 消息通知 | `lib/manager/agent-finished-notification.manager` 的模块级单例原样露出（带不能按 runtime 重建的模块状态，所以不建域服务） |

三种形态的取舍：没有手机侧逻辑的域不写转发函数，把 core 服务对象作为成员直接露出；有手机侧逻辑（过滤、编排、绑定键 / 默认值）的写成闭包函数；带模块状态的单例直接露出那个 namespace 对象。

## 怎么用

- **应用启动**（`runtime/novel-master-context.tsx`）：runtime 就绪后 `Services.provide(ServiceFactory.create(runtime, store))`，与 `Repositories.provide(...)` 同一批、在 `setStatus('ready')` 之前；retry 重建时同一行再跑一次，自然换上新 runtime 的服务。
- **各层**：`Services.get().<域>.<成员>`，在事件回调和 effect 体内现取，不在模块顶层缓存。`ServiceFactory.create` 必须全部同步、无 await。
- **域服务用 `createXxxService(deps)` 形态**，`deps` 只收它封装的那几个 core 服务对象（以及需要的 `UiPrefStore`），不持整个 runtime；纯 core 的域不写转发函数，把 core 服务作为成员直接露出（`chatConfig.preferences`）。
- **port/impl 分层**：`port/<主体>.port.ts` 只放显式 interface 与随迁类型（`XxxServiceDeps`、窄句柄类型），零运行时代码；`impl/<主体>.service.ts` 放工厂与方法体，import 类型只指本域 `../port/`。`service-set.port.ts` 从 port 取成员类型，`service-factory.ts` 从 impl 取工厂——port→impl 反向引用不允许。`agents/port/agent-run.port.ts` 是唯一例外：AgentRunService 是纯 namespace 薄包装，整文件平移进 port。
- **没有装配方时 `Services.get()` 直接 `AssertionError`**：每个域服务都依赖 runtime，没有可回退的无状态成员，提前访问就是装配顺序错误。
- **单测不走注册表**：直接 `createXxxService(mockDeps)`；页面测试 `jest.mock('@/lib/service/services')` 给一个带所需域的对象。`Services.get()` 的桩要返回固定引用（页面的 `useCallback` / `useFetch` 依赖里有服务对象，每次新建会无限重跑）。
- **工厂的返回类型要能写出名字**：域服务一律显式 interface（`port/<主体>.port.ts`）+ 工厂显式返回类型标注（`createXxxService(deps): XxxService`）——方法面漏抄会在编译期爆红，不会静默丢失；不用 `ReturnType<typeof createXxxService>` 反推。
- 页面与组件的类型只从 `service-set.port.ts` 取：它导出 `ServiceSet` 与页面会用到的成员类型 / 签名类型；域服务 port 内部的类型不出域，页面不 import 单域服务文件，常量一律做成服务成员。
- 服务是「对 core 的出口」，不是杂物袋：页面里不出现 `runtime` 这个变量；仓储经 `Repositories.get()` 取。
- 域之间可以横向引用（`storage` 用 cloud-sync 的本地状态、`cloudSync` 用 storage 的备份导出），但页面不 import 别的域的服务文件，跨域的数据经各自成员取（如统计页的筛选项经 `providers`）。

## 守卫

`__tests__/chat-sessions-static-guard.test.ts` 的「设置页不直接碰 runtime / 旧服务目录」读源码断言：清单里的设置页与业务组件不出现 `runtime.` 成员访问（core 字段 `def.runtime?.x` 不算）、不 import `hooks/useRuntime` 与旧 `services/` `storage/` `update-check/`，也不直接 import 单域服务文件（只放行 `services.ts` 与 `service-set.port.ts`；聊天树的 `files` / `chat` / `projects` 老式服务暂不拦），例外为零。清单本身有反向断言：`lib/service` 与 `runtime/` 之外凡是调用 `Services.get(` 的文件必须登记，新增设置页漏登记会红。
