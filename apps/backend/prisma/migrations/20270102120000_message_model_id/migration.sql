-- 为消息增加实际生成模型标识（助手消息落库，用户消息与存量历史为 NULL）。
-- 兼容表名 Message / message，支持重复执行。
SET @message_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Message', 'message')
  ORDER BY (TABLE_NAME = 'Message') DESC
  LIMIT 1
);

SET @has_model_id := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @message_table
    AND COLUMN_NAME = 'modelId'
);

SET @add_column_sql := IF(
  @message_table IS NULL OR @has_model_id > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @message_table, '` ADD COLUMN `modelId` VARCHAR(64) NULL')
);

PREPARE stmt_add_column FROM @add_column_sql;
EXECUTE stmt_add_column;
DEALLOCATE PREPARE stmt_add_column;
