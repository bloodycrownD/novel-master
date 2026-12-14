# repository

仓储层，按功能分包：每个功能一个目录，`port/` 是契约（纯类型，零运行时导出），`impl/` 是实现。对外只有登记表（`lib/container/index.ts`）的仓储行一个入口，**使用方不 import `impl/` 里的任何单个实现**。

```text
lib/repository/
├── ui-pref/               port|impl + app-ui-keys.ts（KKV nm-mobile-ui 的键名常量与默认值，键随功能走）
├── appearance-pref/       port|impl
├── project/               port|impl
├── session/               port|impl
├── vfs/                   port|impl
├── vfs-io/                port|impl
├── document-io/           port|impl
└── file-io/               port|impl（实现是 rn-file-io.repository）
```

| 功能 | port | impl | 管什么 | 装配 |
|---|---|---|---|---|
| project | `project.port` | `project.repository` | core 项目 / 会话服务的触点 | `createProjectRepository({projects, sessions})`，登记行 projectRepository（pick 懒解析） |
| session | `session.port` | `session.repository` | core 会话服务的触点 | `createSessionRepository({sessions})`，登记行 sessionRepository（pick 懒解析） |
| vfs | `vfs.port` | `vfs.repository` | VFS 删除 / 新建 / 规则快照刷新（core throw → Result 的边界） | 登记行 vfsRepository（懒 deps 收拢，spec §6 第 2 处） |
| vfs-io | `vfs-io.port` | `vfs-io.repository` | VFS 导入导出（选文件 → core 两段式 → 另存为）+ 导入格式 MIME 白名单 | 登记行 vfsIoRepository（同上） |
| document-io | `document-io.port` | `document-io.repository` | 系统文档选择器 / 另存为的编排 | 登记行 documentIoRepository（无状态函数包，静态对象直包） |
| file-io | `file-io.port` | `rn-file-io.repository` | RN 文件 URI / 字节转换 / blob-util fs 取用 | 登记行 fileIoRepository（同上） |
| appearance-pref | `appearance-pref.port` | `appearance-pref.repository` | 外观偏好（KKV）读写 | 登记行 appearancePrefRepository（懒 deps） |
| ui-pref | `ui-pref.port` | `ui-pref.repository` | 手机本地偏好（KKV `nm-mobile-ui`）的读写、更新偏好、版本纪元 | 登记行 uiPrefRepository（`UiPrefRepository.create(kkv)`） |

## 怎么用

- **各层（hook / manager / service / shell）**：只认登记表（`lib/container/index.ts` / `service-set.port.ts` 的 ServiceRows 仓储行），按行取用；impl 的 deps 经行体 `get.pick(...)` 懒解析（spec service-composition §3/§6）。
- **仓储类型**一律从各功能 `port/` 取：`ProjectPort`、`ImportBytesParams`……仓储行的类型在 `service-set.port.ts` 的 ServiceRows 直接声明（`RepositorySet` 已随 `port/repositories.port.ts` 删除退役）。
- **带状态的 project / session**：工厂收 deps 对象 `{projects}` / `{projects, sessions}`，registry 两行以 `get.pick(...)` 供 deps——成员在方法体读取那一刻才查表，换代（`Container.install` 清行缓存）后自然拿新值。
- **手机本地偏好的键名常量**在 `ui-pref/app-ui-keys.ts`（`APP_UI_KEY_*` / `APP_UI_DEFAULTS`）：它是带运行时值的数据契约，`port/` 放不下，所以与 port|impl 同级住在功能目录根部；`UiPrefStore`（`ui-pref/port/ui-pref.port.ts`）是「一个 KKV 偏好口」的类型，需要它的服务以参数收它，不自己 create（类型经 `service-set.port.ts` 根枢纽 re-export）。
- **单测**：登记表不依赖旧 `Repositories.provide`（已随 C5 删除退役），`jest.mock('@/lib/repository/<功能>/impl/xxx.repository')` 照常生效。

## 守卫

`__tests__/chat-sessions-static-guard.test.ts`（T-U2）：各功能 `port/` 只有类型导出且无值 import；`lib` 各层与 `shell` 对 `impl/` 只许 `import type`（语句级抽取，多行与相对路径形式同样命中）。归位文件直引 impl 的迁移债登记在同一测试的 `MIGRATION_DEBT_MOVED_IMPL`（log-sink.mobile 的 document-io、db-file-path 的 rn-file-io）。webview-asset-uri 的 impl 直引债（经 `RnFileIo.toFileUri` 拼 iOS 的 file:// URI）已随 mobile-boundary 片6 把它归位 `lib/utils` 内联清账——两行等价实现就地镜像并注明来源（utils 禁引 repository），登记随之删行退役。登记表是「文件 → 处数」，实际违规集合必须与登记完全相等：新增直引会红，清掉一处要同步删一行登记；随各自功能的重构清掉。
