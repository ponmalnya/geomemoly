// テストだけで使う binding の型（vitest.config.mts で渡している）
declare namespace Cloudflare {
	interface Env {
		TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
	}
}
