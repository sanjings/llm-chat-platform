-- 新增会话只读快照分享表。兼容表名 Session / session、User / user，支持重复执行。
SET @session_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('Session', 'session')
  ORDER BY (TABLE_NAME = 'Session') DESC
  LIMIT 1
);

SET @user_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('User', 'user')
  ORDER BY (TABLE_NAME = 'User') DESC
  LIMIT 1
);

SET @has_share_table := (
  SELECT COUNT(*)
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('SessionShare', 'sessionshare', 'session_share')
);

SET @create_share_table_sql := IF(
  @session_table IS NULL OR @user_table IS NULL OR @has_share_table > 0,
  'SELECT 1',
  CONCAT(
    'CREATE TABLE `SessionShare` (',
    '  `id` VARCHAR(191) NOT NULL,',
    '  `token` VARCHAR(64) NOT NULL,',
    '  `sessionId` VARCHAR(191) NOT NULL,',
    '  `userId` VARCHAR(191) NOT NULL,',
    '  `title` VARCHAR(100) NOT NULL,',
    '  `snapshotJson` MEDIUMTEXT NOT NULL,',
    '  `revokedAt` DATETIME(3) NULL,',
    '  `createTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
    '  `updateTime` DATETIME(3) NOT NULL,',
    '  UNIQUE INDEX `SessionShare_token_key`(`token`),',
    '  INDEX `SessionShare_sessionId_revokedAt_idx`(`sessionId`, `revokedAt`),',
    '  INDEX `SessionShare_userId_idx`(`userId`),',
    '  PRIMARY KEY (`id`),',
    '  CONSTRAINT `SessionShare_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `', @session_table, '`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,',
    '  CONSTRAINT `SessionShare_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `', @user_table, '`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    ') DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
  )
);

PREPARE stmt_create_share_table FROM @create_share_table_sql;
EXECUTE stmt_create_share_table;
DEALLOCATE PREPARE stmt_create_share_table;
