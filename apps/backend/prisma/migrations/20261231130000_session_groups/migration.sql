-- 为会话增加分组能力：新增 SessionGroup 表与 Session.groupId 外键。兼容表名 Session / session，支持重复执行。

-- 1. 解析用户表名（兼容 User / user）
SET @user_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('User', 'user')
  ORDER BY (TABLE_NAME = 'User') DESC
  LIMIT 1
);

-- 2. 创建 SessionGroup 表（若不存在）
SET @has_group_table := (
  SELECT COUNT(*)
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('SessionGroup', 'sessiongroup', 'session_group')
);

SET @create_group_table_sql := IF(
  @user_table IS NULL OR @has_group_table > 0,
  'SELECT 1',
  CONCAT(
    'CREATE TABLE `SessionGroup` (',
    '  `id` VARCHAR(191) NOT NULL,',
    '  `userId` VARCHAR(191) NOT NULL,',
    '  `name` VARCHAR(20) NOT NULL,',
    '  `color` VARCHAR(20) NOT NULL,',
    '  `sortOrder` INT NOT NULL DEFAULT 0,',
    '  `createTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
    '  `updateTime` DATETIME(3) NOT NULL,',
    '  PRIMARY KEY (`id`),',
    '  INDEX `SessionGroup_userId_sortOrder_idx`(`userId`, `sortOrder`),',
    '  INDEX `SessionGroup_userId_name_idx`(`userId`, `name`),',
    '  UNIQUE INDEX `SessionGroup_userId_name_key`(`userId`, `name`),',
    '  CONSTRAINT `SessionGroup_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `', @user_table, '`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    ') DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
  )
);

PREPARE stmt_create_group_table FROM @create_group_table_sql;
EXECUTE stmt_create_group_table;
DEALLOCATE PREPARE stmt_create_group_table;

-- 解析分组表名（兼容大小写）
SET @group_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('SessionGroup', 'sessiongroup', 'session_group')
  ORDER BY (TABLE_NAME = 'SessionGroup') DESC
  LIMIT 1
);

-- 为已存在的分组表补齐唯一索引（若不存在）
SET @has_group_unique := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @group_table
    AND INDEX_NAME = 'SessionGroup_userId_name_key'
);

SET @add_group_unique_sql := IF(
  @group_table IS NULL OR @has_group_unique > 0,
  'SELECT 1',
  CONCAT('CREATE UNIQUE INDEX `SessionGroup_userId_name_key` ON `', @group_table, '`(`userId`, `name`)'
));

PREPARE stmt_add_group_unique FROM @add_group_unique_sql;
EXECUTE stmt_add_group_unique;
DEALLOCATE PREPARE stmt_add_group_unique;

-- 3. 解析会话表名（兼容 Session / session）
SET @session_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Session', 'session')
  ORDER BY (TABLE_NAME = 'Session') DESC
  LIMIT 1
);

-- 4. 添加 groupId 列（若不存在）
SET @has_group_id := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND COLUMN_NAME = 'groupId'
);

SET @add_column_sql := IF(
  @session_table IS NULL OR @has_group_id > 0,
  'SELECT 1',
  CONCAT('ALTER TABLE `', @session_table, '` ADD COLUMN `groupId` VARCHAR(191) NULL')
);

PREPARE stmt_add_column FROM @add_column_sql;
EXECUTE stmt_add_column;
DEALLOCATE PREPARE stmt_add_column;

-- 5. 添加索引（若不存在）
SET @has_group_idx := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND INDEX_NAME = 'Session_userId_groupId_idx'
);

SET @add_index_sql := IF(
  @session_table IS NULL OR @has_group_idx > 0,
  'SELECT 1',
  CONCAT('CREATE INDEX `Session_userId_groupId_idx` ON `', @session_table, '`(`userId`, `groupId`)'
));

PREPARE stmt_add_index FROM @add_index_sql;
EXECUTE stmt_add_index;
DEALLOCATE PREPARE stmt_add_index;

-- 6. 添加外键（若不存在），删除分组时仅解散（SetNull）
SET @has_fk := (
  SELECT COUNT(*)
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = @session_table
    AND CONSTRAINT_NAME = 'Session_groupId_fkey'
);

SET @add_fk_sql := IF(
  @session_table IS NULL OR @group_table IS NULL OR @has_fk > 0,
  'SELECT 1',
  CONCAT(
    'ALTER TABLE `', @session_table, '` ADD CONSTRAINT `Session_groupId_fkey` ',
    'FOREIGN KEY (`groupId`) REFERENCES `', @group_table, '`(`id`) ON DELETE SET NULL ON UPDATE CASCADE'
  )
);

PREPARE stmt_add_fk FROM @add_fk_sql;
EXECUTE stmt_add_fk;
DEALLOCATE PREPARE stmt_add_fk;
