import { applyD1Migrations, env } from "cloudflare:test";

// 各テストファイルの前に migrations/ を適用する（適用済みならスキップされる）
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
