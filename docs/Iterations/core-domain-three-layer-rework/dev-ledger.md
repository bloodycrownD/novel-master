# 开发台账（core-domain 三层重构·搬迁）

编号 | 文件（新路径） | 一句话说明。编号即 move-map.md 表 a 的旧路径，逐行对应；由各执行节点追加，勿覆盖他人行。

## 表 a·vfs 节（54 文件，2026-12-06 移动完成，git mv，未改内容）

| 编号（move-map 旧路径） | 文件（新路径） | 说明 |
|---|---|---|
| packages/core/src/domain/vfs/content-store/impl/sqlite-vfs-content-store.ts | packages/core/src/domain/repo/vfs/sqlite-vfs-content-store.ts | repo |
| packages/core/src/domain/vfs/content-store/vfs-content-store.port.ts | packages/core/src/domain/repo/vfs/vfs-content-store.port.ts | repo |
| packages/core/src/domain/vfs/content-store/logic/blob-bytes-codec.ts | packages/core/src/domain/repo/vfs/blob-bytes-codec.ts | repo |
| packages/core/src/domain/vfs/content-store/logic/resolve-stored-content.ts | packages/core/src/domain/repo/vfs/resolve-stored-content.ts | repo |
| packages/core/src/domain/vfs/content-store/logic/zlib-accelerator.ts | packages/core/src/domain/component/common/zlib-accelerator.ts | component/common |
| packages/core/src/domain/vfs/content-store/logic/zlib-codec.ts | packages/core/src/domain/component/common/zlib-codec.ts | component/common |
| packages/core/src/domain/vfs/logic/action-xml-to-tool-uses.ts | packages/core/src/domain/component/vfs/action-xml-to-tool-uses.ts | component/vfs |
| packages/core/src/domain/vfs/logic/agent-allowed-paths.ts | packages/core/src/domain/component/vfs/agent-allowed-paths.ts | component/vfs |
| packages/core/src/domain/vfs/logic/compute-replace-not-found-error.ts | packages/core/src/domain/component/vfs/compute-replace-not-found-error.ts | component/vfs |
| packages/core/src/domain/vfs/logic/compute-replace-result.ts | packages/core/src/domain/component/vfs/compute-replace-result.ts | component/vfs |
| packages/core/src/domain/vfs/logic/ensure-parent-dirs.ts | packages/core/src/domain/manager/vfs/ensure-parent-dirs.ts | manager/vfs |
| packages/core/src/domain/vfs/logic/extract-mutating-paths.ts | packages/core/src/domain/manager/tool/extract-mutating-paths.ts | manager/tool |
| packages/core/src/domain/vfs/logic/file-history.ts | packages/core/src/domain/manager/vfs/file-history.ts | manager/vfs |
| packages/core/src/domain/vfs/logic/format-vfs-error-for-llm.ts | packages/core/src/domain/component/vfs/format-vfs-error-for-llm.ts | component/vfs |
| packages/core/src/domain/vfs/logic/format-vfs-error-for-user.ts | packages/core/src/domain/component/vfs/format-vfs-error-for-user.ts | component/vfs |
| packages/core/src/domain/vfs/logic/longest-common-substring.ts | packages/core/src/domain/component/vfs/longest-common-substring.ts | component/vfs |
| packages/core/src/domain/vfs/logic/normalize-for-match.ts | packages/core/src/domain/component/vfs/normalize-for-match.ts | component/vfs |
| packages/core/src/domain/vfs/logic/parent-dir.ts | packages/core/src/domain/component/vfs/parent-dir.ts | component/vfs |
| packages/core/src/domain/vfs/logic/read-user-vfs-save-baseline.ts | packages/core/src/domain/manager/vfs/read-user-vfs-save-baseline.ts | manager/vfs |
| packages/core/src/domain/vfs/logic/restore-mutating-path-heads.ts | packages/core/src/domain/manager/vfs/restore-mutating-path-heads.ts | manager/vfs |
| packages/core/src/domain/vfs/logic/revision-pair-key.ts | packages/core/src/domain/component/vfs/revision-pair-key.ts | component/vfs |
| packages/core/src/domain/vfs/logic/seed-live-head-revisions.ts | packages/core/src/domain/manager/vfs/seed-live-head-revisions.ts | manager/vfs |
| packages/core/src/domain/vfs/logic/user-vfs-action-xml.ts | packages/core/src/domain/component/vfs/user-vfs-action-xml.ts | component/vfs |
| packages/core/src/domain/vfs/logic/user-vfs-save-mapping.ts | packages/core/src/domain/component/vfs/user-vfs-save-mapping.ts | component/vfs |
| packages/core/src/domain/vfs/logic/validate-entry-name.ts | packages/core/src/domain/component/vfs/validate-entry-name.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-batch-path.ts | packages/core/src/domain/component/vfs/vfs-batch-path.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-copy.ts | packages/core/src/domain/component/vfs/vfs-copy.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-entry-ops.ts | packages/core/src/domain/component/vfs/vfs-entry-ops.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-exclude-prefixes.ts | packages/core/src/domain/component/vfs/vfs-exclude-prefixes.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-grep.ts | packages/core/src/domain/component/vfs/vfs-grep.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-import-chunk.ts | packages/core/src/domain/component/vfs/vfs-import-chunk.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-move.ts | packages/core/src/domain/component/vfs/vfs-move.ts | component/vfs |
| packages/core/src/domain/vfs/logic/vfs-tree-copy.ts | packages/core/src/domain/manager/vfs/vfs-tree-copy.ts | manager/vfs |
| packages/core/src/domain/vfs/logic/vfs-zip-archive.ts | packages/core/src/domain/component/zip/vfs-zip-archive.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-build.ts | packages/core/src/domain/component/zip/vfs-zip-build.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-central-dir.ts | packages/core/src/domain/component/zip/vfs-zip-central-dir.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-filename-decode.ts | packages/core/src/domain/component/zip/vfs-zip-filename-decode.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-limits.ts | packages/core/src/domain/component/zip/vfs-zip-limits.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-parse.ts | packages/core/src/domain/component/zip/vfs-zip-parse.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-path.ts | packages/core/src/domain/component/zip/vfs-zip-path.ts | component/zip |
| packages/core/src/domain/vfs/logic/vfs-zip-validate.ts | packages/core/src/domain/component/zip/vfs-zip-validate.ts | component/zip |
| packages/core/src/domain/vfs/logic/write-with-revision.ts | packages/core/src/domain/manager/vfs/write-with-revision.ts | manager/vfs |
| packages/core/src/domain/vfs/model/vfs-content-size.ts | packages/core/src/domain/model/vfs/vfs-content-size.ts | model/vfs |
| packages/core/src/domain/vfs/model/vfs-entry.ts | packages/core/src/domain/model/vfs/vfs-entry.ts | model/vfs |
| packages/core/src/domain/vfs/model/vfs-list-entry.ts | packages/core/src/domain/model/vfs/vfs-list-entry.ts | model/vfs |
| packages/core/src/domain/vfs/model/vfs-options.ts | packages/core/src/domain/model/vfs/vfs-options.ts | model/vfs |
| packages/core/src/domain/vfs/model/vfs-revision.ts | packages/core/src/domain/model/vfs/vfs-revision.ts | model/vfs |
| packages/core/src/domain/vfs/ports/vfs-io.port.ts | packages/core/src/domain/model/vfs/vfs-io.port.ts | model/vfs |
| packages/core/src/domain/vfs/ports/vfs-restore.port.ts | packages/core/src/domain/model/vfs/vfs-restore.port.ts | model/vfs |
| packages/core/src/domain/vfs/ports/vfs-service.port.ts | packages/core/src/domain/model/vfs/vfs-service.port.ts | model/vfs |
| packages/core/src/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.ts | packages/core/src/domain/repo/vfs/sqlite-vfs-entry.repository.ts | repo/vfs |
| packages/core/src/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.ts | packages/core/src/domain/repo/vfs/sqlite-vfs-revision.repository.ts | repo/vfs |
| packages/core/src/domain/vfs/repositories/vfs-entry.port.ts | packages/core/src/domain/repo/vfs/vfs-entry.port.ts | repo/vfs |
| packages/core/src/domain/vfs/repositories/vfs-revision.port.ts | packages/core/src/domain/repo/vfs/vfs-revision.port.ts | repo/vfs |

## 表 a·chat / prompt / agent 节（74 文件移动，2026-12-06，git mv，未改内容）

### chat（48 文件）

| 编号（move-map 旧路径） | 文件（新路径） | 说明 |
|---|---|---|
| packages/core/src/domain/chat/content/format-message-cli.ts | packages/core/src/domain/component/chat/content/format-message-cli.ts | component/chat |
| packages/core/src/domain/chat/content/message-body-text.ts | packages/core/src/domain/component/chat/content/message-body-text.ts | component/chat |
| packages/core/src/domain/chat/content/parse-message-content.ts | packages/core/src/domain/component/chat/content/parse-message-content.ts | component/chat |
| packages/core/src/domain/chat/content/text-blocks.ts | packages/core/src/domain/component/chat/content/text-blocks.ts | component/chat |
| packages/core/src/domain/chat/i18n/keys.ts | packages/core/src/domain/component/chat/i18n/keys.ts | component/chat |
| packages/core/src/domain/chat/logic/attachment/attach-budget.ts | packages/core/src/domain/component/chat/attachment/attach-budget.ts | component/chat |
| packages/core/src/domain/chat/logic/attachment/attachment-scanner.ts | packages/core/src/domain/component/chat/attachment/attachment-scanner.ts | component/chat |
| packages/core/src/domain/chat/logic/attachment/attachment-xml-codec.ts | packages/core/src/domain/component/chat/attachment/attachment-xml-codec.ts | component/chat |
| packages/core/src/domain/chat/logic/attachment/prompt-path-seen.ts | packages/core/src/domain/component/chat/attachment/prompt-path-seen.ts | component/chat |
| packages/core/src/domain/chat/logic/attachment/render-dir-attach-tree.ts | packages/core/src/domain/component/chat/attachment/render-dir-attach-tree.ts | component/chat |
| packages/core/src/domain/chat/logic/chat-annotate-draft-store.ts | packages/core/src/domain/manager/chat/chat-annotate-draft-store.ts | manager/chat |
| packages/core/src/domain/chat/logic/composer/composer-at-path.ts | packages/core/src/domain/component/chat/composer/composer-at-path.ts | component/chat |
| packages/core/src/domain/chat/logic/composer/composer-chips.ts | packages/core/src/domain/component/chat/composer/composer-chips.ts | component/chat |
| packages/core/src/domain/chat/logic/composer/composer-send-policy.ts | packages/core/src/domain/component/chat/composer/composer-send-policy.ts | component/chat |
| packages/core/src/domain/chat/logic/fork-copy-seeder.ts | packages/core/src/domain/manager/chat/fork-copy-seeder.ts | manager/chat |
| packages/core/src/domain/chat/logic/message/attachment-path.ts | packages/core/src/domain/component/chat/message/attachment-path.ts | component/chat |
| packages/core/src/domain/chat/logic/message/chat-message.ts | packages/core/src/domain/component/chat/message/chat-message.ts | component/chat |
| packages/core/src/domain/chat/logic/prompt/attachment-hydrator.ts | packages/core/src/domain/manager/chat/attachment-hydrator.ts | manager/chat |
| packages/core/src/domain/chat/logic/prompt/prompt-assembler.ts | packages/core/src/domain/manager/chat/prompt-assembler.ts | manager/chat |
| packages/core/src/domain/chat/logic/prompt/user-message-formatter.ts | packages/core/src/domain/component/chat/prompt/user-message-formatter.ts | component/chat |
| packages/core/src/domain/chat/logic/resolve-chat-link-target.ts | packages/core/src/domain/component/chat/resolve-chat-link-target.ts | component/chat |
| packages/core/src/domain/chat/logic/skill-tool-ref.ts | packages/core/src/domain/component/chat/skill-tool-ref.ts | component/chat |
| packages/core/src/domain/chat/logic/vfs-turn/user-vfs-turn-constants.ts | packages/core/src/domain/component/chat/vfs-turn/user-vfs-turn-constants.ts | component/chat |
| packages/core/src/domain/chat/logic/vfs-turn/user-vfs-turn-view.ts | packages/core/src/domain/component/chat/vfs-turn/user-vfs-turn-view.ts | component/chat |
| packages/core/src/domain/chat/model/annotate-draft.schema.ts | packages/core/src/domain/model/chat/annotate-draft.schema.ts | model/chat |
| packages/core/src/domain/chat/model/composer-draft.schema.ts | packages/core/src/domain/model/chat/composer-draft.schema.ts | model/chat |
| packages/core/src/domain/chat/model/content-block.ts | packages/core/src/domain/model/chat/content-block.ts | model/chat |
| packages/core/src/domain/chat/model/message-attachment.schema.ts | packages/core/src/domain/model/chat/message-attachment.schema.ts | model/chat |
| packages/core/src/domain/chat/model/message-metadata.ts | packages/core/src/domain/model/chat/message-metadata.ts | model/chat |
| packages/core/src/domain/chat/model/message-usage.ts | packages/core/src/domain/model/chat/message-usage.ts | model/chat |
| packages/core/src/domain/chat/model/message.ts | packages/core/src/domain/model/chat/message.ts | model/chat |
| packages/core/src/domain/chat/model/project-agent-config.schema.ts | packages/core/src/domain/model/chat/project-agent-config.schema.ts | model/chat |
| packages/core/src/domain/chat/model/project-agent-config.ts | packages/core/src/domain/model/chat/project-agent-config.ts | model/chat |
| packages/core/src/domain/chat/model/project.ts | packages/core/src/domain/model/chat/project.ts | model/chat |
| packages/core/src/domain/chat/model/session-agent-config.schema.ts | packages/core/src/domain/model/chat/session-agent-config.schema.ts | model/chat |
| packages/core/src/domain/chat/model/session-agent-config.ts | packages/core/src/domain/model/chat/session-agent-config.ts | model/chat |
| packages/core/src/domain/chat/model/session.ts | packages/core/src/domain/model/chat/session.ts | model/chat |
| packages/core/src/domain/chat/presentation/attachment-chip.ts | packages/core/src/domain/component/chat/presentation/attachment-chip.ts | component/chat |
| packages/core/src/domain/chat/presentation/chip-keys.ts | packages/core/src/domain/component/chat/presentation/chip-keys.ts | component/chat |
| packages/core/src/domain/chat/presentation/rollback-confirm.ts | packages/core/src/domain/component/chat/presentation/rollback-confirm.ts | component/chat |
| packages/core/src/domain/chat/presentation/tool-summary.ts | packages/core/src/domain/component/chat/presentation/tool-summary.ts | component/chat |
| packages/core/src/domain/chat/repositories/impl/base-sqlite-chat-repository.ts | packages/core/src/domain/repo/chat/base-sqlite-chat-repository.ts | repo/chat |
| packages/core/src/domain/chat/repositories/impl/sqlite-message.repository.ts | packages/core/src/domain/repo/chat/sqlite-message.repository.ts | repo/chat |
| packages/core/src/domain/chat/repositories/impl/sqlite-project.repository.ts | packages/core/src/domain/repo/chat/sqlite-project.repository.ts | repo/chat |
| packages/core/src/domain/chat/repositories/impl/sqlite-session.repository.ts | packages/core/src/domain/repo/chat/sqlite-session.repository.ts | repo/chat |
| packages/core/src/domain/chat/repositories/message.port.ts | packages/core/src/domain/repo/chat/message.port.ts | repo/chat |
| packages/core/src/domain/chat/repositories/project.port.ts | packages/core/src/domain/repo/chat/project.port.ts | repo/chat |
| packages/core/src/domain/chat/repositories/session.port.ts | packages/core/src/domain/repo/chat/session.port.ts | repo/chat |

