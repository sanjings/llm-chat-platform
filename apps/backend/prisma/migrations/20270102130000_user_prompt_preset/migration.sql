-- 新增个人系统提示词预设表。兼容表名 User / user，支持重复执行。
SET @user_table := (
  SELECT TABLE_NAME
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('User', 'user')
  ORDER BY (TABLE_NAME = 'User') DESC
  LIMIT 1
);

SET @has_preset_table := (
  SELECT COUNT(*)
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('UserPromptPreset', 'userpromptpreset', 'user_prompt_preset')
);

SET @create_preset_table_sql := IF(
  @user_table IS NULL OR @has_preset_table > 0,
  'SELECT 1',
  CONCAT(
    'CREATE TABLE `UserPromptPreset` (',
    '  `id` VARCHAR(191) NOT NULL,',
    '  `userId` VARCHAR(191) NOT NULL,',
    '  `name` VARCHAR(20) NOT NULL,',
    '  `content` TEXT NOT NULL,',
    '  `sortOrder` INT NOT NULL DEFAULT 0,',
    '  `createTime` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
    '  `updateTime` DATETIME(3) NOT NULL,',
    '  PRIMARY KEY (`id`),',
    '  INDEX `UserPromptPreset_userId_sortOrder_idx`(`userId`, `sortOrder`),',
    '  UNIQUE INDEX `UserPromptPreset_userId_name_key`(`userId`, `name`),',
    '  CONSTRAINT `UserPromptPreset_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `', @user_table, '`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    ') DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
  )
);

PREPARE stmt_create_preset_table FROM @create_preset_table_sql;
EXECUTE stmt_create_preset_table;
DEALLOCATE PREPARE stmt_create_preset_table;
