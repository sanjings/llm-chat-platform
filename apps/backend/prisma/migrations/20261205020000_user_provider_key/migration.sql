-- 按账号保存各模型服务商的用户 API Key（密文）。兼容表名 User / user。
SET @user_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('User', 'user')
  ORDER BY (TABLE_NAME = 'User') DESC
  LIMIT 1
);

SET @has_table := (
  SELECT COUNT(*)
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('UserProviderKey', 'userproviderkey', 'user_provider_key')
);

SET @sql := IF(
  @user_table IS NULL OR @has_table > 0,
  'SELECT 1',
  CONCAT(
    'CREATE TABLE `UserProviderKey` (',
    '  `id` VARCHAR(191) NOT NULL,',
    '  `userId` VARCHAR(191) NOT NULL,',
    '  `provider` VARCHAR(191) NOT NULL,',
    '  `secret` VARCHAR(2048) NOT NULL,',
    '  `createTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
    '  `updateTime` DATETIME(3) NOT NULL,',
    '  UNIQUE INDEX `UserProviderKey_userId_provider_key`(`userId`, `provider`),',
    '  INDEX `UserProviderKey_userId_idx`(`userId`),',
    '  PRIMARY KEY (`id`),',
    '  CONSTRAINT `UserProviderKey_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `', @user_table, '`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    ') DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
  )
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
