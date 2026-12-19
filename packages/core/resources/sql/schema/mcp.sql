-- MCP 服务器表 DDL：一台服务器一行；鉴权只存密钥引用，配置项放 config_json，
-- 工具状态放 tools_json（只存用户动过的工具，没记录的按启用处理）。

CREATE TABLE IF NOT EXISTS mcp_server (
    id TEXT NOT NULL PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    transport_type TEXT NOT NULL,
    url TEXT NOT NULL,
    auth_type TEXT NOT NULL,
    secret_ref TEXT,
    config_json TEXT NOT NULL,
    tools_json TEXT NOT NULL DEFAULT '{}',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
