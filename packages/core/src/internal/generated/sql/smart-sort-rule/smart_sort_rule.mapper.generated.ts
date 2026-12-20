/**
 * 自动生成：scripts/gen-sql-mapper.mjs 从 resources/sql/mapper/smart-sort-rule.mapper.xml 生成，勿手改。
 * namespace=smart_sort_rule；语句 id 与 repo 方法同名；展开 include 后的完整模板文本。
 *
 * @module internal/generated/sql/smart-sort-rule
 */

export const SmartSortRuleSql = {
    queryByParams: `SELECT id, name, pattern, flags, capture_kind, description, enabled, sort_order, builtin, created_at_ms, updated_at_ms
    FROM smart_sort_rule
    <where>
      <if test="id != null"> AND id = #{id}</if>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
      <if test="enabled != null"> AND enabled = #{enabled}</if>
      <if test="builtin != null"> AND builtin = #{builtin}</if>
    </where>
    ORDER BY sort_order ASC, id ASC
`,
    insert: `INSERT INTO smart_sort_rule (id, name, pattern, flags, capture_kind, description, enabled, sort_order,
    builtin, created_at_ms, updated_at_ms)
    VALUES (#{id}, #{name}, #{pattern}, #{flags}, #{captureKind}, #{description}, #{enabled},
    (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM smart_sort_rule),
    #{builtin}, #{createdAtMs}, #{updatedAtMs})
`,
    insertBatch: `INSERT INTO smart_sort_rule (id, name, pattern, flags, capture_kind, description, enabled, sort_order, builtin, created_at_ms, updated_at_ms) VALUES <foreach collection="rows" item="row" separator=",">(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)</foreach>
`,
    insertBuiltinRule: `INSERT OR IGNORE INTO smart_sort_rule (id, name, pattern, flags, capture_kind, description, enabled, sort_order,
    builtin, created_at_ms, updated_at_ms)
    VALUES (#{id}, #{name}, #{pattern}, #{flags}, #{captureKind}, #{description}, 1, #{sortOrder},
    1, #{createdAtMs}, #{updatedAtMs})
`,
    updateByParams: `UPDATE smart_sort_rule
    <trim prefix="SET " suffixOverrides=",">
      <if test="name !== undefined">name = #{name},</if>
      <if test="pattern !== undefined">pattern = #{pattern},</if>
      <if test="flags !== undefined">flags = #{flags},</if>
      <if test="captureKind !== undefined">capture_kind = #{captureKind},</if>
      <if test="description !== undefined">description = #{description},</if>
      <if test="enabled !== undefined">enabled = #{enabled},</if>
      <if test="updatedAtMs !== undefined">updated_at_ms = #{updatedAtMs},</if>
    </trim>
    <where>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
    </where>
`,
    updateSortOrders: `UPDATE smart_sort_rule
    SET sort_order = CASE id <foreach collection="pairs" item="pair">WHEN #{pair.id} THEN #{pair.sortOrder} </foreach>ELSE sort_order END
    WHERE id IN (<foreach collection="pairs" item="pair" separator=", ">#{pair.id}</foreach>)
`,
    deleteByParams: `DELETE FROM smart_sort_rule
    <where>
      <if test="ids != null and ids.length != 0"> AND id IN <foreach collection="ids" item="v" in="json"> </foreach></if>
    </where>
`,
    deleteAll: `DELETE FROM smart_sort_rule
`,
} as const;

/** <sql id> 片段原样导出（供 base repository 的结构化拼装等非语句消费）。 */
export const SmartSortRuleSqlFragments = {
    selectColumns: `id, name, pattern, flags, capture_kind, description, enabled, sort_order, builtin, created_at_ms, updated_at_ms
`,
} as const;

/** 各语句的 #{param} 参数名清单（按出现序，供调用处对参与测试断言）。 */
export const SmartSortRuleSqlParams = {
    queryByParams: ["id", "enabled", "builtin"],
    insert: ["id", "name", "pattern", "flags", "captureKind", "description", "enabled", "builtin", "createdAtMs", "updatedAtMs"],
    insertBatch: [],
    insertBuiltinRule: ["id", "name", "pattern", "flags", "captureKind", "description", "sortOrder", "createdAtMs", "updatedAtMs"],
    updateByParams: ["name", "pattern", "flags", "captureKind", "description", "enabled", "updatedAtMs"],
    updateSortOrders: [],
    deleteByParams: [],
    deleteAll: [],
} as const;
