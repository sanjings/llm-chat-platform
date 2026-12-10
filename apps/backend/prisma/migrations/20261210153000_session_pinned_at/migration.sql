-- 为会话增加置顶时间字段与排序索引。兼容表名 Session / session，支持重复执行。
SET @session_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Session', 'session')
  ORDER BY (TABLE_NAME = 'Session') DESC
  LIMIT 1
);

SET @has_pinned_at := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND COLUMN_NAME = 'pinnedAt'
);

SET @add_column_sql := IF(
  @session_table IS NULL OR @has_pinned_at > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @session_table, '` ADD COLUMN `pinnedAt` DATETIME(3) NULL')
);

PREPARE stmt_add_column FROM @add_column_sql;
EXECUTE stmt_add_column;
DEALLOCATE PREPARE stmt_add_column;

SET @has_pinned_idx := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND INDEX_NAME = 'Session_userId_pinnedAt_createTime_idx'
);

SET @add_index_sql := IF(
  @session_table IS NULL OR @has_pinned_idx > 0,
  'SELECT 1',
  CONCAT(
    'CREATE INDEX `Session_userId_pinnedAt_createTime_idx` ON `',
    @session_table,
    '`(`userId`, `pinnedAt`, `createTime`)'
  )
);

PREPARE stmt_add_index FROM @add_index_sql;
EXECUTE stmt_add_index;
DEALLOCATE PREPARE stmt_add_index;
