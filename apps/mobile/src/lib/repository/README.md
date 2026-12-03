# repository

仓储层：对外只有两个入口，**使用方不 import `impl/` 里的任何单个实现**。

```text
lib/repository/
├── port/                  契约（纯类型，零运行时导出）：七个 *.port.ts + repositories.port.ts（RepositorySet / RepositoryDeps）
├── impl/                  实现：包 core 服务、本地文件、KKV、系统文件选择器
├── repository-factory.ts  RepositoryFactory —— 唯一 import impl/ 的地方
└── repositories.ts        Repositories —— 运行时注册表（应用启动时 provide，各层 get）
```

| port | impl | 管什么 | 状态 |
|---|---|---|---|
| `project.port` | `project.repository` | core 项目 / 会话服务的触点 | 由 core 服务构造 |
| `session.port` | `session.repository` | core 会话服务的触点 | 由 core 服务构造 |
| `vfs.port` | `vfs.repository` | VFS 删除 / 新建 / 规则快照刷新（core throw → Result 的边界） | 无状态函数包 |
| `vfs-io.port` | `vfs-io.repository` | VFS 导入导出（选文件 → core 两段式 → 另存为）+ 导入格式 MIME 白名单 | 无状态函数包 |
| `document-io.port` | `document-io.repository` | 系统文档选择器 / 另存为的编排 | 无状态函数包 |
| `file-io.port` | `rn-file-io.repository` | RN 文件 URI / 字节转换 / blob-util fs 取用 | 无状态函数包 |
| `appearance-pref.port` | `appearance-pref.repository` | 外观偏好（KKV）读写 | 无状态函数包 |

## 怎么用

- **应用启动**（`runtime/novel-master-context.tsx`）：`Repositories.provide(RepositoryFactory.create(runtime))`。
- **各层（hook / manager / service / shell）**：`Repositories.get().vfs.deleteEntry(...)`。带状态的 `project` / `session` 只在 provide 之后可用，提前访问是装配顺序错误（`AssertionError`）。
- **service 工厂**按需只构造一个仓储：`RepositoryFactory.project(...)` / `RepositoryFactory.session(...)`。
- 类型一律从 `port/` 取：`ProjectPort`、`RepositorySet`、`ImportBytesParams`……
- **单测**不需要 provide：没有注册表时回退一份无状态仓储，`jest.mock('@/lib/repository/impl/xxx.repository')` 照常生效（工厂引用的就是这些模块）。

## 守卫

`__tests__/chat-sessions-static-guard.test.ts`（T-U2）：`port/` 只有类型导出且无值 import；`lib` 各层与 `shell` 对 `impl/` 只许 `import type`（语句级抽取，多行与相对路径形式同样命中）。老目录（`services/`、`db/`、`webview-host/`）还直引 impl 的迁移债登记在同一测试的 `MIGRATION_DEBT_OLD_DIR_IMPL`（文件 → 处数，实际违规集合必须与登记完全相等）：新增直引会红，清掉一处要同步删一行登记；随各自功能的重构清掉。
