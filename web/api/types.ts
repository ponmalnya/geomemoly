/**
 * API が返す形（src/routes/*.ts の toResponse などと同じ）。
 * サーバーの型を import すると Worker の型（D1Database など）まで画面側に入ってくるので、ここに書き写している。
 * API を変えたらここも直すこと
 */

export type Me = { user_id: string; name: string; mail_address: string };

// グループでの自分の権限（実効値。ホストなら全部 true）
export type MyPermissions = { is_host: boolean; can_edit: boolean; can_delete: boolean; can_invite: boolean };

export type Group = {
	group_id: string;
	group_name: string;
	host_user_id: string;
	create_date: string;
	me: MyPermissions;
};

export type Member = MyPermissions & { user_id: string; name: string; join_date: string };

export type Tag = { tag_id: string; tag_name: string; create_date?: string };

// ピンの作成者・更新者・招待した人の表示（src/user-label.ts）
export type UserLabel = { user_id: string | null; name: string; status: "member" | "unknown" | "deleted_user" };

// 一覧（GET /pins）の 1 件
export type PinSummary = {
	pin_id: string;
	title: string;
	latitude: number;
	longitude: number;
	visit_date: string | null;
	visit_time: string | null;
	create_date: string;
	thumbnail_url: string | null;
	tags: Tag[];
};

// 詳細（GET /pins/:pinId）
export type PinDetail = PinSummary & {
	description: string | null;
	created_by: UserLabel;
	update_date: string | null;
	updated_by: UserLabel | null;
};

export type DeletedPin = Omit<PinSummary, "thumbnail_url" | "tags"> & { delete_date: string; restore_deadline: string };

export type GroupInvite = {
	invite_id: string;
	mail_address: string;
	status: "pending" | "accepted" | "expired";
	expire_date: string;
	create_date: string;
	invited_by: UserLabel;
};

export type MyInvite = {
	invite_id: string;
	group_id: string;
	group_name: string;
	expire_date: string;
	create_date: string;
	invited_by: UserLabel;
};

// 地名検索（GET /api/geocode）
export type Place = { name: string; display_name: string; latitude: number; longitude: number };

// 座標から地名（GET /api/reverse-geocode。国土地理院）。引けなければ name: null
export type ReversePlace = { name: string | null; prefecture: string | null; municipality: string | null; area: string | null };
