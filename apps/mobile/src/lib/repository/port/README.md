# repository/port

仓储对外暴露的契约（纯类型，零运行时导出）。消费方（manager / service / hook）的**依赖声明**只 import 这里；实现在 `../impl/`。

两类仓储的用法不同：

- **带状态的工厂仓储**（project、session）：由组装点用 core 服务构造，经依赖注入传给 manager / service，接收方的类型写 `ProjectPort` / `SessionPort`。
- **无状态函数包**（vfs、vfs-io、document-io、file-io、appearance-pref）：没有状态可注入，调用方直接 import 实现对象（`VfsRepository.deleteEntry(...)`），类型只出现在参数 / 返回值上，从 port 取。

| port | impl | 管什么 |
|---|---|---|
| `project.port` | `project.repository` | core 项目 / 会话服务的触点 |
| `session.port` | `session.repository` | core 会话服务的触点 |
| `vfs.port` | `vfs.repository` | VFS 删除 / 新建 / 规则快照刷新（core throw → Result 的边界） |
| `vfs-io.port` | `vfs-io.repository` | VFS 导入导出（选文件 → core 两段式 → 另存为） |
| `document-io.port` | `document-io.repository` | 系统文档选择器 / 另存为的编排 |
| `file-io.port` | `rn-file-io.repository` | RN 文件 URI / 字节转换 / blob-util fs 取用 |
| `appearance-pref.port` | `appearance-pref.repository` | 外观偏好（KKV）读写 |
