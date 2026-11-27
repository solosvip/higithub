import process from "node:process";
import { DatabaseSync } from "node:sqlite";

import { verifyBackup } from "../packages/backups/index.ts";

const backupPath = process.argv[2];
if (!backupPath) {
  throw new Error("用法：npm run verify:backup -- /backups/备份文件.sqlite");
}

const result = verifyBackup(backupPath);
if (!result.ok) {
  throw new Error(`备份校验失败：${result.integrity}`);
}
console.log(`备份校验通过：${backupPath}`);

const database = new DatabaseSync(backupPath, { readOnly: true });
try {
  for (const table of ["categories", "collections", "import_tasks"]) {
    const count = database
      .prepare(`SELECT COUNT(*) AS value FROM ${table}`)
      .get()?.value;
    console.log(`${table}: ${count}`);
  }
} finally {
  database.close();
}
