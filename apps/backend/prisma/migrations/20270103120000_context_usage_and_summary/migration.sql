-- 为消息增加上游 token 用量字段，为会话增加上下文摘要与摘要锚点字段。
-- 兼容表名 Message / message、Session / session，支持重复执行。
SET @message_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Message', 'message')
  ORDER BY (TABLE_NAME = 'Message') DESC
  LIMIT 1
);

SET @session_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Session', 'session')
  ORDER BY (TABLE_NAME = 'Session') DESC
  LIMIT 1
);

SET @has_prompt_tokens := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @message_table
    AND COLUMN_NAME = 'promptTokens'
);

SET @add_prompt_tokens_sql := IF(
  @message_table IS NULL OR @has_prompt_tokens > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @message_table, '` ADD COLUMN `promptTokens` INT NULL')
);

PREPARE stmt_add_prompt_tokens FROM @add_prompt_tokens_sql;
EXECUTE stmt_add_prompt_tokens;
DEALLOCATE PREPARE stmt_add_prompt_tokens;

SET @has_completion_tokens := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @message_table
    AND COLUMN_NAME = 'completionTokens'
);

SET @add_completion_tokens_sql := IF(
  @message_table IS NULL OR @has_completion_tokens > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @message_table, '` ADD COLUMN `completionTokens` INT NULL')
);

PREPARE stmt_add_completion_tokens FROM @add_completion_tokens_sql;
EXECUTE stmt_add_completion_tokens;
DEALLOCATE PREPARE stmt_add_completion_tokens;

SET @has_context_summary := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND COLUMN_NAME = 'contextSummary'
);

SET @add_context_summary_sql := IF(
  @session_table IS NULL OR @has_context_summary > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @session_table, '` ADD COLUMN `contextSummary` TEXT NULL')
);

PREPARE stmt_add_context_summary FROM @add_context_summary_sql;
EXECUTE stmt_add_context_summary;
DEALLOCATE PREPARE stmt_add_context_summary;

SET @has_summary_up_to := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND COLUMN_NAME = 'summaryUpToMessageId'
);

SET @add_summary_up_to_sql := IF(
  @session_table IS NULL OR @has_summary_up_to > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @session_table, '` ADD COLUMN `summaryUpToMessageId` INT NULL')
);

PREPARE stmt_add_summary_up_to FROM @add_summary_up_to_sql;
EXECUTE stmt_add_summary_up_to;
DEALLOCATE PREPARE stmt_add_summary_up_to;
