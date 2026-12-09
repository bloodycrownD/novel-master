# service

服务层：对页面而言，core 的出口是**静态登记表 `Services.get('<行名>')`**——页面不 import 任何单个域服务文件，也不碰 runtime。

## 目录

```text
lib/service/
├── registry.ts           登记表：条目表 entries + 行缓存 cache + 行表 rows + Services（install / register / get / pick）+ 测试专用行清单（__rowEntries / __callRow）
├── service-set.port.ts   契约（纯类型，零运行时导出）：RuntimeEntries（底层条目）+ ServiceRows（登记行）→ ServiceSet 并集；跨域类型根枢纽的 re-export 段也在这里
├── <feature>/            一个域一个目录：port/<主体>.port.ts 显式接口 + impl/<主体>.service.ts 的 createXxxService(deps) + 该域私有的纯逻辑文件（留域根）
├── runtime-holder.ts     〔过渡〕持 runtime 的 holder（界面层禁引，有守卫）——C1 双轨保留，C4 删
├── services.ts           〔过渡〕旧 ServiceSet 注册表（空参 get()）——C1 双轨保留，C2 起转发到行实例，C4 删
└── service-factory.ts    〔过渡〕旧 ServiceFactory——C2 改为从 registry 行取值组装（单一实例源），C4 删
```

## 登记表范式（service-composition §2/§3）

两层名字，一个并集：

- **底层条目**（`RuntimeEntries`）：名字 = `lib/manager/runtime.port.ts` 的成员名；其中 5 个与手机端服务行撞名的（skills / mcp / providers / usageStats / smartSortRule）在 install 时改登 `core` 前缀名（RENAMED 映射）。**组装根 `Services.install(rt)` 整体替换条目并清行缓存**——重建运行时后，任何 `deps.X` / `Services.get(...)` 读到的就是新代。
- **服务行与仓储行**（`ServiceRows`）：每行一个工厂 `(get: ServiceAccessor) => 实例`，名字集合锁死在 `service-set.port.ts` 的接口声明里（决定 3）。manager（sessionStreamUnitManager）不在行表里，由组装根 `Services.register('sessionStreamUnitManager', ...)` 补登。

取用两通道（`ServiceAccessor`）：

- `Services.get('<行名>')`：按 entries → cache → 行工厂解析；构造期互读/自读当场 AssertionError（环在装配期暴露，不留到运行中途）。
- `pick(...names)`：返回 defineProperty getter 对象，是 **impl 方法体的懒依赖主通道**——方法体读 `deps.X` 的那一刻才查表，换代后自动拿到新条目。

**行工厂硬规则（裁决 8）**：纯装配、零副作用、不抛。构造体直接语句只允许建闭包、建普通对象/Map/Set 字段、读取 deps 的一次性私有装配；不允许 throw、register/subscribe/addEventListener、setTimeout/setInterval、IO、对连接类条目（conn/kkv/sessionKkv）的长生命周期捕获。`__tests__/registry-rows.test.ts` 双档核对：stub accessor 档断言不抛且返回非空对象，真 accessor 档经 getEntry 链路让构造期环当场红。

## 怎么用

- **组装根只有 `src/bootstrap/app-entry.ts`**：`Services.install(rt)` 在会话装载之前（§4.2 步骤 3），`Services.register(...)` 紧随 manager 构造（步骤 5）；启动清理链等新取件从 `Services.get(...)` 走。其余文件一律只读不写。
- **各层**：`Services.get('<行名>').<方法>`，在事件回调和 effect 体内现取。**不得缓存进 useMemo / useRef / 模块变量**——构造期绑定行的换代通道就是 install 清行缓存，缓存行实例会攥住旧代快照。
- **域服务用 `createXxxService(deps)` 形态**：`deps` 是具名依赖对象（裁决 5，含单 conn 族），只收该域封装的成员，不持整个 runtime；impl 方法体经 `pick(...)` 懒取依赖。
- **port/impl 分层**：`port/<主体>.port.ts` 只放显式 interface 与随迁类型（`XxxServiceDeps`、窄句柄类型），零运行时代码；`impl/<主体>.service.ts` 放工厂与方法体，import 类型只指本域 `../port/`。`service-set.port.ts` 从 port 取成员类型，行表从 impl 取工厂——port→impl 反向引用不允许。
- **工厂的返回类型要能写出名字**：域服务一律显式 interface（`port/<主体>.port.ts`）+ 工厂显式返回类型标注（`createXxxService(deps): XxxService`）——方法面漏抄会在编译期爆红，不会静默丢失；不用 `ReturnType<typeof createXxxService>` 反推。
- **页面与组件的类型只从 `service-set.port.ts` 取**：它导出 `ServiceSet` 与消费方会用到的成员类型/签名类型；域服务 port 内部的类型不出域，页面不 import 单域服务文件，常量一律做成服务成员。
- **单测不走登记表**：直接 `createXxxService(mockDeps)`；页面测试 mock `@/lib/service/registry` 给一个带所需行的对象。`Services.get(...)` 的桩要返回固定引用（页面的 `useCallback` / `useFetch` 依赖里有服务对象，每次新建会无限重跑）。
- **域之间可以横向引用**（`storage` 用 cloud-sync 的本地状态、`cloudSync` 用 storage 的备份导出），但页面不 import 别的域的服务文件，跨域的数据经各自成员取（如统计页的筛选项经 `providers`）。
- 服务是「对 core 的出口」，不是杂物袋：页面里不出现 `runtime` 这个变量；上一份 runtime 由 bootstrap 模块级自管（裁决 2），对界面只暴露 `AppHandle.generation` 与 `onGenerationChange`。

## C1 过渡态（双轨，随批退役）

登记表与本目录旧三件 holder 并行供血：`src/bootstrap/app-entry.ts` 同时调 `Services.install(rt)` + `Services.register(manager)` + 旧三件（`Repositories.provide` / 旧 `Services.provide(ServiceFactory.create(...))` / `RuntimeHolder.set`）。C1 的新取件只切启动清理链两件（`sessionRepo` / `fileIoRepo`）；其余消费方按批次切换——C2 起 `service-factory.ts` 改为从行取值组装（旧 `Services.get()` 返回的成员 = 行实例，单一实例源），C3 切 scope 行，C4 删 `runtime-holder.ts` / `services.ts` / `service-factory.ts`。过渡期界面仍走旧 `Services.get().<域>`，域清单见 git 历史（本文件按最终态重写，过渡期成员表不再维护）。

## 守卫

`__tests__/chat-sessions-static-guard.test.ts` 的「设置页不直接碰 runtime / 旧服务目录」读源码断言：清单里的设置页与业务组件不出现 `runtime.` 成员访问（core 字段 `def.runtime?.x` 不算）、不 import `hooks/useRuntime` 与旧 `services/` `storage/` `update-check/`，也不直接 import 单域服务文件（只放行 `services.ts` 与 `service-set.port.ts`；聊天树的 `files` / `chat` / `projects` 老式服务暂不拦），例外为零。清单本身有反向断言：`lib/service` 与 `runtime/` 之外凡是调用 `Services.get(` 的文件必须登记，新增设置页漏登记会红。登记表批次相关的守卫断言（registry 豁免、REGISTRY_CONSUMERS 退役）随 C1/C4 批次适配。
