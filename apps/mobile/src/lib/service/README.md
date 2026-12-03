# service

服务层：对页面而言，core 的出口只有两个入口——**运行时注册表 `Services.get().<域>` 与工厂 `ServiceFactory`**，页面不 import 任何单个域服务文件。

```text
lib/service/
├── service-set.port.ts   契约（纯类型，零运行时导出）：ServiceSet，每个成员的类型来自各域服务文件
├── service-factory.ts    ServiceFactory —— 唯一同时 import 各域 createXxxService 的地方
├── services.ts           Services —— 运行时注册表（应用启动时 provide，各层 get）
└── <feature>/            一个域一个目录：<feature>.service.ts 的 createXxxService(deps) + 该域私有的纯逻辑文件
```

当前成员（`ServiceSet` 十三个域）：

| 成员 | 域 | 形态 |
|---|---|---|
| `appearance` | 外观 | 闭包成员 |
| `chatConfig` | 聊天配置 | core 成员直露（`preferences` / `compaction`）+ 绑定键的闭包（`richText` / `notifications`） |
| `updates` | 更新检查 | 闭包成员 |
| `storage` | 存储备份 / 清理 / 日志导出 | 闭包成员 |
| `agents` | 智能体 | core 成员直露 + 闭包成员（`createBlank` / `picker` / `exportYaml` / `importYaml`） |
| `cloudSync` | 云同步 | 闭包成员 |
| `usageStats` | 数据统计 | core 成员直露（`service`） |
| `smartSortRule` | 智能排序规则 | core 成员直露（`rule`）+ `importRules` / `exportRules` |
| `providers` | 服务商与模型 | core 成员直露 + `modelLabel` |
| `search` | 搜索引擎 | 成员就是 core 的 `SearchConfigStore`，没有域服务文件 |
| `mcp` | MCP | 切片与 SKSP 直露 + OAuth 闭包成员 |
| `skills` | 技能 | core 成员直露 + `exportZip` |
| `notifications` | 消息通知 | 模块级单例 `AgentFinishedNotification` 原样露出（带不能按 runtime 重建的模块状态，所以不建域服务） |

三种形态的取舍：没有手机侧逻辑的域不写转发函数，把 core 服务对象作为成员直接露出；有手机侧逻辑（过滤、编排、绑定键 / 默认值）的写成闭包函数；带模块状态的单例直接露出那个 namespace 对象。

## 怎么用

- **应用启动**（`runtime/novel-master-context.tsx`）：runtime 就绪后 `Services.provide(ServiceFactory.create(runtime, store))`，与 `Repositories.provide(...)` 同一批、在 `setStatus('ready')` 之前；retry 重建时同一行再跑一次，自然换上新 runtime 的服务。
- **各层**：`Services.get().<域>.<成员>`，在事件回调和 effect 体内现取，不在模块顶层缓存。`ServiceFactory.create` 必须全部同步、无 await。
- **域服务用 `createXxxService(deps)` 形态**，`deps` 只收它封装的那几个 core 服务对象（以及需要的 `UiPrefStore`），不持整个 runtime；纯 core 的域不写转发函数，把 core 服务作为成员直接露出（`chatConfig.preferences`）。
- **没有装配方时 `Services.get()` 直接 `AssertionError`**：每个域服务都依赖 runtime，没有可回退的无状态成员，提前访问就是装配顺序错误。
- **单测不走注册表**：直接 `createXxxService(mockDeps)`；页面测试 `jest.mock('@/lib/service/services')` 给一个带所需域的对象。`Services.get()` 的桩要返回固定引用（页面的 `useCallback` / `useFetch` 依赖里有服务对象，每次新建会无限重跑）。
- **工厂的返回类型要能写出名字**：`ServiceSet` 被别的文件引用时，靠 `ReturnType<typeof createXxxService>` 推断的成员类型若指向 core 内部 impl 会报 TS2883，所以域服务声明显式接口、工厂写显式返回类型（`providers.service.ts`）。
- 类型一律从 `service-set.port.ts` 与各域服务文件取：`ServiceSet`、`AppearanceService`、`ChatConfigService`、`UpdatesService`……
- 服务是「对 core 的出口」，不是杂物袋：页面里不出现 `runtime` 这个变量；仓储经 `Repositories.get()` 取。
- 域之间可以横向引用（`storage` 用 cloud-sync 的本地状态、`cloudSync` 用 storage 的备份导出），但页面不 import 别的域的服务文件，跨域的数据经各自成员取（如统计页的筛选项经 `providers`）。

## 守卫

`__tests__/chat-sessions-static-guard.test.ts` 的「设置页不直接碰 runtime / 旧服务目录」读源码断言：清单里的设置页与业务组件不出现 `runtime.` 成员访问（core 字段 `def.runtime?.x` 不算）、不 import `hooks/useRuntime` 与旧 `services/` `storage/` `update-check/`，例外为零。新增设置页要加进清单 `SETTINGS_SOURCES`。
