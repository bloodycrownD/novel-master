-- 网站站点表：网站工具的站点定义、鉴权方式与请求模板（密钥只存引用在 config_json）。

CREATE TABLE IF NOT EXISTS web_site (
    id TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    auth_type TEXT NOT NULL,
    config_json TEXT NOT NULL,
    request_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