### prompt（8 文件移动；message-body.ts 在底账标「删除，不迁移」，本节点未动）

| 编号（move-map 旧路径） | 文件（新路径） | 说明 |
|---|---|---|
| packages/core/src/domain/prompt/logic/agent-prompt-layout-wire.ts | packages/core/src/domain/model/prompt/agent-prompt-layout-wire.ts | model/prompt |
| packages/core/src/domain/prompt/logic/validate-agent-prompt-layout.ts | packages/core/src/domain/model/prompt/validate-agent-prompt-layout.ts | model/prompt |
| packages/core/src/domain/prompt/logic/normalize-agent-prompt-layout.ts | packages/core/src/domain/model/prompt/normalize-agent-prompt-layout.ts | model/prompt |
| packages/core/src/domain/prompt/logic/validate-dynamic-macros.ts | packages/core/src/domain/model/prompt/validate-dynamic-macros.ts | model/prompt |
| packages/core/src/domain/prompt/logic/expand-dynamic-macros.ts | packages/core/src/domain/manager/prompt/expand-dynamic-macros.ts | manager/prompt |
| packages/core/src/domain/prompt/logic/normalize-for-llm-export.ts | packages/core/src/domain/manager/prompt/normalize-for-llm-export.ts | manager/prompt |
| packages/core/src/domain/prompt/model/agent-prompt-layout.ts | packages/core/src/domain/model/prompt/agent-prompt-layout.ts | model/prompt |
| packages/core/src/domain/prompt/model/prompt-render-context.ts | packages/core/src/domain/model/prompt/prompt-render-context.ts | model/prompt |

### agent（18 文件）

| 编号（move-map 旧路径） | 文件（新路径） | 说明 |
|---|---|---|
| packages/core/src/domain/agent/logic/agent-yaml-codec.ts | packages/core/src/domain/component/agent/agent-yaml-codec.ts | component/agent |
| packages/core/src/domain/agent/logic/doom-loop.ts | packages/core/src/domain/component/agent/doom-loop.ts | component/agent |
| packages/core/src/domain/agent/logic/resolve-agent-tools.ts | packages/core/src/domain/manager/agent/resolve-agent-tools.ts | manager/agent |
| packages/core/src/domain/agent/logic/validate-agent-definition.ts | packages/core/src/domain/component/agent/validate-agent-definition.ts | component/agent |
| packages/core/src/domain/agent/logic/validate-agent-tool-policy.ts | packages/core/src/domain/component/agent/validate-agent-tool-policy.ts | component/agent |
| packages/core/src/domain/agent/model/agent-definition-preprocess.ts | packages/core/src/domain/model/agent/agent-definition-preprocess.ts | model/agent |
| packages/core/src/domain/agent/model/agent-definition.schema.ts | packages/core/src/domain/model/agent/agent-definition.schema.ts | model/agent |
| packages/core/src/domain/agent/model/agent-definition.ts | packages/core/src/domain/model/agent/agent-definition.ts | model/agent |
| packages/core/src/domain/agent/model/agent-run-result.ts | packages/core/src/domain/model/agent/agent-run-result.ts | model/agent |
| packages/core/src/domain/agent/repositories/agent-definition.port.ts | packages/core/src/domain/repo/agent/agent-definition.port.ts | repo/agent |
| packages/core/src/domain/agent/repositories/impl/file-based-agent-definition.repository.ts | packages/core/src/domain/repo/agent/file-based-agent-definition.repository.ts | repo/agent |
| packages/core/src/domain/agent/session/agent-session.port.ts | packages/core/src/domain/model/agent/agent-session.port.ts | model/agent |
| packages/core/src/domain/agent/session/impl/in-memory-agent-session.ts | packages/core/src/domain/component/agent/in-memory-agent-session.ts | component/agent |
| packages/core/src/domain/agent/stored-config-validity/assess-agent-definition-wire.ts | packages/core/src/domain/component/agent/stored-config-validity/assess-agent-definition-wire.ts | component/agent |
| packages/core/src/domain/agent/stored-config-validity/build-default-agent-definition.ts | packages/core/src/domain/component/agent/stored-config-validity/build-default-agent-definition.ts | component/agent |
| packages/core/src/domain/agent/stored-config-validity/index.ts | packages/core/src/domain/component/agent/stored-config-validity/index.ts | component/agent |
| packages/core/src/domain/agent/stored-config-validity/labels.ts | packages/core/src/domain/component/agent/stored-config-validity/labels.ts | component/agent |
| packages/core/src/domain/agent/stored-config-validity/types.ts | packages/core/src/domain/component/agent/stored-config-validity/types.ts | component/agent |

## 表 a·mcp / provider / skills / tool 节（80 文件移动，2026-12-06，git mv，未改内容）

| 编号（move-map 旧路径） | 文件（新路径） | 说明 |
|---|---|---|
| packages/core/src/domain/mcp/logic/classify-mcp-failure.ts | packages/core/src/domain/component/mcp/classify-mcp-failure.ts | component/mcp |
| packages/core/src/domain/mcp/logic/parse-mcp-server-config.ts | packages/core/src/domain/component/mcp/parse-mcp-server-config.ts | component/mcp |
| packages/core/src/domain/mcp/logic/rename-mcp-server.ts | packages/core/src/domain/manager/mcp/rename-mcp-server.ts | manager/mcp |
| packages/core/src/domain/mcp/logic/render-mcp-tool-result.ts | packages/core/src/domain/component/mcp/render-mcp-tool-result.ts | component/mcp |
| packages/core/src/domain/mcp/logic/slugify-mcp-tool-name.ts | packages/core/src/domain/component/mcp/slugify-mcp-tool-name.ts | component/mcp |
| packages/core/src/domain/mcp/logic/to-nm-tool.ts | packages/core/src/domain/manager/mcp/to-nm-tool.ts | manager/mcp |
| packages/core/src/domain/mcp/model/mcp-failure.ts | packages/core/src/domain/model/mcp/mcp-failure.ts | model/mcp |
| packages/core/src/domain/mcp/model/mcp-server-config.ts | packages/core/src/domain/model/mcp/mcp-server-config.ts | model/mcp |
| packages/core/src/domain/mcp/model/mcp-tool-snapshot.ts | packages/core/src/domain/model/mcp/mcp-tool-snapshot.ts | model/mcp |
| packages/core/src/domain/mcp/ports/mcp-config-store.port.ts | packages/core/src/domain/model/mcp/mcp-config-store.port.ts | model/mcp |
| packages/core/src/domain/mcp/ports/mcp-connection.port.ts | packages/core/src/domain/model/mcp/mcp-connection.port.ts | model/mcp |
| packages/core/src/domain/provider/logic/application-model-id.ts | packages/core/src/domain/component/provider/application-model-id.ts | component/provider |
| packages/core/src/domain/provider/logic/assert-saved-model-uuid.ts | packages/core/src/domain/manager/provider/assert-saved-model-uuid.ts | manager/provider |
| packages/core/src/domain/provider/logic/builtin-providers.ts | packages/core/src/domain/model/provider/builtin-providers.ts | model/provider |
| packages/core/src/domain/provider/logic/find-saved-model-references.ts | packages/core/src/domain/component/provider/find-saved-model-references.ts | component/provider（仅移主落点；扫描段拆 manager/provider 需改内容，留待内容步骤） |
| packages/core/src/domain/provider/logic/format-saved-model-display-name.ts | packages/core/src/domain/model/provider/format-saved-model-display-name.ts | model/provider |
| packages/core/src/domain/provider/logic/infer-llm-protocol-from-model-id.ts | packages/core/src/domain/manager/provider/infer-llm-protocol-from-model-id.ts | manager/provider |
| packages/core/src/domain/provider/logic/provider-identity-repair.ts | packages/core/src/domain/manager/provider/provider-identity-repair.ts | manager/provider |
| packages/core/src/domain/provider/logic/resolve-provider-api-key.ts | packages/core/src/domain/manager/provider/resolve-provider-api-key.ts | manager/provider |
| packages/core/src/domain/provider/logic/resolve-thinking-wire.ts | packages/core/src/domain/component/provider/resolve-thinking-wire.ts | component/provider |
| packages/core/src/domain/provider/logic/thinking-level-presets.ts | packages/core/src/domain/model/provider/thinking-level-presets.ts | model/provider |
| packages/core/src/domain/provider/model/default-saved-model-settings.ts | packages/core/src/domain/manager/provider/default-saved-model-settings.ts | manager/provider |
| packages/core/src/domain/provider/model/model-sampling-params.schema.ts | packages/core/src/domain/model/provider/model-sampling-params.schema.ts | model/provider |
| packages/core/src/domain/provider/model/model-sampling-params.ts | packages/core/src/domain/model/provider/model-sampling-params.ts | model/provider |
| packages/core/src/domain/provider/model/model-suggestion-cache.schema.ts | packages/core/src/domain/model/provider/model-suggestion-cache.schema.ts | model/provider |
| packages/core/src/domain/provider/model/model-suggestion-cache.ts | packages/core/src/domain/model/provider/model-suggestion-cache.ts | model/provider |
| packages/core/src/domain/provider/model/model-suggestion.ts | packages/core/src/domain/model/provider/model-suggestion.ts | model/provider |
| packages/core/src/domain/provider/model/model-thinking-params.schema.ts | packages/core/src/domain/model/provider/model-thinking-params.schema.ts | model/provider |
| packages/core/src/domain/provider/model/model-thinking-params.ts | packages/core/src/domain/model/provider/model-thinking-params.ts | model/provider |
| packages/core/src/domain/provider/model/protocol-sampling-defaults.ts | packages/core/src/domain/model/provider/protocol-sampling-defaults.ts | model/provider |
| packages/core/src/domain/provider/model/provider.ts | packages/core/src/domain/model/provider/provider.ts | model/provider |
| packages/core/src/domain/provider/model/saved-model-preprocess.ts | packages/core/src/domain/model/provider/saved-model-preprocess.ts | model/provider |
| packages/core/src/domain/provider/model/saved-model-settings-from-json.ts | packages/core/src/domain/model/provider/saved-model-settings-from-json.ts | model/provider |
| packages/core/src/domain/provider/model/saved-model-settings.schema.ts | packages/core/src/domain/model/provider/saved-model-settings.schema.ts | model/provider |
| packages/core/src/domain/provider/model/saved-model-settings.ts | packages/core/src/domain/model/provider/saved-model-settings.ts | model/provider |
| packages/core/src/domain/provider/model/saved-model.ts | packages/core/src/domain/model/provider/saved-model.ts | model/provider |
| packages/core/src/domain/provider/model/thinking-level-options.ts | packages/core/src/domain/model/provider/thinking-level-options.ts | model/provider |
| packages/core/src/domain/provider/model/token-counter-mode-options.ts | packages/core/src/domain/model/provider/token-counter-mode-options.ts | model/provider |
| packages/core/src/domain/provider/repositories/impl/kkv-model-suggestion.repository.ts | packages/core/src/domain/repo/provider/kkv-model-suggestion.repository.ts | repo/provider |
| packages/core/src/domain/provider/repositories/impl/sqlite-provider.repository.ts | packages/core/src/domain/repo/provider/sqlite-provider.repository.ts | repo/provider |
| packages/core/src/domain/provider/repositories/impl/sqlite-saved-model.repository.ts | packages/core/src/domain/repo/provider/sqlite-saved-model.repository.ts | repo/provider |
| packages/core/src/domain/provider/repositories/model-suggestion.port.ts | packages/core/src/domain/repo/provider/model-suggestion.port.ts | repo/provider |
| packages/core/src/domain/provider/repositories/provider.port.ts | packages/core/src/domain/repo/provider/provider.port.ts | repo/provider |
| packages/core/src/domain/provider/repositories/saved-model.port.ts | packages/core/src/domain/repo/provider/saved-model.port.ts | repo/provider |
| packages/core/src/domain/skills/logic/build-new-skill-doc.ts | packages/core/src/domain/component/skills/build-new-skill-doc.ts | component/skills |
| packages/core/src/domain/skills/logic/effective-skills.ts | packages/core/src/domain/component/effective-skills/effective-skills.ts | component/effective-skills |
| packages/core/src/domain/skills/logic/parse-skill-front-matter.ts | packages/core/src/domain/component/skills/parse-skill-front-matter.ts | component/skills |
| packages/core/src/domain/skills/logic/preview-skill-zip.ts | packages/core/src/domain/component/skills/preview-skill-zip.ts | component/skills |
| packages/core/src/domain/skills/logic/skill-paths.ts | packages/core/src/domain/component/skills/skill-paths.ts | component/skills |
| packages/core/src/domain/skills/logic/with-skill-front-matter-values.ts | packages/core/src/domain/component/skills/with-skill-front-matter-values.ts | component/skills |
| packages/core/src/domain/skills/model/skill-name.ts | packages/core/src/domain/model/skills/skill-name.ts | model/skills |
| packages/core/src/domain/skills/model/skill.schema.ts | packages/core/src/domain/model/skills/skill.schema.ts | model/skills |
| packages/core/src/domain/skills/repositories/impl/sqlite-skill-disabled-rule.repository.ts | packages/core/src/domain/repo/skills/sqlite-skill-disabled-rule.repository.ts | repo/skills |
| packages/core/src/domain/skills/repositories/skill-disabled-rule.port.ts | packages/core/src/domain/repo/skills/skill-disabled-rule.port.ts | repo/skills |
| packages/core/src/domain/tool/builtin/builtin-tool-context.ts | packages/core/src/domain/manager/tool/builtin-tool-context.ts | manager/tool |
| packages/core/src/domain/tool/builtin/curl-tool.ts | packages/core/src/domain/component/tool/curl-tool.ts | component/tool（仅移主落点；HTTP 执行段拆 repo/tool 需改内容，留待内容步骤） |
| packages/core/src/domain/tool/builtin/overflow-sink.ts | packages/core/src/domain/repo/tool/overflow-sink.ts | repo/tool |
| packages/core/src/domain/tool/builtin/register-builtin-tools.ts | packages/core/src/domain/manager/tool/register-builtin-tools.ts | manager/tool |
| packages/core/src/domain/tool/builtin/skill-tool.ts | packages/core/src/domain/manager/tool/skill-tool.ts | manager/tool（仅移主落点；SKILL_TOOL_NAME 常量拆 model/tool 需改内容，留待内容步骤） |
| packages/core/src/domain/tool/builtin/subagent-tool.ts | packages/core/src/domain/manager/tool/subagent-tool.ts | manager/tool |
| packages/core/src/domain/tool/builtin/vfs-tools.ts | packages/core/src/domain/manager/tool/vfs-tools.ts | manager/tool（仅移主落点；工具名常量拆 model/tool 需改内容，留待内容步骤） |
| packages/core/src/domain/tool/builtin/search/curl-import.ts | packages/core/src/domain/component/tool/search/curl-import.ts | component/tool/search |
| packages/core/src/domain/tool/builtin/search/preset-templates.ts | packages/core/src/domain/component/tool/search/preset-templates.ts | component/tool/search |
| packages/core/src/domain/tool/builtin/search/search-config.ts | packages/core/src/domain/manager/tool/search/search-config.ts | manager/tool/search |
| packages/core/src/domain/tool/builtin/search/search-tool.ts | packages/core/src/domain/manager/tool/search/search-tool.ts | manager/tool/search |
| packages/core/src/domain/tool/builtin/search/types.ts | packages/core/src/domain/component/tool/search/types.ts | component/tool/search |
| packages/core/src/domain/tool/builtin/search/engines/dispatch.ts | packages/core/src/domain/repo/tool/search/engines/dispatch.ts | repo/tool/search/engines |
| packages/core/src/domain/tool/builtin/search/engines/duckduckgo.ts | packages/core/src/domain/repo/tool/search/engines/duckduckgo.ts | repo/tool/search/engines |
| packages/core/src/domain/tool/builtin/search/engines/template-engine.ts | packages/core/src/domain/repo/tool/search/engines/template-engine.ts | repo/tool/search/engines |
| packages/core/src/domain/tool/logic/build-tool-result-block.ts | packages/core/src/domain/manager/tool/build-tool-result-block.ts | manager/tool |
| packages/core/src/domain/tool/logic/format-tool-output.ts | packages/core/src/domain/manager/tool/format-tool-output.ts | manager/tool |
| packages/core/src/domain/tool/logic/fs-command.ts | packages/core/src/domain/component/command/fs-command.ts | component/command（仅移主落点；dispatch/execute 段拆 manager/tool 需改内容，留待内容步骤） |
| packages/core/src/domain/tool/logic/skill-read-truncation.ts | packages/core/src/domain/component/tool/skill-read-truncation.ts | component/tool |
| packages/core/src/domain/tool/logic/tool-output-limits.ts | packages/core/src/domain/component/tool/tool-output-limits.ts | component/tool |
| packages/core/src/domain/tool/logic/tool-path-policy.ts | packages/core/src/domain/component/tool/tool-path-policy.ts | component/tool |
| packages/core/src/domain/tool/logic/tool-registry.ts | packages/core/src/domain/component/tool/tool-registry.ts | component/tool |
| packages/core/src/domain/tool/logic/tool-runner.ts | packages/core/src/domain/manager/tool/tool-runner.ts | manager/tool |
| packages/core/src/domain/tool/logic/tool-use-mutates-workspace.ts | packages/core/src/domain/component/tool/tool-use-mutates-workspace.ts | component/tool |
| packages/core/src/domain/tool/logic/vfs-tool-file-path.ts | packages/core/src/domain/component/tool/vfs-tool-file-path.ts | component/tool |
| packages/core/src/domain/tool/model/tool.ts | packages/core/src/domain/model/tool/tool.ts | model/tool |

