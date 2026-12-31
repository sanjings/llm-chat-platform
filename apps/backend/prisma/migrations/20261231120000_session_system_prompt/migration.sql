-- 为会话增加系统提示词字段。兼容表名 Session / session，支持重复执行。
SET @session_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Session', 'session')
  ORDER BY (TABLE_NAME = 'Session') DESC
  LIMIT 1
);

SET @has_system_prompt := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND COLUMN_NAME = 'systemPrompt'
);

SET @add_column_sql := IF(
  @session_table IS NULL OR @has_system_prompt > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @session_table, '` ADD COLUMN `systemPrompt` TEXT NULL')
);

PREPARE stmt_add_column FROM @add_column_sql;
EXECUTE stmt_add_column;
DEALLOCATE PREPARE stmt_add_column;