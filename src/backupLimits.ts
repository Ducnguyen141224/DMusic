import limits from "./backup-limits.json";

// Rust checks this contract in backup_byte_limits_match_ui_and_include_whitespace.
export const MAX_BACKUP_BYTES = limits.maxBytes;
export const backupSizeNotice = `Bản sao lưu vượt giới hạn ${MAX_BACKUP_BYTES / 1024 / 1024} MiB.`;
