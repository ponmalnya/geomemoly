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
		// requireUser を通ったあとで使える（users の自分の行）
		user: User;
		// requireMember を通ったあとで使える（URL の :groupId での自分の所属と実効権限）
		member: Membership;
	};
};

// 権限の種類（members.can_edit / can_delete / can_invite に対応）
export type Permission = "edit" | "delete" | "invite";

// グループ内での自分の立場。権限は「実効値」（ホストなら全部 true）
export type Membership = {
	group_id: string;
	user_id: string;
	is_host: boolean;
	can_edit: boolean;
	can_delete: boolean;
	can_invite: boolean;
};

// 退会済みユーザー用の特別な行（migrations/0001_init.sql と同じ値）
export const DELETED_USER_ID = "00000000-0000-0000-0000-000000000000";

// 論理削除したピンを戻せる日数（ユースケース「数日以内なら戻せる」。日数は仮決め）
// 期限を過ぎたものは削除済み一覧にも出さず、復元もできない（物理削除は定期処理の issue で）
export const PIN_RESTORE_DAYS = 7;

// 招待の有効期限（日）。作ってからこの日数を過ぎると参加できない（仮決め）
export const INVITE_EXPIRE_DAYS = 7;

// サムネの最大サイズ（バイト）。フロントで縮小してから送る前提（仮決め）
export const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;

// ピンの作成者の表示名（決定事項：抜けた人は「不明ユーザー」、退会した人は「退会済みユーザー」）
export const UNKNOWN_USER_NAME = "不明ユーザー";
export const DELETED_USER_NAME = "退会済みユーザー";

export type User = {
	user_id: string;
	name: string;
	mail_address: string | null;
	is_deleted_user: number;
	create_date: string;
};
