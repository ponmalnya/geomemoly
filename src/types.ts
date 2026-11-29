// Hono に渡す型。Bindings = env（wrangler.jsonc / secret / .dev.vars）、Variables = c.set/c.get で受け渡す値
export type AppEnv = {
	Bindings: Env & {
		// secret なので wrangler types の Env には出てこない。ここで足す
		ACCESS_TEAM_DOMAIN?: string; // 例：xxxx.cloudflareaccess.com
		ACCESS_AUD?: string; // Access アプリの AUD タグ
		DEV_USER_EMAIL?: string; // ローカル開発専用（.dev.vars にだけ書く）
	};
	Variables: {
		email: string;
	};
};

// 退会済みユーザー用の特別な行（migrations/0001_init.sql と同じ値）
export const DELETED_USER_ID = "00000000-0000-0000-0000-000000000000";

export type User = {
	user_id: string;
	name: string;
	mail_address: string | null;
	is_deleted_user: number;
	create_date: string;
};
