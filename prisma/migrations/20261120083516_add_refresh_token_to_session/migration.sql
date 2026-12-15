-- AlterTable
ALTER TABLE `Session` ADD COLUMN `refreshToken` TEXT NULL,
    ADD COLUMN `refreshTokenExpires` DATETIME(3) NULL;