## 守卫与门禁准备节（Step 1 / Step 2，2026-12-06，方向守卫与导出快照）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| Step 1 · T-L3 / T-L4 / T-L5 | packages/core/test/architecture/domain-layer-direction.test.ts | R1–R5 方向守卫：读源码解析 import（`@/` 别名 + 相对路径），按层目录前缀判定；守卫范围 domain/infra/service 三棵子树；现状 37 处可解析违规全登记 MIGRATION_DEBT（36 键，skill-tool 两处并一键、每键带理由）；923 条悬空 import（git mv 已落、import 未修）不判层，Step 3 修完自动纳入；夹具证明守卫有牙（T-L4 夹具当场抓出 R3 登记表键格式 bug） |
| Step 2 · T-L7 | packages/core/test/infra/sql-template/no-dollar-in-repository-sql.test.ts | 收集面改为 domain/repo 下全部 .ts（契约与实现都查）+ 迁移过渡期保留旧 `/repositories/` 分支（smart-sort-rule 未迁仍靠它）；删 sqlite-* 文件名前缀分支（infra/db-backup/sqlite-backup-header.ts 由此移出扫描面，符合 spec「去掉文件名依赖」）；新增纳入面断言 + `${}` 夹具被报出的有牙用例 |
| Step 2 · T-L8 | packages/core/test/architecture/infra-entry-export-snapshot.test.ts | infra 7 个 exports 入口 + `./domain/chat/presentation/*` 通配（4 文件）的导出符号快照：`git show core-domain-pre:<文件>` 取重构前源码，TypeScript AST 解析导出面（`export *` 递归展开），逐符号精确相等；当前路径从 package.json exports 值反推（入口迁 public/ 后测试不用改）；负向验证过（pre 路径误指 nmtp 时全红并给出符号 diff） |
| 审查修复·第1轮 | 仓库根 `{for(const`（已删）；三份守卫/门禁测试复跑 | 删除上一轮残留的 0 字节垃圾文件 `{for(const`（git status 已无痕迹，根目录唯一空文件只剩既有跟踪文件 worktree）；定向复跑三份测试全绿：domain-layer-direction（5 pass）、no-dollar-in-repository-sql（3 pass）、infra-entry-export-snapshot（2 pass）；T-L8 空洞通过排查：log/tdbc/nmtp 三入口两侧符号数 10/16/2 非空且逐符号一致 |
| Step 3 · 引用修复 | packages/core/src + packages/core/test 全部 757 个文件（2 226 处）+ smart-sort-rule 9 文件补迁 | move-map 落地后修全部 import/require/动态 import/@module 头注释：src 435 文件 1 442 处、test 322 文件 841 处、bootstrap/i18n/index.ts 等非 domain 文件随之；smart-sort-rule 9 文件按表 a 用文件系统 mv 补迁（四层目录 / component+model+repo，message-body.ts 按 move-map 标注「删除不迁移」留待 Step 4）；public/*.ts 与 src/index.ts、infra 各入口只改内部指向，导出符号面零改动（diff 抽查确认）；验证：`tsc --noEmit -p packages/core/tsconfig.json` = 0 错误；全量重扫（跨行 import( 正则）映射表命中残留 = 0；tsconfig.test.json 的 TS2307 从 13 → 2，余 2 条为 HEAD 既存坏引用（`regex-table-drop.test.ts` 引 `@novel-master/tdbc`、`format-tool-output.test.ts` 引已于 be404b523 删除的 `vfs-path-mapper.js`），不属本次搬迁破坏 |
| Step 3 · 守卫联动 | no-dollar-in-repository-sql.test.ts 样例路径 + 三份守卫复跑 | T-L7 纳入面样例第 3 项随 smart-sort-rule 补迁同步改新路径（旧 `/repositories/` 分支从此无真实消费方，Step 4+ 删分支时一并清）；复跑：T-L7 no-dollar 3 pass 0 fail、T-L8 导出快照 2 pass 0 fail（AST 级证明 public 7 入口 + presentation 通配导出符号面与 `core-domain-pre` 逐符号一致）、方向守卫 4 pass 1 fail——失败项是悬空 import 清零后（923 → 0）浮出的落位固有方向违规（component 跨主题、component→repo/manager 等，与 move-map gaps G-3/G-4 预告一致），属 Step 4–6 内容改向范围，非路径修复错误 |
| 审查修复·第2轮·账本 | test/architecture/domain-layer-direction.test.ts | MIGRATION_DEBT 删失效 1 条（smart-sort -> smart-sort-rule 旧说明符，smart-sort-rule 补迁后目标归 model、R1 放行）+ 登记 94 键：变更点1 拆混写/工具名常量下沉 13 键标 Step 4、变更点2 model 向上 7 键标 Step 4、G-3/G-4 按拍板3 调整主题前暂记 3 键、component 其余 R2/向上暂记 5 键、repo 跨功能 + purge-deleted→vfs-tree-copy 2 键标变更点3（Step 5）、manager R3 候选 7 键留 Step 6 定登记或解依赖、infra 57 键标变更点5 留 Step 9–11——实测账外 95 行（94 唯一键，vfs-service.port 同键两处）超审查归纳的 35 条：infra 侧悬空 import 清零后同步浮出，属 spec Step 13「现约 60 处」既有债 |
| 审查修复·第2轮·裸console | test/infra/log/no-raw-console.test.ts | ALLOWLIST 条目与头注释 `domain/abort/logic/create-abort-scope.ts` → `domain/component/abort/create-abort-scope.ts`（spec §二 豁免成员随 Step 3 迁移） |
| 审查修复·第2轮·NULL目录 | test/vfs/vfs-null-directory.test.ts | 两处 readFileSync 路径 `domain/vfs/repositories/impl/` → `domain/repo/vfs/`（alias import 上一轮已修，字符串漏网；顺手收成单行） |
| 审查修复·第2轮·@module | src/domain 16 处文件头 | 审查清单 15 处按新路径同步（render-dir-attach-tree / resolve-chat-link-target 两个旧文件名 dir-attach-tree-renderer / chat-link-resolver 一并修正）+ 清单外 `prompt/logic/message-body.ts` 1 处（HEAD 原值即短路径 `domain/prompt/message-body`，历史既有非搬迁破坏；转发壳 Step 4 删，先行归位）；验证：三份定向测试 5+1+2 pass 全绿、`tsc --noEmit -p packages/core/tsconfig.json` exit=0、domain 291 处 @module 全量扫描与实际路径一致 |
| Step 4 · 混写拆分 | domain/component/command/fs-command.ts + domain/manager/tool/fs-command.ts（新） | fs-command 三段拆：parse/classify/isMutating/requireField 纯段留 component/command（ParsedFsCommand、FsCommandClassification 改导出）；classifyMutatingToolCall / classifySkillToolCall dispatch 与 execute 段收 manager/tool 新对象 FsCommandOps（引 model/tool 的 SKILL_TOOL_NAME、component/skills 的 skill-paths、component/vfs 的 VfsCopy/VfsMove——R1 全向下）；消费方 tool-runner / extract-mutating-paths / vfs-tools / 测试 ×2 改引 |
| Step 4 · 混写拆分 | domain/component/tool/curl-tool-schema.ts（新）+ domain/repo/tool/curl-tool.ts（新，旧 component/tool/curl-tool.ts 删） | curl-tool 拆分：入参校验（schema/常量/CurlToolInput/Output）留 component；HTTP 执行（curlTool 实例 + curlPhaseError）归 repo/tool；ctx 窄化为就地定义的 CurlToolContext（fetchFn/signal + sink 切片），repo 层不引 manager；消费方 register-builtin-tools / curl-tool.test 改引 |
| Step 4 · 混写拆分 | domain/model/tool/file-tool-names.ts（新）+ domain/model/tool/tool.ts（+SKILL_TOOL_NAME） | 工具名常量下沉 model/tool：FILE_TOOL_NAMES 族 + MUTATING/FILE_OPEN 集合 + isMutatingName / normalizeAgentToolPolicyName 纯谓词（FileToolNames namespace）；消费方 validate-agent-tool-policy / tool-use-mutates-workspace / vfs-tool-file-path（component→model R1）、resolve-agent-tools（manager→model R1）、src/index.ts 根 barrel（符号面不变）、测试 ×3 改引；不留兼容壳 |
| Step 4 · 混写拆分 | domain/component/provider/find-saved-model-references.ts（改）+ domain/manager/provider/find-saved-model-references.ts（新） | 拆纯解析段（SavedModelParse.safeParseRecord 留 component）与扫描段（SavedModelReferences.find 归 manager/provider）；workspace-state-keys 常量下沉 model/kkv/workspace-state-keys.ts（service 旧文件改 re-export 壳保路径）；service 两消费方改引 manager 版 |
| Step 4 · 混写拆分 | domain/component/vfs/version-retention.ts（新）+ domain/manager/maintenance/version-cleanup.ts（改） | version-cleanup 拆分：collectExcessVersions 挑选算法收 component/vfs（VersionRetention namespace），IO 编排留 manager/maintenance；任务改工厂 createVersionCleanupTask(readRetentionLimit)——保留上限经任务参数传入（变更点 3），测试 ×4（version-cleanup / maintenance-registry / checkpoint-record-gc / truncate-cleanup-wiring / vfs/file-history）按同款读取口构造 |
| Step 4 · 混写拆分 | domain/component/vfs/import-dir-rules.ts（新）+ domain/manager/vfs/ensure-import-dir-rules.ts（新，旧 service/vfs/logic/ensure-import-dir-rules.ts 删） | ensure-import-dir-rules 拆分：buildDefault/backfillMissing 纯内核（WriteDefaultDirRule 注入）→ component/vfs（repo/tool 引它 R1 合法）；ensure IO 编排（引 repo/vfs + repo/workplace）→ manager/vfs 新对象 ImportDirRuleEnsurer；消费方 character-card-import / vfs-zip-io（service→manager R5）与测试改引 |
| Step 4 · 转发桶删除 | src/domain/prompt/logic/message-body.ts（删，目录随之清空） | 7 行跨功能转发桶删除；消费方 heuristic-token-counter（infra，账键随目标改 message-body-text、理由改 Step 9）、public/prompt.ts（符号 MessageBodyText 不变）、normalize-for-llm-export.test 改引 component/chat/content/message-body-text |
| Step 4 · model 反向引用 | model/workplace/workplace-types.ts（+WorkplaceDisplayStatus / +CompiledSmartSortRule） | 变更点 2：两类型本体下沉 model/workplace；rule-snapshot-codec 改引 model 并 re-export（消费方路径不变）、session-kkv-domains 兼容转发行改指 model/workplace、smart-sort 删定义改引 model、workplace-rule-view 同文件引本地 |
| Step 4 · model 反向引用 | model/vfs/vfs-service.port.ts（+VfsGrepOptions）+ component/vfs/vfs-grep.ts（改引 model） | VfsGrepOptions 类型下沉 model/vfs（与 VfsGrepMatch 同居），vfs-grep 函数留 component 改引 model 并 re-export |
| Step 4 · model 反向引用 | model/message-checkpoint/message-checkpoint.ts（+CheckpointPayloadRecord/Entry）+ model/message-checkpoint/integrity-repair-operation.ts（新） | CheckpointPayload 两类型下沉 model（checkpoint-payload / message-checkpoint.port 改引）；IntegrityRepairOperation/Kind/Detection 下沉 model（service/integrity-repair 改引并 re-export；backfill-baseline-checkpoints / provider-identity-repair 改引 model） |
| Step 4 · model 反向引用 | model/provider/resolve-thinking-wire.ts（自 component/provider 迁入，旧文件删） | ThinkingWire 消费链含 model（thinking-level-presets）→ 纯函数一并下沉 model/provider；thinking-level-presets 改同目录引；public/provider.ts 改内部指向（符号 ThinkingWire 不变）；测试 ×2 改引 |
| Step 4 · 契约搬家 | model/message-checkpoint/checkpoint-repo-deps.ts → manager/message-checkpoint/checkpoint-repo-deps.ts | 仓储依赖聚合类型引 repo 向上（变更点 2 口径）——挪 manager/message-checkpoint（manager→repo R1 合法，消费方 3 处 manager + 2 处 service 全在 manager 之下） |
| Step 5 · 契约下沉 model | model/workplace/workplace.port.ts（新）、model/session-kkv/session-kkv.port.ts（新）、model/kkv/kkv.port.ts（新） | 变更点 3 type-only：WorkplaceService 族（含 SmartRulesProvider 等）/ SessionKkvService / KkvService 契约下沉 model（最低消费方在 model：prompt-render-context / compaction-condition-trigger.port）；service 三 port 文件改 re-export 壳保住 public barrel 与 core-shim 路径 |
| Step 5 · 契约上移 manager | manager/chat/chat.port.ts（新）、manager/skills/skills.port.ts（新）、manager/agent/agent-registry.port.ts（新） | MessageService/SessionService、SkillService 族、AgentRegistryService 契约搬 domain/manager/<功能>（最低消费方 manager/tool 的 builtin-tool-context；接口依赖的 component/repo 类型在 manager 层 R1 合法）；service 三 port 文件 re-export 壳 |
| Step 5 · 解反向依赖 | domain/manager/maintenance/purge-deleted.ts | 4 个 service 工厂改直引 repo（createRepoDeps→直接构造 4 repo、deleteData 内联 2 repo 调用、sessionKkv/runState 直造 Sqlite 仓储——工厂方法 bind 直通等价）；VfsTreeCopy.deletePrefix 无 excludes 快路径改直调 repo.deleteRecursiveIfAny（行为等价）；工厂本体留 service 供其余消费方 |
| Step 5 · 解反向依赖 | domain/repo/agent/file-based-agent-definition.repository.ts | 仓储内 new 两个 VFS 服务类改构造注入（spec 原话：接口类型取自 model/vfs 的 VfsService）；装配编排（RevisionAware 包装）上移 service 装配点——agent-service-factory 新增 createFileAgentDefinitionRepository（createRegistry 复用）；find-saved-model-references.find 签名加 agentRepo 注入参（provider.service / provider-model.service 装配传入）；stored-config-validity.test 补装配参 |
| Step 5 · 解反向依赖 | domain/manager/tool/overflow-sink.ts（扩容）+ domain/manager/tool/vfs-tools.ts（改） | sink 的 ctx 窄化为就地 OverflowSinkContext（repo 不引 manager）；write 工具的两件配套动作（upsertFileCacheAfterWrite / ensureDirRulesForNewPath）自 vfs-tools 移入 OverflowSink（manager→repo 方向合法，write/mkdir 工具与 sink 落盘共用单源） |
| Step 5 · 装配点 | service/maintenance/index.ts（新）+ manager/maintenance/index.ts（改）+ bootstrap / src/index.ts（改指） | 变更点 3「装配点在 service」：内置任务清单组装与 version-cleanup 读取口注入收 service/maintenance（import 即注册，语义与原 manager index 顶层注册一致）；manager/maintenance/index 只 re-export Maintenance；根 barrel 与 bootstrap 改指 service 装配（注册副作用时序不变） |
| Step 5d · 归位核对 | infra/config/user-vfs-unified-tool-turn.ts、infra/task-scheduler/maintenance-registry.ts | 前置节点已完成 git mv（feature-flags → infra/config、maintenance-registry 调度机制 → infra/task-scheduler）；本轮核对：旧路径零残留、public/feature-flags 指向 infra/config、任务实现对 registry 的引用全是 type-only（domain→infra R1 合法） |
| Step 6 · 守卫清账 | test/architecture/domain-layer-direction.test.ts | MIGRATION_DEBT 清 51 键（变更点3 运行时 10 + type-only 18 + 变更点1 13 + 变更点2 7 + repo 跨功能 2 + R3 候选 7 转 R3 登记）；heuristic-token-counter 键目标改 message-body-text（转发桶已删）；message-body-text→format-tool-output 键保留并写入复核结论（两向落位均造新 R2 跨主题，留拍板 3）；R3_CROSS_MANAGER_ALLOWED 由 3 条扩至 10 条（chat→workplace/skills/message-checkpoint/vfs/prompt、tool→agent/chat/skills、maintenance→message-checkpoint、mcp→tool） |
| Step 6 · 功能环核对 | 守卫 + grep 验证 | tool↔vfs：manager/tool 引 component/vfs（R1）、user-vfs-turn（service）引 manager/tool（R5）环消失；maintenance↔vfs：manager/maintenance 引 repo/vfs（R1）、manager/vfs 对 maintenance 零引用（单向）；tool↔mcp：register-builtin-tools 引 to-nm-tool（R3 登记）、工具注册表类型在 model/tool；chat↔prompt：版式件在 model/prompt、组装依赖指向 model/chat（R6）——4 环全部单向落位 |
| 测试 T-L1 / T-L6 | test/architecture/domain-layer-direction.test.ts | 新增 T-L1（domain 顶层仅四层目录 + 全树禁 logic/repositories/impl/ports/builtin 旧层目录名，content 仅 component 主题子分组合法；真实树断言 + 夹具有牙）与 T-L6（component/** 禁 TdbcConnection/TdbcTemplate/*.mapper.generated/node: 内置 import/fetch( 调用，doFetch 等命名变体不误报；真实树断言 + 夹具有牙）；T-L4 夹具沿用，R3 登记表加键后实测放行 |
| 定向验证 | 全批次 | 守卫 9 pass（含 T-L1/L3/L4/L5/L6 夹具 + 真实树账目）、no-dollar 3 pass、infra-entry-export-snapshot 2 pass（public 符号面不变）、dist-artifacts 2 pass；定向批次全绿：test/tool 374、test/maintenance 31、test/provider 157、test/agent 201、test/message-checkpoint 168、test/chat 464、test/workplace 134、test/vfs 452、test/bootstrap 89、test/infra 565、test/prompt+session-kkv+skills+…+mcp+abort 707+407、test/service+persistent+…+package-exports 504；tsc core=0 错误、apps/desktop tsc=0、apps/mobile tsconfig.build=0。存量红 1 处非本次引入：test/provider/resolve-thinking-wire.test.ts 断言 16000，HEAD 的 protocol-sampling-defaults 早已改 64_000（测试注释自证「2026-12 默认提到 64000」），按 spec 测试策略单列不修 |

## Step 7 节·变更点 4 的 chat 与 message-checkpoint 两组（2026-12-06，service 单功能业务进 manager）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| Step 7 · chat 组 | domain/manager/chat/project-lifecycle.ts（新） | 项目事务与复制链收口 ProjectLifecycle：createInTransaction（项目行 + 三级同构目录同事务）、deleteInTransaction（存活守卫 + run_state 忙碌判定 + 软删 + run_state 清理）、copyInTransaction（副本名去重 + config 克隆 + 目录行 + workplace/meta 整树拷贝 + scope 规则复制 + live-head 播种）；ensureProjectDirs 随行；事务回调内 tx 现造仓储（createRepoDeps 的等价直造） |
| Step 7 · chat 组 | domain/manager/chat/session-tree-deletion.ts（新） | 会话整树软删收口 SessionTreeDeletion.deleteTrees：countAlive 守卫 + collectSubtreeIds 整树展开 + 忙碌判定（countActiveBySessionIds>0 逐树定位）+ markDeleted + run_state 清理；createSessionRunStateService(tx) 改 SqliteSessionRunStateRepository(tx) 直造（工厂 bind 直通等价，Step 5 purge-deleted 同款先例） |
| Step 7 · chat 组 | domain/manager/chat/session-copy-machine.ts（新） | 会话异步复制状态机收口 SessionCopyMachine：createPlaceholderInTransaction（copying 占位 + agent_config 继承）、resume（单飞 resumeSlot 模块态随迁 + 逐占位 runCopyTask + failed 标记 + Maintenance.schedule）、runCopyTask 六步流程（复查谓词参数化、COPY_BATCH_SIZE、CopyCancelledError、purgeSessionData→SessionDataPurge + run_state 清理）；log 名保持 "session.service" |
| Step 7 · chat 组 | domain/manager/chat/message-ledger.ts（新） | 消息与账本同事务收口 MessageLedger.appendInTransaction：message insert + usage_record insert（有账本分支）+ touchUpdatedAt，两分支同事务（「记账点唯一」注释随行） |
| Step 7 · chat 组 | domain/manager/chat/message-deletion-chain.ts（新） | 消息删除链收口 MessageDeletionChain：deleteInTransaction（删行 + 清 backfill 游标 + 删锚点，变更点 24 注释随行）、clearSessionInTransaction（truncateAfter 清空分支：listIdsBySession 产出写集合的读留在事务内 + 清游标 + 删锚点 + deleteBySession） |
| Step 7 · chat 组 | domain/manager/chat/message-fork.ts（新） | fork 状态机收口 MessageFork.fork：来源/锚点校验 + 上界收窄读 + ckpt 标题编号 + 事务体（insert forked + config 继承 + VfsTreeCopy + ForkCopySeeder.prepareTarget/seedMessages，顺序钉死注释随行）；deps 注入根连接三仓储（TruncateTail deps 范式） |
| Step 7 · chat 组 | domain/manager/chat/message-floor-compensation.ts（新） | hide/show 补偿编排收口 MessageFloorCompensation.apply：锚点/角色校验 + 尾条 MAX(seq) + hidePrefix/showSuffix 计算 + CoordinatedWrite 四步（hide-prefix / show-suffix / clear-rule-snapshot / clear-file-cache，补偿语义注释随行）+ 提交后 API 占用双删；SetMessageFloorResult 类型迁入并导出 |
| Step 7 · checkpoint 组 | domain/manager/message-checkpoint/checkpoint-capture.ts（新） | capture 事务收口 CheckpointCapture.captureInTransaction：事务内持锁扫描（SessionFiles.encodeRecord）+ 空树不建点 + insertCheckpoint；「事务内扫描避免并发 capture 读陈旧 head」注释随行 |
| Step 7 · checkpoint 组 | domain/manager/message-checkpoint/backfill-runner.ts（新） | backfill 三段式收口 BackfillRunner.run：段 0 短路判定（弃权点在游标写之前）+ 段 1 定位空窗/指针快照 + 段 2 短事务补写（writeGap + confirmedNoGap 才写游标）；段 0/1 用根 conn 直造四仓储、段 2 回调内 tx 现造（纪律注释随行）；「⚠️ 仅本仓单连接形态成立」长注释随行 |
| Step 7 · checkpoint 组 | domain/manager/message-checkpoint/rollback-flow.ts（新） | 回滚状态机收口 RollbackFlow.toMessage：RollbackOptions/RollbackProbe 类型迁入（service port 改 re-export 壳）+ RollbackPlan/VfsReconcileStats/ROLLBACK_OPTIMISTIC_RETRY_LIMIT + resolveRollbackPlan（undo_send/rewind 模式、prior 回退 anchor、tail 反解删候选、MAX(version) 快照）+ 重试循环（S-13 空树护栏、缺失 revision 检测、事务内乐观锁重读比对、tailIds 逐 id 断言、TruncateTail 截断）+ reconcileVfsPaths（单次 live 扫描、先删后恢复顺序不变量、S-4 墓碑、prefetch 分叉）；事务内 VFS 装配改 createVfs 工厂注入（deps 参数，manager 不引 service/vfs 实现，类型取 model/vfs 的 VfsService）；提交后失效挂点与 Maintenance.schedule 留 service |
| Step 7 · 通用件 | domain/component/common/coordinated-write.ts（新，旧 service/coordinated-write.ts 删） | CoordinatedWrite 补偿协调器进 component/common（零业务、chat/provider/agent 三处消费——按共用纯件独立成主题的精神）；消费方 run-agent-turn / provider.service / message-transcript-effects.service / coordinated-write.test 改 import，内容零改动 |
| Step 7 · service 薄门面 | service/chat/impl/project.service.ts（改） | create/delete/copy 事务体改调 ProjectLifecycle；事务边界 + try/catch 错误收口（unwrapTxDomainError）留 service；list/get/rename/agentConfig 等 D5 简单直用 repo 的 CRUD 保留 |
| Step 7 · service 薄门面 | service/chat/impl/session.service.ts（改） | delete→SessionTreeDeletion、copy→SessionCopyMachine.createPlaceholderInTransaction、resumeCopies→SessionCopyMachine.resume（keep-public 端口注释）；create 事务体留 service（依赖 template 的 SessionWorkspaceInit 仍在 service，manager 引它会违规，等 template 组落位后可再收）；collectSubtreeIds/purgeSessionData/runCopyTask/resumeSlot/CopyCancelledError/COPY_BATCH_SIZE 随状态机迁出；失效挂点（updateSessionAgentConfig 的 API 占用双删）保留 |
| Step 7 · service 薄门面 | service/chat/impl/message.service.ts（改） | append→MessageLedger.appendInTransaction、delete→MessageDeletionChain.deleteInTransaction、truncateAfter 清空分支→clearSessionInTransaction（锚点分支保持 TruncateTail + createTruncateTailDeps）、fork→MessageFork.fork；hide/show/hideRange/showRange/updateContent（两行简单事务体，D5 保留）不动；invalidatePromptTokens/invalidateToolUseCount/Maintenance.schedule 挂点保留 |
| Step 7 · service 薄门面 | service/chat/impl/message-transcript-effects.service.ts（改） | setMessageFloorAtMessage→MessageFloorCompensation.apply；truncateMessagesAfter 保持薄编排（事务体已是 TruncateTail） |
| Step 7 · service 薄门面 | service/chat/message-transcript-effects.port.ts（改） | SetMessageFloorResult 类型改 re-export 壳（本体 manager/chat/message-floor-compensation），接口与既有导入路径不变 |
| Step 7 · service 薄门面 | service/message-checkpoint/impl/message-checkpoint.service.ts（改） | capture→CheckpointCapture.captureInTransaction、backfillMissingBaselines→BackfillRunner.run；release 保持单 repo 调用（D5 简单保留） |
| Step 7 · service 薄门面 | service/message-checkpoint/impl/message-rollback.service.ts（改） | rollbackToMessage→互斥校验 + RollbackFlow.toMessage（就地注入 createVfs=(tx)=>new RevisionAwareVfsService(tx, new DefaultVfsService(new SqliteVfsEntryRepository(tx)), {source:"rollback"})）+ 提交后失效挂点（API 占用双删 + 工具调用数哨兵）+ Maintenance.schedule + probe("rollback.done")；plan/reconcile/重试循环全部迁出 |
| Step 7 · service 薄门面 | service/message-checkpoint/message-rollback.port.ts（改） | RollbackOptions/RollbackProbe 改 re-export 壳（本体 manager/message-checkpoint/rollback-flow），public/message-checkpoint 与 session-fs 链路零改动 |
| Step 7 · 守卫登记 | test/architecture/domain-layer-direction.test.ts | R3_CROSS_MANAGER_ALLOWED 增登记 manager:chat -> manager:maintenance（session-copy-machine 占位清理链复用 maintenance 的 SessionDataPurge；未登记时守卫实测红：账外违规 1 条） |
| Step 7 · 定向验证 | 全批次 | tsc core=0、apps/mobile tsconfig.build=0、apps/desktop=0；守卫 14 pass（domain-layer-direction 9 + infra-entry-export-snapshot 2 + no-dollar 3）、package-exports 27 pass（public 符号面不变）；定向测试全绿：test/chat 464、test/message-checkpoint 168、test/service/chat+coordinated-write 37、test/bootstrap+maintenance 120、test/vfs 452、test/session-fs+integrity-repair+template 28、test/chat+test/service/chat 复跑 492 |
| Step 7 · chat/checkpoint 两组复核（重跑节点） | （零改动复核本节六文件 + 两组 manager + 垃圾文件清理） | 重跑节点逐项复核：① 六个 service 文件逐一通读——project（create/delete/copy→ProjectLifecycle，list/get/rename/agentConfig D5 简单 CRUD 保留）、session（delete→SessionTreeDeletion、copy→SessionCopyMachine.createPlaceholder、resumeCopies→SessionCopyMachine.resume；create 事务体按拍板留 service）、message（append→MessageLedger、delete→MessageDeletionChain、truncateAfter 清空分支→clearSessionInTransaction、锚点分支 TruncateTail、fork→MessageFork；hide/show/hideRange/showRange/updateContent D5 保留）、message-transcript-effects（floor→MessageFloorCompensation.apply、truncateMessagesAfter 薄编排 TruncateTail）、message-checkpoint（capture→CheckpointCapture、backfill→BackfillRunner、release 单 repo D5 保留）、message-rollback（互斥校验 + RollbackFlow.toMessage + createVfs 就地注入 + 提交后失效挂点/Maintenance.schedule/probe）——薄门面口径全部在位；② 事务纪律注释 7 处随代码走（project-lifecycle :6、session-tree-deletion :6、message-deletion-chain :7、message-ledger :26、checkpoint-capture :21、rollback-flow :267/:437/:494、backfill-runner :78-80）；manager 侧 tx 现造仓储与 Deps 注入两种范式核对在位；③ SetMessageFloorResult / RollbackOptions+RollbackProbe re-export 壳核对（本体在 manager，port 壳保路径）；④ 状态机旧符号（collectSubtreeIds/purgeSessionData/runCopyTask/resumeSlot/CopyCancelledError）在 src/service/ 零残留；⑤ 本机复跑：tsc core/mobile/desktop 三处 exit=0、守卫三文件 15 pass、package-exports 27 pass（T-L8/T-L9）、定向批次 0 fail——test/chat 464、test/message-checkpoint 168、test/service/chat 28、coordinated-write 9、test/bootstrap 89、test/vfs 452（T-L11 四目录全绿），用例数与台账基线持平；⑥ 顺手清理仓库根 `nul` 垃圾文件（164 字节 stderr 重定向误落盘，bash 环境把 Windows NUL 设备名当真实文件创建，与上轮 `{for(const` 同类，内容核验后 rm） |

## Step 7 节·变更点 4 的 vfs / workplace / template 三组（2026-12-06，service 单功能业务进 manager）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| Step 7 · vfs 组·树服务 | domain/manager/vfs/vfs.service.ts + domain/component/vfs/glob-match.ts（新，旧 service/vfs/impl/vfs.service.ts 与 service/vfs/glob-match.ts 删） | 单树服务收口：DefaultVfsService 整类搬 manager/vfs（list 存在性口径、mkdir 父链校验、write 新建/更新分支、replace、glob/grep、delete Result 透传）；glob 内核 GlobMatch 随行进 component/vfs（零依赖纯匹配，判据归 component）；方法体零改动 |
| Step 7 · vfs 组·版本行契约 | domain/manager/vfs/revision-aware-vfs.service.ts（新，旧 service/vfs/impl/revision-aware-vfs.service.ts 删） | 版本行契约收口：RevisionAwareVfsService 整类搬 manager/vfs——write/replace 走 WriteWithRevision 共享写路径、delete 墓碑 + cleanupRules 前缀清理（testHook.createWorkplaceRepo 注入不变）、resetHeadToVersion 指回所选版本行、hardDelete 减存活锚点引用差集清版本行、renamePath/renamePrefix 同内容 active 版本行契约；事务形态（runInTransactionOrConn + 事务内 unwrapOrRollback + 边界 unwrapTxDomainError 收进 Result）随类整体迁移、方法体零改动；头注释「反向 import」的说法随同层落位改写为同层引用 |
| Step 7 · vfs 组·事务化导入导出 | domain/manager/vfs/vfs-zip-io.service.ts、vfs-batch-io.service.ts、character-card-import.service.ts（新，旧 service/vfs/impl/ 三个同名文件删） | 事务化导入导出收口：zip 的 export/exportZipOfPaths 扫描与五段导入链（段 B0 删旧子树 + 目录行 → 分片 B1..Bk 快/慢路径 + 片失败补偿 → 段 R 规则补行 → 段 C baseline 补点 → 提交后缓存对齐）、批量 plan/apply/applyWithWriter/planExport 四协议、角色卡 Phase A 路径校验 + 体积闸门 + 同构导入链；三个 Default* 协作类整体搬 manager/vfs，方法体（含测试钩子直抛分支、nm-throw: keep 注记、分片自适应）零改动 |
| Step 7 · vfs 组·配套件 | domain/component/vfs/import-target-context.ts、domain/manager/vfs/{import-failure,vfs-import-metrics,clear-session-prompt-caches,vfs-io-test-hook}.ts（新，旧 service/vfs/logic、service/vfs/impl、service/session-kkv/logic 旧位置删） | 导入链私有件随链归位：六根白名单 + 会话反推纯判定 ImportTargetContext 进 component/vfs（零 import 纯计算）；ImportFailure 错误包装、VfsImportMetrics 打点件随 zip/卡两链进 manager/vfs；SessionPromptCaches 提交后对齐挂点进 manager/vfs（四个生产消费方全部在 manager/vfs 内，log 名 vfs.* 不变；SessionKkvService 契约改引 model/session-kkv 本体）；VfsIoTestHook 测试钩子类型合集从 vfs-io.service 迁 manager/vfs/vfs-io-test-hook.ts（test/apps 零类型消费，实测无需 re-export 壳） |
| Step 7 · workplace 组 | domain/manager/workplace/{workplace.service,workplace-view-cache}.ts（新，旧 service/workplace/impl/ 两文件删） | 规则 upsert 与视图评估收口：DefaultWorkplaceService 整类搬 manager/workplace——setDirRule（存量字段兜底 + 根规则禁关）、setFileRule/deleteRules/renameRules、materialize 三入口、listDir 边界口径、evaluateCachedView 读时校验缓存（签名三元组采样 + inFlight 并发去重）与幽灵规则过滤的 loadContextMetadata（keep-local 注记随行）；conn 级 WeakMap 缓存 WorkplaceViewCache 随行；WorkplaceService 契约 import 改指 model/workplace 本体（Step 5 下沉落点） |
| Step 7 · workplace 组 | domain/manager/workplace/{assemble-workplace-display,refresh-rule-snapshot}.ts（新，旧 service/workplace/ 两文件删） | 前缀拼装与快照刷新收口：WorkplaceDisplayAssembler.assemble（快照读 → 空则规则引擎回写 → file_cache 批量预取 → 逐文件 checkpoint + 块拼装 + 指纹 → `<workplace>` 唯一包裹出口）与 RuleSnapshot.refresh（evaluate → 写 canon → 清 file_cache）搬 manager/workplace；SessionKkvService / WorkplaceService 契约类型改引 model 本体；public/workplace.ts 门面符号（WorkplaceDisplayAssembler、RuleSnapshot、Assemble* 类型、RefreshRuleSnapshotDeps）名零变动 |
| Step 7 · template 组 | domain/manager/template/{initialize-session-workspace,push-session-workspace}.ts（新，旧 service/template/logic/ 两文件删，目录清空） | 事务内 VFS 替换 + 规则复制收口：SessionWorkspaceInit.initialize / SessionWorkspacePush.push 整集合搬新目录 manager/template——tx 形态不变（SessionWorkspaceInit.initialize(tx,…) 范式本源），失败抛错回滚契约不变；clearCheckpoints 分支的 SessionFsServiceFactory.deleteData 内联等价直造（SqliteMessageCheckpointRepository.deleteCheckpointsForSession + SqliteVfsRevisionRepository.deleteUnderPrefix，Step 5 purge-deleted「工厂 bind 直通等价」同款先例，注释随行） |
| Step 7 · service 薄门面 | service/vfs/impl/vfs-io.service.ts（改） | spec「vfs-io 门面留 service」：分支路由 / confirmed 协议 / 角色卡 48MB 原始输入闸先于 needs-confirm 的口径留本类；三个 Default* 协作类与 VfsIoTestHook 类型改引 manager/vfs；既有构造签名与端口实现零改动 |
| Step 7 · service 薄门面 | service/workplace/create-workplace-service.ts、service/template/impl/template-pull.service.ts（改） | 工厂留 service（create-workplace-service 改引 manager 实现，smart 规则装配不动）；template-pull.service 留跨功能编排——会话存在性校验 + 事务边界 + Maintenance.schedule + SessionPromptCaches.clear 提交后挂点（SessionWorkspaceInit/Push 改引 manager/template、SessionPromptCaches 改引 manager/vfs）；create-template-pull-service / 两个 port 文件不动 |
| Step 7 · 消费方 import | bootstrap/agent/seed-general-agent.ts、service/{chat/chat-service-factory,agent/agent-service-factory,skills/create-skills-service,skills/impl/skills.service,message-checkpoint/impl/message-rollback.service,chat/impl/session.service,agent/impl/agent-runner}.ts、public/{vfs,workplace}.ts（改） | DefaultVfsService / RevisionAwareVfsService / WorkplaceDisplayAssembler / RuleSnapshot / SessionWorkspaceInit / SessionWorkspacePush / SessionPromptCaches 共 12 处生产 import 改指新落点；public 两个 barrel 只改 from 路径、导出符号面零变动（infra-entry-export-snapshot 测试实测逐符号一致）；session.service 的 create 事务体按 Step 7 chat 组拍板留 service（manager 引 manager/template 需 R3 登记，本节点不扩 chat 组范围） |
| Step 7 · 守卫登记 | test/architecture/domain-layer-direction.test.ts | R3_CROSS_MANAGER_ALLOWED 增两条：manager:vfs -> manager:message-checkpoint（zip/角色卡导入链段 C 复用 BackfillBaselineCheckpoints）、manager:template -> manager:vfs（replaceSubtree / ParentDirs.ensureDir 复用），各带登记理由注释 |
| Step 7 · 测试同步 | packages/core/test 38 文件改 import 路径（断言零改动） | test/vfs 21、test/workplace 10、test/service/template 2、test/chat 2、test/message-checkpoint 4、test/maintenance/blob-gc 1、test/infra/tokenizer/prompt-token-invalidation 1、test/helpers/checkpoint-db 1、test/architecture/domain-layer-direction 1；「测试只改 import 路径」口径，含 assemble-backfill-no-recompress 的两处动态 import |
| Step 7 · 三组定向验证 | 全批次 | `node node_modules/typescript/bin/tsc --noEmit -p packages/core/tsconfig.json` = 0 错误、apps/mobile tsconfig.build.json = 0、apps/desktop tsconfig.json = 0；守卫 24 pass（domain-layer-direction 9·R3 两条登记后放行、infra-entry-export-snapshot 2、no-dollar 3、public-subpath-allowlist 10）；定向批次全绿 2 319 用例 0 fail：守卫+点名 4 文件 55、test/vfs 452、test/workplace+test/service/template+test/character-card 167、test/message-checkpoint+test/maintenance 199、test/chat+test/tool 838、test/service+prompt+session-fs+skills+bootstrap 584——用例数与迁移前基线持平（vfs 452 / chat+tool 838 / message-checkpoint+maintenance 199） |
| Step 7 · 三组复核（重跑节点） | （零改动复核 + 空目录清理） | 重跑节点逐项复核本节落位：旧路径残留引用全仓 grep（src/test/apps）= 0；service/vfs/logic、service/workplace/impl、service/template/logic 三个清空后的空目录壳 rmdir 删除；本机复跑：tsc core/mobile/desktop = 0 错误、守卫三文件 15 pass（domain-layer-direction 10 + no-dollar 3 + infra-entry-export-snapshot 2）、package-exports 27 pass（T-L8/T-L9）、test/vfs 452、test/workplace+test/service/template+test/character-card 167、test/chat+test/message-checkpoint+test/bootstrap 721（T-L11）、test/service+test/maintenance+test/session-fs 235——全部 0 fail；R3 两条登记（vfs→message-checkpoint、template→vfs）实测在守卫测试 :58-:59 |

## Step 8 节·usage-stats 统计仓储（2026-12-06，变更点 4 chat 行 + Step 8）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| Step 8 · 统计仓储 | domain/repo/chat/usage-stats/usage-stats.port.ts（新）+ domain/repo/chat/usage-stats/sqlite-usage-stats.repository.ts（新） | 变更点 4「全 core 唯一绕过仓储直连 SQL 的服务」收进仓储：usage_stats.mapper 的全部 9 条语句（aggregate / dailyBuckets / modelBreakdown / countRequestUsage / listRequestUsage / listModels / lastRequest / visibleMessageCount / listAssistantMessageContents）一语句一方法封进 SqliteUsageStatsRepository，SQL 仍走 mapper xml 与生成物（生成物路径保持 infra 现状，Step 12 随 namespace 映射搬迁）、零裸 SQL；ZERO_AGG_ROW 空桶零值行随仓储；no-dollar 扫描面断言实测覆盖新目录 |
| Step 8 · 聚合管理器 | domain/manager/chat/usage-stats.ts（新，UsageStatsAggregator）+ domain/manager/chat/usage-stats.port.ts（新，契约本体） | 聚合规则进 manager：8 类统计读口（getSummary / getDailyBuckets / getHourlyBuckets / getModelBreakdown / listRequestUsage / listModels / getSessionUsageDetail）的日期校验、区间换算、日桶稠密化、24 时桶、provider×model 归并、分页校验、会话工具调用缓存读/现算/回填复核全部随方法体原样搬入；SessionKkvServiceFactory.create(conn) 改直造 SqliteSessionKkvRepository(conn)（Step 5 purge-deleted「工厂 bind 直通等价」同款先例，get 处 `?.value ?? null` 解包、set 直通），三路并行读形态保持；log 名 chat.usage-stats 不变；契约（UsageStatsService + 11 个类型）本体自 service/chat/usage-stats.port 下沉 manager/chat，service 侧改 re-export 壳保 public/chat.ts 路径 |
| Step 8 · service 编排 | service/chat/impl/usage-stats.service.ts（改写） | usage-stats.service 改为编排：DefaultUsageStatsService 保留类名、构造签名 `new DefaultUsageStatsService(conn)` 与 UsageStatsService 端口实现（chat-service-factory 零改动），方法面薄转发 UsageStatsAggregator（编排层是 spec Step 8 明文要求，非单行转手删除对象） |

## Step 7 节·变更点 4 其余七组（provider / skills / smart-sort-rule / agent / compaction-conditions-store / clear-session-prompt-caches / persistent-state，2026-12-06）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| Step 7 · provider 组 | domain/manager/provider/{provider.service,provider-model.service,model-request.service,model-retry-policy.service}.ts（新，旧 service/provider/impl/ 四文件删） | CRUD + 密钥补偿写、请求执行与重试矩阵收口：DefaultProviderService（list/get/create/edit/delete，S-1 三条 CoordinatedWrite 跨资源补偿链、S-D 前置拒绝与软指针契约长注释）、DefaultProviderModelService（suggest/fetch/save/editSaved/deleteSaved/updateSettings）、DefaultModelRequestService（重试矩阵 isRetryableError 四段判定 + attemptEmitted 闩锁 + delayWithSignal 生命周期注释）、DefaultModelRetryPolicyService（KKV nm-model-retry/policy 存取 + validatePolicy）四类整搬，方法体零改动；retry-policy 的 KkvService 契约改引 model/kkv 本体 |
| Step 7 · provider 组·契约 | domain/manager/provider/{provider.port,provider-model.port,model-request.port,model-retry-policy.port}.ts（新） | 四份契约本体自 service/provider 下沉（manager 类 implements 的接口必须在 manager 之下）；service 四个 port 文件改 re-export 壳，public/provider.ts 与 TokenCounterMode、agent-service-factory 等消费方路径零改动 |
| Step 7 · provider 组·注入 | provider.service / provider-model.service 的 deps 增 createAgentRepo | service 内 `AgentServiceFactory.createFileAgentDefinitionRepository(conn)`（manager→service 违规）改构造注入 `createAgentRepo: (conn) => Pick<AgentDefinitionRepository,"listEntries">`（变更点 3.4「自建依赖改注入」唯一例外口径）：调用点仍每次现取，原「调用点现造」时序零变化；装配留在 service 工厂（provider-service-factory 传 `(c) => AgentServiceFactory.createFileAgentDefinitionRepository(c)`），SavedModelReferences.find 签名不动 |
| Step 7 · skills 组 | domain/manager/skills/skills.service.ts（新，旧 service/skills/impl/skills.service.ts 删） | 两域技能 CRUD 收口：SkillsService 整类搬 manager/skills（listSkills 清单拼装、effectiveSkills 合并、readSkillFile/writeSkillFile 域回退与三态探测、setDisabled、deleteSkill 事务链 + blob-gc/version-cleanup 安排点、updateSkillInfo 七校验链单事务、assertSkillNameNotReservedForCreate）；事务纪律注释（tx 现造 scoped vfs、unwrapOrRollback）随类保留；SkillService 契约引 manager/skills/skills.port.ts 本体（Step 5 已搬）；工厂 create-skills-service 改指 manager |
| Step 7 · smart-sort-rule 组 | domain/manager/smart-sort-rule/{smart-sort-rule.service,smart-sort-rule.port}.ts（新，旧 service/smart-sort-rule/impl/ 删、service port 改壳） | CRUD / 排序 / 预览 / 重置收口：DefaultSmartSortRuleService 整类搬 manager/smart-sort-rule（rootRules 记忆化 + tx 现造的事务纪律注释、deleteBatch/setEnabledBatch/moveRule/reorderRules/importRules/resetDefaults 五条事务体、previewSort 预览、renumber 整表重编号）；契约本体下沉 manager，service port 改 re-export 壳；create-smart-sort-rule.service 工厂改指 manager（builtinSeed 仍由工厂从 bootstrap 传入） |
| Step 7 · agent 组 | domain/manager/agent/agent-registry.service.ts（新，旧 service/agent/impl/agent-registry.service.ts 删） | 两层合并、general 规则收口：DefaultAgentRegistryService 整类搬 manager/agent（listAgentIds general 首位、list 项目层按展示名覆盖全局层、upsert 撞名门、delete valid-general 拒删门 + 指针清空）；withDefaultPromptLayouts 与 keep-local 注记随搬 |
| Step 7 · agent 组·常量下沉 | domain/model/agent/general-agent.ts（新，旧 service/agent/default-subagent-definition.ts 删） | GENERAL_AGENT_ID + DEFAULT_SUBAGENT_DEFINITION 常量按变更点 1「常量 → model」下沉 model/agent，不留壳：public/agent.ts（只改内部指向，符号面零变动，package-exports 实测 27 pass）、bootstrap 的 seed-general-agent 与 agent-materializer、manager/agent/agent-registry.service、测试 5 文件（agent-registry-delete-invalid / agent-registry-list-seed / seed-general-agent.test / vfs-unified-path-migration.test / vfs-migration-verify.perf）全部改指 |
| Step 7 · compaction-conditions 组 | domain/manager/compaction-conditions/{compaction-conditions-store.service,compaction-conditions-store.port}.ts（新，旧 service impl/ 删、service port 改壳） | 存取与副作用挂点收口：DefaultCompactionConditionsStore 整类搬 manager/compaction-conditions（v2/v3→v4 迁移链、set/clear 的 nm-throw: keep 注记随行）；KkvService 改引 model/kkv 本体；compaction-factory 改指 manager |
| Step 7 · persistent-state 组 | domain/manager/persistent-state/{persistent-state.service,persistent-state.port}.ts（新，旧 service/persistent-state/impl/ 整目录删、service port 改壳） | 工作区指针存取与失效挂点收口：DefaultPersistentState 整类搬 manager/persistent-state（STATE_KEYS invalidatesPromptTokens 表、双删注释、nm-throw: keep 注记随行）；KkvService / SessionKkvService 改引 model 本体（Step 5 下沉落点）、workspace-state-keys 改引 model/kkv/workspace-state-keys 本体（src/index.ts 根 barrel 同步改指、壳删除）；SavedModelUuid 复用 manager/provider（R3 登记）；SessionApiPromptTokenEntry 保持 infra 现状路径（Step 9 随 tokenizer 迁移）；create-persistent-state 工厂改指 manager |
| Step 7 · clear-session-prompt-caches 核对 | domain/manager/vfs/clear-session-prompt-caches.ts | 本组无新改动：SessionPromptCaches 已在 Step 7 vfs 节落位 manager/vfs（四个生产消费方全在 manager/vfs 内），本轮仅核对落位与消费面，零行为差异 |
| Step 7 · 守卫登记 | test/architecture/domain-layer-direction.test.ts | R3_CROSS_MANAGER_ALLOWED 增三条（未登记时守卫实测红：账外违规 5 行——manager:skills -> manager:vfs（整目录删除与事务内目录迁移复用 VfsTreeCopy / 单树服务，3 行 import）、manager:agent -> manager:persistent-state（registry 消费指针契约类型）、manager:persistent-state -> manager:provider（复用 SavedModelUuid.isFormat 指针格式校验）），登记后守卫 9 pass |
| Step 7/8 · 测试同步 | packages/core/test 9 文件改 import 路径（断言零改动） | test/provider 3（model-request-retry / model-request-thinking / provider-service 直引 impl 改引 manager）、test/smart-sort-rule 1、test/agent 2（GENERAL_AGENT_ID 改 model 路径）、test/bootstrap 2（seed-general-agent.test / vfs-unified-path-migration.test 的 DEFAULT_SUBAGENT_DEFINITION）、test/vfs-migration-verify.perf 1；usage-stats.service.test 走 service 编排层路径零改动 |
| Step 7/8 · 定向验证 | 全批次 | `tsc --noEmit -p packages/core/tsconfig.json` = 0 错误、apps/mobile tsconfig.build.json = 0、apps/desktop tsconfig.json = 0；守卫与门禁：domain-layer-direction 9 pass（R3 三条登记后放行）、no-dollar-in-repository-sql 3 pass（新 repo/chat/usage-stats 纳入扫描面）、infra-entry-export-snapshot 2 pass（public 符号面逐符号一致）、package-exports 27 pass；定向测试全绿：test/provider 156/157（唯一红 resolve-thinking-wire 断言 16000 vs 64000 = 台账 Step 7 节已单列的 HEAD 存量红，非本次引入）、test/skills+test/smart-sort-rule+test/compaction-conditions+test/persistent-state+test/persistent-preferences 203、test/agent 201、test/chat 464（含 usage-stats.service.test 走新编排层）——T-L11：test/vfs 452 + test/message-checkpoint 168 + test/bootstrap 89 + test/chat 464 全绿；T-L12：vfs-unified-path-migration.test 单跑 10 用例全绿（onStep 步骤通知 + injected-step9-failure 失败注入断言原样通过，bootstrap(conn, hooks?) 契约未动）、vfs-migration-verify.perf.ts 用 tsx 直跑加载成功（该文件是 `verify|crash` CLI 工具非 node:test 用例，进到模式分派报「未知模式 undefined」即证明全部 import 含新 model 路径解析正常） |
| Step 7/8 · 复核（重跑节点） | （零改动复核本节七组 + Step 8 落位） | 重跑节点逐项复核：① provider 四类 diff HEAD 旧 impl——方法体唯一差异即 createAgentRepo 注入两处（provider.service find 调用点、provider-model.service find 调用点，变更点 3.4 唯一例外口径），model-request/retry-policy 全部为 import/头注释差异（KkvService 契约改引 model/kkv）；② skills / smart-sort-rule / agent-registry / compaction-conditions / persistent-state 五类 strip(import/注释) 后 diff = 0 行（方法体零改动实测）；③ usage-stats 等价性：factory get 解包 `?.value ?? null` / set bind 直通（create-session-kkv-service.ts:24,26）与 manager 直造 SqliteSessionKkvRepository 的读解包（usage-stats.ts:232,275）写直通（:277）逐字节等价，mapper xml 9 条语句与仓储 9 方法一一对应、零裸 SQL；④ GENERAL_AGENT_ID 下沉消费方 11 处、旧 default-subagent-definition.ts 已删、旧 impl 路径全仓 grep（src+test+apps）零残留；⑤ SessionPromptCaches 消费面 = manager/vfs 内 4 生产方 + template-pull.service（spec 留 service 的跨功能编排）；usage-stats 仓储唯一消费方 = manager/chat/usage-stats。本机复跑：tsc core/mobile/desktop 三处 exit=0；守卫三文件 15 pass、package-exports 27 pass（T-L8/T-L9）；定向批次 0 fail：test/provider 157（台账在案 resolve-thinking-wire 存量红已消失，157/157 全绿）、test/skills+smart-sort-rule+agent+compaction-conditions+persistent-state+persistent-preferences 404、test/chat 464、test/message-checkpoint 166 + performance 单跑 2 = 168、test/bootstrap 89、test/vfs 452——T-L11 四目录全绿；T-L12：vfs-unified-path-migration.test 单跑 10 pass、vfs-migration-verify.perf.ts tsx 直跑真实 exit=1 且报「未知模式 undefined」（分派守卫报错非加载失败，与上轮口径一致） |

## Step 9–13 节·infra 去业务（2026-12-06，变更点 5：tokenizer 三部分 / nmtp / llm-protocol / mcp / db-backup / db-maintenance + mapper 搬迁 + R4 硬断言）

| 编号（move-map 表 b 旧路径） | 文件（新路径） | 说明 |
|---|---|---|
| infra/tokenizer/ports/token-counter.port.ts | domain/model/tokenizer/token-counter.port.ts | model（countMessages 保留、ChatMessageData 依赖走 R6，断言零删除；@module 头随目录） |
| infra/tokenizer/ports/token-counter-registry.port.ts | domain/model/tokenizer/token-counter-registry.port.ts | model（TokenizerOverride 改引同层下沉件） |
| infra/tokenizer/logic/read-token-counter-mode-pref.ts | domain/model/tokenizer/read-token-counter-mode-pref.ts | model（变更点 2 拍板 TokenCounterModePref 下沉） |
| （新增） | domain/model/tokenizer/tokenizer-override.ts | model：TokenizerOverride 类型自 resolve-tokenizer-family 拆出下沉（变更点 2），消费方（token-counter-registry.port / read-pref / count-prompt-llm-input / create-default-registry / token-chunk-cache / provider-model.port / saved-model-settings / token-counter-mode-options / resolve-token-counter-mode-for-model）改引本件 |
| infra/tokenizer/impl/heuristic-token-counter.ts | domain/manager/tokenizer/heuristic-token-counter.ts | manager |
| infra/tokenizer/logic/chat-token-estimate-memo.ts | domain/manager/tokenizer/chat-token-estimate-memo.ts | manager |
| infra/tokenizer/logic/count-prompt-llm-input.ts | domain/manager/tokenizer/count-prompt-llm-input.ts | manager（SavedModelRepository Pick + serializePromptLlmInput 取值点见 public/tokenizer-serializer 行） |
| infra/tokenizer/logic/create-default-registry.ts | domain/manager/tokenizer/create-default-registry.ts | manager |
| infra/tokenizer/logic/pick-last-prompt-usage.ts | domain/manager/tokenizer/pick-last-prompt-usage.ts | manager |
| infra/tokenizer/logic/resolve-current-prompt-tokens.ts | domain/manager/tokenizer/resolve-current-prompt-tokens.ts | manager（session-kkv port type-only 改引 model/session-kkv 本体，点名项） |
| infra/tokenizer/logic/resolve-prompt-tokens-with-backfill.ts | domain/manager/tokenizer/resolve-prompt-tokens-with-backfill.ts | manager |
| infra/nmtp/ports/tokenizer-driver.port.ts | domain/manager/tokenizer/tokenizer-driver.port.ts | manager（R2-01：契约成员实引 model 类型 + repo Pick，manager 是唯一合法落点） |
| infra/nmtp/logic/registry.ts | domain/manager/tokenizer/registry.ts | manager（TokenizerRegistry 实例化点，createDriverRegistry 改引 infra 机制件） |
| infra/tokenizer/logic/count-openai-style-message.ts | domain/component/tokenizer/count-openai-style-message.ts | component（TokenizerTextCount 改引 infra 留任件，R1 向下） |
| infra/tokenizer/logic/count-tokens.ts | domain/component/tokenizer/count-tokens.ts | component |
| infra/tokenizer/logic/estimate-tokens-cjk-aware.ts | domain/component/tokenizer/estimate-tokens-cjk-aware.ts | component |
| infra/tokenizer/logic/context-window-map.ts | domain/component/tokenizer/context-window-map.ts | component |
| infra/tokenizer/logic/resolve-context-window.ts | domain/component/tokenizer/resolve-context-window.ts | component |
| infra/tokenizer/logic/seed-context-window-tokens.ts | domain/component/tokenizer/seed-context-window-tokens.ts | component |
| infra/tokenizer/logic/resolve-tokenizer-family.ts | domain/component/tokenizer/resolve-tokenizer-family.ts | component（TokenizerOverride 类型拆出下沉 model 后，本文件只留 TokenizerFamilyResolver） |
| infra/tokenizer/logic/serialize-tools-for-token-count.ts | domain/component/tokenizer/serialize-tools-for-token-count.ts | component（LlmToolDefinition 改引 model/llm） |
| infra/tokenizer/logic/prompt-whole-cache.ts | domain/repo/tokenizer/prompt-whole-cache.ts | repo（SessionKkvService type-only 改引 model/session-kkv） |
| infra/tokenizer/logic/session-api-prompt-token-cache.ts | domain/repo/tokenizer/session-api-prompt-token-cache.ts | repo |
| infra/tokenizer/logic/session-api-prompt-token-store.ts | domain/repo/tokenizer/session-api-prompt-token-store.ts | repo |
| infra/tokenizer/logic/token-chunk-cache.ts | domain/repo/tokenizer/token-chunk-cache.ts | repo |
| infra/tokenizer/logic/serialize-prompt-input.ts | （删除，不迁移） | 变更点 5 点名：对 service 的转发别名整文件删除 |
| （新增） | public/tokenizer-serializer.ts | serializePromptLlmInput = PromptBuilder.cliText 的单点取值文件：入口 public/tokenizer 与 manager/tokenizer 两个消费方（count-prompt-llm-input / resolve-current-prompt-tokens）共同引它——若 manager 反引入口文件则入口↔manager 成环（mobile jest CJS 转换实测把入口半成品 exports 读出 undefined），独立小文件使环不存在；导出名与符号面不变 |
| infra/tokenizer/index.ts | public/tokenizer.ts | 变更点 6：入口迁 public，内部 re-export 改指 model/component/repo/manager/tokenizer 与 infra 留任四件，导出符号面逐一不变（T-L8 实测）；留任：encoding-registry、chunk-splitter、count-text-with-tokenizer、incremental-token-counter |
| infra/nmtp/index.ts | public/nmtp.ts | 变更点 6：入口迁 public，re-export 改指 manager/tokenizer 契约与 registry；infra/nmtp 目录清空删除 |
| infra/llm-protocol/impl/{anthropic,gemini,openai}.adapter.ts | domain/repo/llm/{anthropic,gemini,openai}.adapter.ts | repo（认识聊天消息与采样参数的外部调用封装） |
| infra/llm-protocol/logic/{anthropic,gemini,openai}-content-mapper.ts | domain/repo/llm/同名 | repo（content mapper） |
| infra/llm-protocol/logic/apply-thinking-to-body.ts | domain/repo/llm/apply-thinking-to-body.ts | repo |
| infra/llm-protocol/logic/tool-definitions.ts | domain/repo/llm/tool-definitions.ts | repo（public 入口 re-export 不断） |
| infra/llm-protocol/logic/text-only-content.ts | domain/repo/llm/text-only-content.ts | repo |
| infra/llm-protocol/ports/adapter.port.ts | domain/repo/llm/adapter.port.ts + domain/model/llm/adapter.port.ts（拆） | 端口 LlmProtocolAdapter/LlmChatRequest 归 repo（引 component/abort 的 AbortScope，repo→component R1 合法）；纯类型 LlmProtocolKind/LlmListModelsResult/LlmToolDefinition/LlmStreamEvent/LlmTokenUsage/DegradedToolCall/LlmChatResult 拆 model/llm；FetchFn 留 infra/llm-protocol/logic/http-util.ts（传输机制类型，SSE/抓包等 infra 留任件消费，model 落点会造 infra→domain 违规） |
| infra/llm-protocol/logic/{anthropic,gemini,openai}-sse-parser.ts、sse-parse-errors、sse-json-events、stream-partial-blocks、usage-parser、inline-thinking-parser | domain/repo/llm/同名 | repo：六个解析件引 model/chat 类型（ContentBlock/LlmStreamEvent），R4 绝对（R1-05「无豁免」）下不能留 infra，随 adapter 同居 repo/llm（守卫 MIGRATION_DEBT 预告「迁 repo/llm（Step 10）」同口径）；留 infra 的 12 件：api-version、tool-names、debug-fetch、dispatch-sse-chunk、http-util（+FetchFn）、llm-sse-transport、request-abort、sse-chunk-emitter、sse-data-line、sse-line-buffer、stream-watchdog、tool-arguments-parse |
| infra/llm-protocol/logic/registry.ts | domain/repo/llm/registry.ts | registry 实例化三家 adapter（domain 值），R4 下必须随 adapter 同居 repo/llm（move-map「不动」行在 R4 绝对下不可满足，偏离已核：Entry Face 不变，T-L8 实测逐符号一致） |
| infra/llm-protocol/index.ts | public/llm-protocol.ts | 变更点 6：入口迁 public，同文件 re-export model/llm 类型、repo/llm 的 ToolDefinitions/Registry 与 infra 留任的 DebugFetch/LlmSseTransport/RequestAbort，导出符号面逐一不变 |
| infra/llm-protocol/logic/request-abort.ts:30-31 | request-abort.ts（改） | 两处转发之一：AbortError re-export 删除，唯一消费方 test/infra/llm-protocol/request-abort.test.ts 改引 infra/abort 本体；cloud-sync-coordinator:11 已直引 infra/abort（Step 3 落位时已改），零残留 |
| infra/mcp/impl/mcp-config-store.ts | domain/repo/mcp/mcp-config-store.ts | repo（KkvService 改引 model/kkv 本体，点名项） |
| infra/mcp/impl/mcp-oauth-provider.ts | domain/repo/mcp/mcp-oauth-provider.ts | repo |
| infra/mcp/impl/create-mcp-connection-manager.ts | domain/manager/mcp/create-mcp-connection-manager.ts | manager（端口已在 model/mcp，实现回 domain） |
| infra/db-backup/provider-tables.ts | domain/repo/provider/provider-tables.ts | repo（三表快照/清洗定义） |
| infra/db-backup/provider-table-snapshot.ts | domain/repo/provider/provider-table-snapshot.ts | repo（LlmProtocolKind 改引 model/llm、tdbc 改 @/ 绝对路径） |
| infra/db-backup/export-database-backup.ts | domain/manager/provider/export-database-backup.ts | manager（备份编排） |
| infra/db-backup/index.ts | infra/db-backup/index.ts（收窄） | re-export 收窄至 SqliteBackupHeader；src/index.ts 根 barrel 三件改指 repo/provider 与 manager/provider，导出符号面不变 |
| infra/db-maintenance/impl/db-maintenance.service.ts | domain/manager/maintenance/db-maintenance.service.ts | manager（「缓存 GC → WAL checkpoint → VACUUM」编排） |
| infra/db-maintenance/index.ts | infra/db-maintenance/index.ts（收窄） | re-export 收窄至 port 类型；根 barrel 的 DbMaintenance 改指 manager/maintenance |
| （变更点 5 关联） | domain/component/common/zlib-codec.ts（改）+ domain/repo/vfs/blob-bytes-codec.ts（删） | MIGRATION_DEBT「Step 9 理顺」项按「随共用段归并」分支处理：VFS_CONTENT_ENCODING_ZLIB_B64 常量并入 zlib-codec（与 VFS_CONTENT_ENCODING_ZLIB 同居；blob-bytes-codec 的生产消费方只有 component/common，repo 内零消费，repo 同居理由不成立）；两个测试消费方改引 zlib-codec |
| scripts/gen-sql-mapper.mjs | scripts/gen-sql-mapper.mjs（改） | Step 12：新增 NAMESPACE_TARGETS 映射表（19 个业务 namespace → domain/repo/<功能>/，其中 usage_stats → repo/chat/usage-stats；sksp/schema_migrations/bootstrap_probe/vfs_unified_path_migration 四个留 infra；表外 namespace 直接 throw）；生成物 @module 头随目标目录输出 |
| infra/sql-template/generated/*.mapper.generated.ts | domain/repo/<功能>/*.mapper.generated.ts（19 件重跑生成） | Step 12：删旧 19 件 + npm run gen:sql-mapper 重跑；schema.generated.ts 与 4 个机制 mapper 留 infra 不动；npm run gen:sql-mapper -- --check 实测通过 |
| （消费方 import） | src 13 文件 + test 2 文件改指新生成物落点 | 仓储与同目录生成物改相对引用（./chat_message.mapper.generated.js 等）；bootstrap 3 件（seed-builtin-providers/skills/smart-sort-rules）、manager 2 件（file-cache-gc、find-saved-model-references）、test/vfs 2 件、守卫夹具字符串同步 |
| tools/nm-style/known-false-positives.json:343 | known-false-positives.json（改） | KFP 的 vfs_entry.mapper.generated.ts 条目路径改 domain/repo/vfs（Step 12 同一提交） |
| test/architecture/domain-layer-direction.test.ts | domain-layer-direction.test.ts（改） | Step 13：MIGRATION_DEBT 清 68 键（变更点 5 全部 67 条 + zlib-codec 1 条，守卫「已不再违规」清单逐键核对后删除）；R3_CROSS_MANAGER_ALLOWED 增 manager:compaction-conditions -> manager:tokenizer（token-ratio 触发器消费 CurrentPromptTokens 读口，未登记时守卫实测红）；新增真实树 R4 硬断言用例（infra→domain/service、domain→service 必须为 0，实测 0 处——守卫 10 pass 含夹具 T-L5 有牙用例） |
| apps/mobile/jest.config.js | jest.config.js（改） | 三条入口映射随迁改指 dist/public/{nmtp,tokenizer,llm-protocol}.js |
| apps/mobile/metro.config.js | metro.config.js（改） | 冒烟清单 6 条随迁改指新落点（resolve-context-window/count-prompt-llm-input/count-openai-style-message → component|manager/tokenizer，prompt-whole-cache/token-chunk-cache → repo/tokenizer，registry → manager/tokenizer）；encoding-registry 留任不动 |
| apps/mobile/__tests__/db-backup.service.test.ts | db-backup.service.test.ts（改） | 两处 dist 深引随迁改指 dist/domain/manager/provider/export-database-backup.js 与 dist/domain/repo/provider/provider-table-snapshot.js（sqlite-backup-header 留任不动） |
| packages/core/tsconfig.test.json | tsconfig.test.json（改） | 三条入口映射随入口迁 public 改指 ./src/public/{nmtp,tokenizer,llm-protocol}.ts |
| Step 9–13 · 定向验证 | 全批次 | `tsc --noEmit -p packages/core/tsconfig.json` = 0 错误、apps/mobile tsconfig.build.json = 0、apps/desktop tsconfig.json = 0；test 配置 TS2307 全集仅剩 2 条台账在案 HEAD 存量（regex-table-drop / format-tool-output）；T-L8 infra-entry-export-snapshot 2 pass（迁 public 三入口 + 7 入口 + presentation 通配逐符号一致）、T-L9 package-exports 27 pass（snapshots 不变）、T-L5 方向守卫 10 pass（含新增 R4 真实树硬断言 + 夹具有牙）、no-dollar 3 pass（domain/repo 生成物纳入扫描面）、dist-artifacts+package-exports-t0 10 pass；gen:sql-mapper --check 通过；core dist 重建后 mobile 定向 jest 全绿（db-backup/db-maintenance/llm-shim/stop-button 4 套件 49 用例 + tokenizer/llm 入口消费方 4 套件 105 用例）；core 定向批次全绿：test/infra/tokenizer+nmtp 237、test/infra/llm-protocol 210、test/mcp+db-backup+db-maintenance+sql-template 205、test/provider 156/157（唯一红为台账在案 HEAD 存量红）、test/vfs 452、test/bootstrap+session-kkv+smart-sort-rule+chat 654、test/tool+agent+service+message-checkpoint+workplace+skills+kkv+character-card+common+abort 1330、cloud-sync+compaction 35——唯一有意偏离见上（serializer 独立文件破环、SSE 解析件与 registry 随 R4 迁 repo/llm、zlib 常量随共用段归并），spec 未点名处均按 R1-05「R4 保持绝对」与守卫既有预告口径落地 |

## Step 14–15 节·门禁配置与文档同步（2026-12-06，变更点 7 守卫之外各项 + 变更点 8 + T-L13 配置部分）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| Step 14 · KFP | tools/nm-style/known-false-positives.json | 变更点 7 点名 17 条全部落位：16 条路径更新（abort create-abort-scope ×5 → component/abort、repo 四件套 ×10 → repo/{chat,vfs,agent,workplace}、service/workplace/impl/workplace.service → manager/workplace；vfs_entry.mapper 条目 Step 12 已改，本轮核对）、1 条删除——migration-test-hooks 条目整条移除（文件与符号在基线提交 999595fb0 已消失，bootstrap 测试钩子改显式可选参数）；另有 1 条 apps 失配条目修复：ProviderConfigForm.tsx → lib/components/provider/（手机端归位 40f684dcd 纯移动后旧路径成死条目，spec「apps 不动」指本次重构不触及 apps，此条系前序手机端任务的存量失配，按「路径逐条更新」口径修复）；retired 段 22 条未动；验证：JSON 解析通过、活跃区旧路径残留 0、活跃条目文件存在性核对通过 |
| Step 14 · 基线重建 | scripts/throw-audit-baseline.json、scripts/dup-signatures-baseline.json、scripts/bare-exports-baseline.json | 三份按官方命令重建：`nm-style throw-audit --write-baseline`（301 站点：ALLOWED=34 + KEEP=227，UNTRIAGED=0）、`nm-style baseline write dup --baseline scripts/dup-signatures-baseline.json`（92 named / 118 shaped，judged 并入 52 条、9 条键消失按设计丢弃）、`nm-style baseline write bare`（0 文件 / 0 函数——`list bare --summary` 独立复核全域确为 0，namespace 收编完成）；三道门禁复跑全 PASS：gate bare、gate dup（+0/-0）、throw-audit --gate（已登记 301、基线消失 0） |
| Step 14 · UNTRIAGED 定性 | domain/manager/chat/{message-deletion-chain,project-lifecycle,session-tree-deletion,session-copy-machine}.ts、domain/manager/maintenance/version-cleanup.ts | throw 基线重建首轮出现 7 处 UNTRIAGED（旧基线同语句在 service impl 老路径下是白名单自动 ALLOWED——事务体抽进 manager 方法后 AST 判定够不到回调实参）：逐站点读代码定性为「平台契约逼着抛」（5 处事务回滚守卫 + 1 处 void 复制任务取消哨兵 + 1 处清理任务读失败收场），按 §3 正道在 4 个文件现场补 7 条 `nm-throw: keep — 理由` 注记（纯注释零行为），重写基线后机器自动推 KEEP；version-cleanup 一条沿用旧基线人工 reason 原文 |
| Step 14 · 配置同步 | packages/core/tsconfig.test.json、apps/mobile/metro.config.js、apps/mobile/jest.config.js、apps/desktop/scripts/generate-desktop-events.mjs、packages/core/test/dist-artifacts.test.ts、packages/core/package.json、apps/mobile/test-utils/core-shim.ts | tsconfig.test：stored-config-validity 映射改 `./src/domain/component/agent/stored-config-validity/index.ts`（三条入口映射 Step 9–13 已改）；metro 冒烟清单 2 条旧结构路径随迁（compaction-conditions.schema → model/、default-dir-rule → model/workplace；tokenizer 6 条 Step 9–13 已改）；jest 映射 2 条随迁（presentation 通配 → dist/domain/component/chat/presentation/$1、stored-config-validity → component/agent；nmtp/tokenizer/llm-protocol 已改）；桌面事件脚本源路径 → domain/model/events/event-types.ts（实跑校验 8 常量 + 9 类型通过）；dist-artifacts 断言 → domain/model/compaction-conditions/…schema.js；package.json exports 两目标改值键不动（./stored-config-validity、./domain/chat/presentation/* → dist/domain/component/…）；core-shim 20 处深引按落位逐条同步（zip ×2、depth、workplace ×3、text-blocks、tool 族 5、agent 族 4、feature-flags→infra/config、vfs-turn ×3、agent model ×2），12 处不动项（errors ×3、public ×2、infra/tdbc、db-backup、cloud-sync、service/kkv、service/agent ×4）逐一核对确实不动 |
| Step 14 · throw-audit 豁免核对 | tools/nm-style/src/rules/throw-audit.ts（零改动） | :106 tdbc 前缀豁免不受影响（tdbc 未动）；`infra/abort/` 仅 create-abort-error.ts 且零 throw 语句，无需新增豁免目录 |
| Step 14 · test 配置核对 | test/infra/tokenizer/token-counter-mode-no-public-path.test.ts（零改动） | 变更点 7 点名的三处深引已随 Step 9–13 同步（:10–:12 指 public/tokenizer、model/tokenizer、model/provider），本轮核对 + 定向复跑通过 |
| Step 15 · 文档 | packages/core/ARCHITECTURE.md、docs/monorepo.md、.agents/skills/nm-code-style/SKILL.md、docs/README.md | ARCHITECTURE.md 整篇改写：四层 Layering 树、R1–R6 依赖方向表（补 infra → domain/service = 0）、归层判据表、domain 四层模板与命名表、例外清单按核实后现状重列（infra/abort、infra/config、tokenizer 留任四件、llm-protocol 传输段、mcp 传输段、5 个机制生成物、db-backup header、presentation 子分组）、service 薄门面口径、infra 形态表按去业务后现状重列；monorepo.md 删「仓储实现应逐步迁 infra」改写 D2 新口径（repo/<功能> + 守卫指路）；SKILL.md 三处：§4 示例路径改 component/agent、§4.1 注明 service 对 manager 薄门面属跨层唯一入口、§9.2 补 Manager 角色定义（单功能内业务编排：调 repo、组合 component、承载事务边界，对齐 Application Service）；docs/README.md 迭代索引新增 core-domain-three-layer-rework 行 |
| Step 14–15 · 定向验证 | 全批次 | T-L13 配置部分：metro 冒烟清单 14/14 条在 dist 存在、jest 关键映射目标 8/8 存在、exports 两目标（types+import，presentation 按带扩展名说明符展开 4 文件）全部可解析；守卫与门禁定向 5 文件 27 用例全绿（domain-layer-direction / infra-entry-export-snapshot / no-dollar / dist-artifacts / token-counter-mode-no-public-path）；`tsc --noEmit -p packages/core/tsconfig.json` = 0 错误；tsconfig.test 仅 2 条 TS2307 且与台账在案 HEAD 存量逐字一致（regex-table-drop / format-tool-output），零新增模块解析错误（test 目录类型级报错为主 tsconfig 不含 test 的既有噪音，无人把关、不属本任务）；mobile 定向 jest（format-error / map-cloud-sync-sdk-error，走 core-shim 新路径）2 套件 21 用例全绿；改动文件定向 `nm-style check` PASS（signatures=0 hygiene=0）；桌面事件脚本实跑 exit=0；throw 基线 `--gate`、`gate dup`、`gate bare` 全 PASS |
| 审查修复·第1轮（SKILL.md 两处死例） | .agents/skills/nm-code-style/SKILL.md | :130 先例句重写：原句引用的 `createIncrementalTokenCounter` 在工作区与 HEAD 全仓零命中（grep + git grep 实证，仅 mobile session-stream-unit.ts:372 注释残引）、`domain/session-run-state/model/` 旧路径已不存在；按 p22 收口提交 a8ec36408（2026-11-18）的真实历史改写——format 门面曾装 createIncrementalTokenCounter 与转出自 session-run-state 域的 StreamTokenSource（`git show a8ec36408^:public/format.ts` 实证 :31/:39），收口后跨域 re-export 116→0，StreamTokenSource 现住 public/session-run-state.ts:19（实现 domain/model/session-run-state/session-run-state.ts:21）、rollback 守卫四件现住 public/message-checkpoint.ts:7（RollbackErrorGuards）；处理段补机器门指引 `npm run check:public-ownership`（根 package.json:28，MISPLACED exit 1）。:214 路径修复 `domain/chat/content/` → `domain/component/chat/content/parse-message-content.ts`（文件实测在位、requireString 9 处命中）。附带全项复核：KFP 50 条文件与符号全存在、活跃区旧布局路径 0；dup/bare 基线与当前树重扫描键级一致（92 named / 118 shaped；bare 0 文件 0 函数）、throw 基线同树重生成内容一致仅时间戳更新（`throw-audit --gate` PASS：301 站点已登记、UNTRIAGED 0、VIOLATION/VIOLATION-B 8 处全登记）；metro 冒烟清单实跑 require('./metro.config.js') 通过（14/14 在 dist）、jest 4 映射 dist 目标在场、core-shim 32 处 dist 深引 0 缺失、tsconfig.test 三入口 + stored-config-validity 映射核对一致、package.json 两出口键不动值已同步；四份文档旧布局路径残留 0 |

## 审查修复·第2轮节·public 归属门禁复活（2026-12-06，审查意见：check:public-ownership 实跑 exit 1、378 MISPLACED，门与 SKILL.md:134 文档矛盾）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| 审查修复·第2轮·门禁复活 | scripts/check-public-ownership.mjs | sourceDomain 适配 domain 四层布局（model/component/repo/manager → 取第三段为域、full 带层名以区分同域多层落点）+ `@/` 别名归一为 `../`（@/ 即 src/，events/provider 的 common 来源由此走首段分支）+ `./` 同目录 re-export 视为门面自身拆分件（tokenizer-serializer 破环件同门面放行）+ 合法标识符过滤（多行 export 内块注释经逗号切分的残段不再计为符号，totalSymbols 513→511 修正 chat.ts:31 假符号）；EXCEPTIONS 表 6 条旧布局域名按新落位改写（compaction→component/depth+manager/depth+model/compaction-conditions、vfs→model/character-card、smart-sort-rule→component/workplace、chat→component/tool 且死符号 resolveVfsToolFilePath 删除、provider→common 收窄 symbols）；验证：门禁实跑 exit 0（511 符号、跨域 45 条全部命中例外表）、拔牙实验（临时副本把 events 例外 domains 改永不命中值）即红 3 条 exit 1——门有牙 |
| 审查修复·第2轮·例外登记 | scripts/check-public-ownership.mjs（EXCEPTIONS） | 修复后剩余 22 条 MISPLACED 逐条 git show 基线核实：全部为本次重构落位造成（zip 九件/effective-skills/rule-snapshot-codec/速率滑窗按变更点 5 进 component 共用主题、nmtp/llm-protocol 按变更点 6 迁 public 值指 manager/repo/model、MessageBodyText 转发桶删除后改指 chat 源头、feature-flags 进 infra/config），新增 8 组例外登记（vfs-zip、skills-effective、workplace-codec、prompt、nmtp、llm-protocol、format、feature-flags）+ 2 组存量登记（events、preferences——基线期即跨域，对外符号面不动是 T-L8/T-L9 硬约束，例外表是脚本头注释明文的唯一合法通道），每条带 why |
| 审查修复·第2轮·基线核查 | （只读核查，不改仓库） | 基线 core-domain-pre 的 public/ 22 门面装临时目录实跑当前脚本：exit 1、7 条存量 MISPLACED（events ×3、preferences ×3、provider ×1）——审查意见「旧布局下门是绿的」对这 7 条不成立，属基线既有红；本次重构把其余 371 条变红（378 = 7 存量 + 371 新增），与审查样例吻合 |
| 审查修复·第2轮·Step14-15 回归核对 | 上轮全部文件（本轮零改动） | KFP 活跃区（entries 4–405 行）旧布局路径残留 0、core 20 条目文件存在性全过（retired 段旧路径不参与匹配）；三道门禁 PASS：gate bare（无新增裸导出）、gate dup（+0/-0）、throw-audit --gate（已登记 301、UNTRIAGED 0、基线消失 0）；tsconfig.test 三入口指 src/public/*.ts + stored-config-validity 指 component/agent；metro 冒烟清单 12+1 条 dist 缺失 0、配置加载 OK；jest 映射 5 个关键目标（presentation 通配/stored-config-validity/nmtp/tokenizer/llm-protocol）dist 在场；desktop-events 实跑 exit=0；dist-artifacts 断言指 domain/model/compaction-conditions；package.json 两出口键不动、值指 dist/domain/component/…；四文档旧布局残留 0、monorepo「逐步迁 infra」旧口径已删、README 结构索引含本迭代行 |
| 审查修复·第2轮·定向验证 | 全批次 | 守卫与门禁定向 5 文件 27 用例全绿（domain-layer-direction / no-dollar-in-repository-sql / infra-entry-export-snapshot / dist-artifacts / token-counter-mode-no-public-path）；`tsc --noEmit -p packages/core/tsconfig.json` exit=0；改动文件定向 `nm-style check scripts/check-public-ownership.mjs` PASS（signatures=0 hygiene=0 throw-audit blockers=0/UNTRIAGED=0） |

## 审查修复·第3轮节·webview 门 B 白名单整表重建（2026-12-06，审查意见：WEBVIEW_CORE_ALLOWLIST 未随搬迁同步、下次构建门 B 必红）

| 编号 | 文件（新路径） | 说明 |
|---|---|---|
| 审查修复·第3轮·门 B 白名单 | apps/mobile/scripts/build-webview.mjs | WEBVIEW_CORE_ALLOWLIST 按 core 四层重构后新 dist 实测闭包整表重建：60 条 → 6 条（web 源码早已不深引 public/chat.js barrel——grep src/web 实证活引用仅 row-logic/tool-logic 四处且全为新 specifier，闭包实测 metafile 仅 6 个 core 模块）；旧表工具实现族/持久化族/提示词族等 54 条死条目连同统一路径重做前遗留（agent-tool 在 HEAD 与基线 999595fb0 均不存在、bocha/brave/searxng/tavily 已收编进 template-engine）一并删除；4 条深引展示件按新落位 component/chat 登记（specifier 走 ./domain/chat/presentation/* 通配键、值已改指新位），common/text+encoding 两条为 attachment-chip/tool-summary 的传递依赖；病症链注释补历史病灶新位（builtin-providers 现居 model/provider）与整表重建缘由 |
| 审查修复·第3轮·dist 重建 | packages/core/dist（产物，非源码） | 发现 tsc --build 增量缓存 tsconfig.tsbuildinfo 在包根存活、rm -rf dist 不触发重建（exit 0 但零 emit，旧混合布局产物残留会掩盖白名单真实匹配）——删 tsbuildinfo 后全量重建为纯新布局（dist/domain 仅 component/manager/model/repo 四层，service/vfs/impl 仅 filtering+vfs-io 两门面）；build exit=0 同时即 core tsc 全量 0 错误 |
| 审查修复·第3轮·终验 | apps/mobile `node scripts/build-webview.mjs` | 实跑 exit 0：四包门 B 零 offender、门 C 四包 GREEN（rich-document/chat-transcript 计数 4/37/12/11/18 与基线一致，code-editor/composer-input 全 0）——审查意见预测的「门 B 必红」已消除；重建前对照：白名单修复前同命令门 B RED 报 4 条（attachment-path/attachment-chip/chip-keys/tool-summary 新路径不在旧白名单） |
| 审查修复·第3轮·三组核实 | （零改动核实前轮 Step 7 三组落位） | 定向测试三批 exit 0 且用例数与迁移前基线持平：test/vfs 54 文件 452、test/workplace+test/service/template+test/character-card 32 文件 167、守卫三文件（domain-layer-direction/no-dollar/infra-entry-export-snapshot）15 用例 fail 0；行数对照新旧吻合（manager/vfs/vfs.service 195=195、revision-aware-vfs.service 384≈385 差 1 行即台账已记的头注释改写、manager/workplace/workplace.service 368=368、manager/template/push 37=37、initialize 64=55+9 行 clearCheckpoints 内联直造+注释）；事务形态抽查 initialize-session-workspace.ts：initialize(tx,…) 外部事务连接范式本源、事务回调内 tx 现造仓储、nm-throw: keep 边界注记在位；service/vfs/impl、service/workplace、service/template 旧文件残留 0（仅 spec 明文留 service 的门面与工厂） |


