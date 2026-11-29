import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addMember, api, createGroup, registerUser, tagIdOf } from "./helpers";

type Pin = {
	pin_id: string;
	title: string;
	latitude: number;
	longitude: number;
	visit_date: string | null;
	visit_time: string | null;
	description: string | null;
	created_by: { user_id: string | null; name: string; status: string };
	update_date: string | null;
	updated_by: { user_id: string | null; name: string; status: string } | null;
	tags: { tag_id: string; tag_name: string }[];
};

// ホスト＋閲覧のみ＋編集だけ＋削除だけ
async function setup() {
	const host = await registerUser("host");
	const viewer = await registerUser("viewer");
	const editor = await registerUser("editor");
	const deleter = await registerUser("deleter");
	const g = await createGroup(host.email);
	await addMember(g, viewer.user_id);
	await addMember(g, editor.user_id, { can_edit: true });
	await addMember(g, deleter.user_id, { can_delete: true });
	return { host, viewer, editor, deleter, g };
}

const base = { title: "東京タワー", latitude: 35.6586, longitude: 139.7454 };

async function createPin(email: string, g: string, body: Record<string, unknown> = {}) {
	const res = await api(email, "POST", `/api/groups/${g}/pins`, { ...base, ...body });
	expect(res.status).toBe(201);
	return res.json<Pin>();
}

const listTitles = async (email: string, g: string, query = "") => {
	const res = await api(email, "GET", `/api/groups/${g}/pins${query}`);
	expect(res.status).toBe(200);
	return (await res.json<{ pins: Pin[] }>()).pins.map((p) => p.title);
};

describe("ピン作成", () => {
	it("編集権限があれば作れる。作成者は自分、タグも付く", async () => {
		const { editor, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		const pin = await createPin(editor.email, g, {
			title: "  東京タワー ",
			visit_date: "2026-11-01",
			description: "夜景",
			tag_ids: [travel, travel],
		});
		expect(pin).toMatchObject({
			title: "東京タワー",
			visit_date: "2026-11-01",
			description: "夜景",
			created_by: { user_id: editor.user_id, name: "editor", status: "member" },
			tags: [{ tag_id: travel, tag_name: "旅行" }],
		});
	});

	it("visit_date / description / tag_ids は省略できる", async () => {
		const { host, g } = await setup();
		const pin = await createPin(host.email, g);
		expect(pin).toMatchObject({ visit_date: null, description: null, tags: [] });
	});

	it("編集権限がなければ 403", async () => {
		const { viewer, deleter, g } = await setup();
		expect((await api(viewer.email, "POST", `/api/groups/${g}/pins`, base)).status).toBe(403);
		expect((await api(deleter.email, "POST", `/api/groups/${g}/pins`, base)).status).toBe(403);
	});

	it.each([
		[{ title: undefined }, "invalid_title"],
		[{ title: " " }, "invalid_title"],
		[{ title: "x".repeat(51) }, "invalid_title"],
		[{ latitude: undefined }, "invalid_latitude"],
		[{ latitude: 91 }, "invalid_latitude"],
		[{ latitude: "35" }, "invalid_latitude"],
		[{ longitude: -181 }, "invalid_longitude"],
		[{ visit_date: "2026-02-30" }, "invalid_visit_date"],
		[{ visit_date: "2026/11/01" }, "invalid_visit_date"],
		[{ description: "x".repeat(1001) }, "invalid_description"],
		[{ tag_ids: "a" }, "invalid_tag_ids"],
		[{ tag_ids: [1] }, "invalid_tag_ids"],
	])("おかしな入力は 400：%j → %s", async (patch, error) => {
		const { host, g } = await setup();
		const res = await api(host.email, "POST", `/api/groups/${g}/pins`, { ...base, ...patch });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error });
	});

	it("他のグループのタグは付けられない（400）", async () => {
		const { host, g } = await setup();
		const g2 = await createGroup(host.email);
		const res = await api(host.email, "POST", `/api/groups/${g}/pins`, { ...base, tag_ids: [await tagIdOf(g2, "旅行")] });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "invalid_tag_ids" });
	});
});

describe("ピン一覧・絞り込み・検索", () => {
	it("メンバーなら見られる。訪問日の新しい順、訪問日なしは最後。他グループのピンは出ない", async () => {
		const { host, viewer, g } = await setup();
		await createPin(host.email, g, { title: "old", visit_date: "2020-01-01" });
		await createPin(host.email, g, { title: "nodate" });
		await createPin(host.email, g, { title: "new", visit_date: "2026-01-01" });
		const g2 = await createGroup(host.email);
		await createPin(host.email, g2, { title: "other" });

		expect(await listTitles(viewer.email, g)).toEqual(["new", "old", "nodate"]);
	});

	it("メンバーでなければ 403", async () => {
		const { g } = await setup();
		const stranger = await registerUser();
		expect((await api(stranger.email, "GET", `/api/groups/${g}/pins`)).status).toBe(403);
	});

	it("タグで絞り込める（複数指定は OR）。一覧にもタグが付いて返る", async () => {
		const { host, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		const cafe = await tagIdOf(g, "カフェ");
		await createPin(host.email, g, { title: "t", visit_date: "2026-01-03", tag_ids: [travel] });
		await createPin(host.email, g, { title: "c", visit_date: "2026-01-02", tag_ids: [cafe] });
		await createPin(host.email, g, { title: "none", visit_date: "2026-01-01" });

		expect(await listTitles(host.email, g, `?tag=${travel}`)).toEqual(["t"]);
		expect(await listTitles(host.email, g, `?tag=${travel}&tag=${cafe}`)).toEqual(["t", "c"]);

		const res = await api(host.email, "GET", `/api/groups/${g}/pins?tag=${cafe}`);
		const { pins } = await res.json<{ pins: Pin[] }>();
		expect(pins[0].tags).toEqual([{ tag_id: cafe, tag_name: "カフェ" }]);
	});

	it("タイトルか説明の部分一致で検索できる。% や _ はそのままの文字として扱う", async () => {
		const { host, g } = await setup();
		await createPin(host.email, g, { title: "浅草寺", visit_date: "2026-01-03" });
		await createPin(host.email, g, { title: "ランチ", description: "浅草で食べた", visit_date: "2026-01-02" });
		await createPin(host.email, g, { title: "100%オレンジ", visit_date: "2026-01-01" });
		await createPin(host.email, g, { title: "1000円" });

		expect(await listTitles(host.email, g, `?q=${encodeURIComponent("浅草")}`)).toEqual(["浅草寺", "ランチ"]);
		expect(await listTitles(host.email, g, `?q=${encodeURIComponent("100%")}`)).toEqual(["100%オレンジ"]);
		expect(await listTitles(host.email, g, `?q=${encodeURIComponent("  ")}`)).toHaveLength(4);
	});

	it("タグと検索は AND で組み合わさる", async () => {
		const { host, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		await createPin(host.email, g, { title: "京都旅行", tag_ids: [travel] });
		await createPin(host.email, g, { title: "京都カフェ" });
		await createPin(host.email, g, { title: "大阪旅行", tag_ids: [travel] });
		expect(await listTitles(host.email, g, `?tag=${travel}&q=${encodeURIComponent("京都")}`)).toEqual(["京都旅行"]);
	});

	it("検索文字列が長すぎたら 400", async () => {
		const { host, g } = await setup();
		expect((await api(host.email, "GET", `/api/groups/${g}/pins?q=${"x".repeat(101)}`)).status).toBe(400);
	});
});

describe("ピン詳細", () => {
	it("メンバーなら見られる。他グループのピン ID は 404", async () => {
		const { host, viewer, g } = await setup();
		const pin = await createPin(host.email, g);
		const res = await api(viewer.email, "GET", `/api/groups/${g}/pins/${pin.pin_id}`);
		expect(res.status).toBe(200);
		expect((await res.json<Pin>()).created_by).toEqual({ user_id: host.user_id, name: "host", status: "member" });

		const g2 = await createGroup(host.email);
		expect((await api(host.email, "GET", `/api/groups/${g2}/pins/${pin.pin_id}`)).status).toBe(404);
	});

	it("作成者がグループを抜けていたら「不明ユーザー」", async () => {
		const { editor, viewer, g } = await setup();
		const pin = await createPin(editor.email, g);
		await api(editor.email, "POST", `/api/groups/${g}/leave`);
		const res = await api(viewer.email, "GET", `/api/groups/${g}/pins/${pin.pin_id}`);
		expect((await res.json<Pin>()).created_by).toEqual({ user_id: null, name: "不明ユーザー", status: "unknown" });
	});

	it("作成者が退会済みユーザーに付け替えられていたら「退会済みユーザー」", async () => {
		const { editor, viewer, g } = await setup();
		const pin = await createPin(editor.email, g);
		// 退会 API はまだないので、付け替えを直接やる
		await env.DB.prepare("UPDATE pins SET user_id = '00000000-0000-0000-0000-000000000000' WHERE pin_id = ?")
			.bind(pin.pin_id)
			.run();
		const res = await api(viewer.email, "GET", `/api/groups/${g}/pins/${pin.pin_id}`);
		expect((await res.json<Pin>()).created_by).toEqual({ user_id: null, name: "退会済みユーザー", status: "deleted_user" });
	});
});

describe("ピン編集", () => {
	it("編集権限があれば他人のピンでも送った項目だけ変えられる。null で日付・説明を消せる", async () => {
		const { host, editor, g } = await setup();
		const pin = await createPin(host.email, g, { visit_date: "2026-01-01", description: "memo" });

		const res = await api(editor.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, {
			title: "スカイツリー",
			visit_date: null,
			description: "",
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			title: "スカイツリー",
			latitude: base.latitude,
			visit_date: null,
			description: null,
			created_by: { user_id: host.user_id }, // 作成者は変わらない
		});
	});

	it("編集権限がなければ 403、何も送らなければ 400、ないピンは 404", async () => {
		const { host, viewer, g } = await setup();
		const pin = await createPin(host.email, g);
		expect((await api(viewer.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { title: "x" })).status).toBe(403);

		const empty = await api(host.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { tag_ids: [] });
		expect(empty.status).toBe(400);
		expect(await empty.json()).toEqual({ error: "no_fields" });

		expect((await api(host.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { latitude: 100 })).status).toBe(400);
		expect((await api(host.email, "PATCH", `/api/groups/${g}/pins/${crypto.randomUUID()}`, { title: "x" })).status).toBe(404);
	});
});

describe("訪問時刻（visit_time）", () => {
	const pinPath = (g: string, pinId: string) => `/api/groups/${g}/pins/${pinId}`;

	it("作成で HH:MM を受け取り、詳細・一覧で返す。省略すれば null", async () => {
		const { host, g } = await setup();
		const pin = await createPin(host.email, g, { visit_date: "2026-11-01", visit_time: "09:05" });
		expect(pin).toMatchObject({ visit_date: "2026-11-01", visit_time: "09:05" });
		expect(await createPin(host.email, g)).toMatchObject({ visit_time: null });

		const detail = await (await api(host.email, "GET", pinPath(g, pin.pin_id))).json<Pin>();
		expect(detail.visit_time).toBe("09:05");
		const { pins } = await (await api(host.email, "GET", `/api/groups/${g}/pins`)).json<{ pins: Pin[] }>();
		expect(pins.find((p) => p.pin_id === pin.pin_id)?.visit_time).toBe("09:05");
	});

	it.each(["9:05", "24:00", "12:60", "12:00:00", "", 900])("おかしな時刻は 400：%j", async (visit_time) => {
		const { host, g } = await setup();
		const res = await api(host.email, "POST", `/api/groups/${g}/pins`, { ...base, visit_date: "2026-11-01", visit_time });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "invalid_visit_time" });
	});

	it("日付なしで時刻だけは作れない（400 visit_time_requires_date）", async () => {
		const { host, g } = await setup();
		const res = await api(host.email, "POST", `/api/groups/${g}/pins`, { ...base, visit_time: "10:00" });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "visit_time_requires_date" });
		expect(await listTitles(host.email, g)).toEqual([]);
	});

	it("編集で時刻を入れる・変える・null で消せる。日付だけ消そうとすると 400 で何も変わらない", async () => {
		const { host, g } = await setup();
		const pin = await createPin(host.email, g, { visit_date: "2026-11-01" });

		const set = await api(host.email, "PATCH", pinPath(g, pin.pin_id), { visit_time: "18:30" });
		expect(await set.json()).toMatchObject({ visit_date: "2026-11-01", visit_time: "18:30" });

		const dateOnly = await api(host.email, "PATCH", pinPath(g, pin.pin_id), { title: "x", visit_date: null });
		expect(dateOnly.status).toBe(400);
		expect(await dateOnly.json()).toEqual({ error: "visit_time_requires_date" });
		const after = await (await api(host.email, "GET", pinPath(g, pin.pin_id))).json<Pin>();
		expect(after).toMatchObject({ title: base.title, visit_date: "2026-11-01", visit_time: "18:30", update_date: expect.any(String) });

		const both = await api(host.email, "PATCH", pinPath(g, pin.pin_id), { visit_date: null, visit_time: null });
		expect(await both.json()).toMatchObject({ visit_date: null, visit_time: null });
	});

	it("日付のないピンに時刻だけ足そうとすると 400", async () => {
		const { host, g } = await setup();
		const pin = await createPin(host.email, g);
		const res = await api(host.email, "PATCH", pinPath(g, pin.pin_id), { visit_time: "10:00" });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "visit_time_requires_date" });
	});

	it("一覧は訪問日 → 時刻の遅い順。時刻なしはその日の最後", async () => {
		const { host, g } = await setup();
		await createPin(host.email, g, { title: "朝", visit_date: "2026-11-01", visit_time: "08:00" });
		await createPin(host.email, g, { title: "時刻なし", visit_date: "2026-11-01" });
		await createPin(host.email, g, { title: "夜", visit_date: "2026-11-01", visit_time: "21:00" });
		await createPin(host.email, g, { title: "次の日", visit_date: "2026-11-02", visit_time: "07:00" });
		expect(await listTitles(host.email, g)).toEqual(["次の日", "夜", "朝", "時刻なし"]);
	});
});

describe("最終更新者・更新日時", () => {
	const detail = async (email: string, g: string, pinId: string) =>
		(await api(email, "GET", `/api/groups/${g}/pins/${pinId}`)).json<Pin>();

	it("作っただけなら updated_by / update_date は null（「不明ユーザー」にならない）", async () => {
		const { host, viewer, g } = await setup();
		const pin = await createPin(host.email, g);
		expect(pin).toMatchObject({ updated_by: null, update_date: null });
		expect(await detail(viewer.email, g, pin.pin_id)).toMatchObject({ updated_by: null, update_date: null });
	});

	it("PATCH すると更新者が自分になり、更新日時が入る", async () => {
		const { host, editor, g } = await setup();
		const pin = await createPin(host.email, g);
		const before = new Date().toISOString();
		const res = await api(editor.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { title: "x" });
		const body = await res.json<Pin>();
		expect(body.updated_by).toEqual({ user_id: editor.user_id, name: "editor", status: "member" });
		expect(body.created_by.user_id).toBe(host.user_id);
		expect(body.update_date! >= before).toBe(true);
	});

	it("タグを付け替えても更新者・更新日時が変わる", async () => {
		const { host, editor, g } = await setup();
		const pin = await createPin(host.email, g);
		const res = await api(editor.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, { tag_ids: [] });
		const body = await res.json<Pin>();
		expect(body.updated_by).toEqual({ user_id: editor.user_id, name: "editor", status: "member" });
		expect(body.update_date).not.toBeNull();
	});

	it("失敗した PATCH / PUT tags では変わらない", async () => {
		const { host, editor, g } = await setup();
		const pin = await createPin(host.email, g);
		await api(editor.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { latitude: 100 });
		await api(editor.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, { tag_ids: [crypto.randomUUID()] });
		expect(await detail(host.email, g, pin.pin_id)).toMatchObject({ updated_by: null, update_date: null });
	});

	it("削除・復元では変わらない", async () => {
		const { host, deleter, g } = await setup();
		const pin = await createPin(host.email, g);
		await api(deleter.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`);
		const restored = await api(deleter.email, "POST", `/api/groups/${g}/pins/${pin.pin_id}/restore`);
		expect(await restored.json()).toMatchObject({ updated_by: null, update_date: null });
	});

	it("更新者がグループを抜けたら「不明ユーザー」、退会済みユーザーなら「退会済みユーザー」", async () => {
		const { host, editor, viewer, g } = await setup();
		const pin = await createPin(host.email, g);
		await api(editor.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { title: "x" });
		await api(editor.email, "POST", `/api/groups/${g}/leave`);
		expect((await detail(viewer.email, g, pin.pin_id)).updated_by).toEqual({
			user_id: null,
			name: "不明ユーザー",
			status: "unknown",
		});

		// 退会 API（#7）はまだないので、付け替えを直接やる
		await env.DB.prepare("UPDATE pins SET updated_by = '00000000-0000-0000-0000-000000000000' WHERE pin_id = ?")
			.bind(pin.pin_id)
			.run();
		expect((await detail(viewer.email, g, pin.pin_id)).updated_by).toEqual({
			user_id: null,
			name: "退会済みユーザー",
			status: "deleted_user",
		});
		// 作成者のほうはメンバーのまま
		expect((await detail(viewer.email, g, pin.pin_id)).created_by.status).toBe("member");
	});
});

describe("タグの付け替え", () => {
	it("送った tag_ids で丸ごと置き換わる。[] なら全部外れる", async () => {
		const { host, editor, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		const cafe = await tagIdOf(g, "カフェ");
		const pin = await createPin(host.email, g, { tag_ids: [travel] });

		const res = await api(editor.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, { tag_ids: [cafe] });
		expect(res.status).toBe(200);
		expect((await res.json<Pin>()).tags).toEqual([{ tag_id: cafe, tag_name: "カフェ" }]);

		const cleared = await api(editor.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, { tag_ids: [] });
		expect((await cleared.json<Pin>()).tags).toEqual([]);
	});

	it("他のグループのタグが混ざっていたら 400 で、元のタグはそのまま", async () => {
		const { host, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		const g2 = await createGroup(host.email);
		const pin = await createPin(host.email, g, { tag_ids: [travel] });

		const res = await api(host.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, {
			tag_ids: [travel, await tagIdOf(g2, "カフェ")],
		});
		expect(res.status).toBe(400);
		const after = await (await api(host.email, "GET", `/api/groups/${g}/pins/${pin.pin_id}`)).json<Pin>();
		expect(after.tags.map((t) => t.tag_id)).toEqual([travel]);
	});

	it("編集権限がなければ 403、tag_ids がなければ 400", async () => {
		const { host, viewer, g } = await setup();
		const pin = await createPin(host.email, g);
		expect((await api(viewer.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, { tag_ids: [] })).status).toBe(403);
		expect((await api(host.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, {})).status).toBe(400);
	});
});

describe("論理削除・削除済み一覧・復元", () => {
	const daysAgo = (d: number) => new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
	const setDeleteDate = (pinId: string, date: string) =>
		env.DB.prepare("UPDATE pins SET delete_date = ? WHERE pin_id = ?").bind(date, pinId).run();

	it("削除権限があれば消せる。消したピンは一覧・詳細・編集から消えるが、行とタグは残る", async () => {
		const { host, editor, deleter, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		const pin = await createPin(host.email, g, { tag_ids: [travel] });

		expect((await api(editor.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`)).status).toBe(403);
		expect((await api(deleter.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`)).status).toBe(204);
		expect((await api(deleter.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`)).status).toBe(404);

		expect(await listTitles(host.email, g)).toEqual([]);
		expect(await listTitles(host.email, g, `?tag=${travel}`)).toEqual([]);
		expect((await api(host.email, "GET", `/api/groups/${g}/pins/${pin.pin_id}`)).status).toBe(404);
		expect((await api(host.email, "PATCH", `/api/groups/${g}/pins/${pin.pin_id}`, { title: "x" })).status).toBe(404);
		expect((await api(host.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/tags`, { tag_ids: [] })).status).toBe(404);

		const row = await env.DB.prepare("SELECT delete_date FROM pins WHERE pin_id = ?").bind(pin.pin_id).first<{ delete_date: string }>();
		expect(row!.delete_date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
		expect(await env.DB.prepare("SELECT 1 FROM pin_tags WHERE pin_id = ?").bind(pin.pin_id).first()).not.toBeNull();
	});

	it("削除済み一覧は削除権限が必要で、戻せる期限内のものだけ新しい順に出る", async () => {
		const { host, viewer, editor, deleter, g } = await setup();
		const a = await createPin(host.email, g, { title: "a" });
		const b = await createPin(host.email, g, { title: "b" });
		const expired = await createPin(host.email, g, { title: "expired" });
		await createPin(host.email, g, { title: "alive" });
		await setDeleteDate(a.pin_id, daysAgo(3));
		await setDeleteDate(b.pin_id, daysAgo(1));
		await setDeleteDate(expired.pin_id, daysAgo(8));

		expect((await api(viewer.email, "GET", `/api/groups/${g}/pins/deleted`)).status).toBe(403);
		expect((await api(editor.email, "GET", `/api/groups/${g}/pins/deleted`)).status).toBe(403);

		const res = await api(deleter.email, "GET", `/api/groups/${g}/pins/deleted`);
		expect(res.status).toBe(200);
		const body = await res.json<{ restore_days: number; pins: { title: string; delete_date: string; restore_deadline: string }[] }>();
		expect(body.restore_days).toBe(7);
		expect(body.pins.map((p) => p.title)).toEqual(["b", "a"]);
		const p0 = body.pins[0];
		expect(new Date(p0.restore_deadline).getTime() - new Date(p0.delete_date).getTime()).toBe(7 * 24 * 60 * 60 * 1000);
	});

	it("期限内なら復元できて、タグも戻る", async () => {
		const { host, deleter, g } = await setup();
		const travel = await tagIdOf(g, "旅行");
		const pin = await createPin(host.email, g, { title: "戻す", tag_ids: [travel] });
		await api(deleter.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`);
		await setDeleteDate(pin.pin_id, daysAgo(6.9));

		const res = await api(deleter.email, "POST", `/api/groups/${g}/pins/${pin.pin_id}/restore`);
		expect(res.status).toBe(200);
		expect((await res.json<Pin>()).tags).toEqual([{ tag_id: travel, tag_name: "旅行" }]);
		expect(await listTitles(host.email, g)).toEqual(["戻す"]);
	});

	it("期限切れは 410、削除されていなければ 409、権限がなければ 403、ないピンは 404", async () => {
		const { host, editor, g } = await setup();
		const pin = await createPin(host.email, g);
		const restore = (email: string, id = pin.pin_id) => api(email, "POST", `/api/groups/${g}/pins/${id}/restore`);

		expect((await restore(host.email)).status).toBe(409);
		await setDeleteDate(pin.pin_id, daysAgo(7.1));
		const expired = await restore(host.email);
		expect(expired.status).toBe(410);
		expect(await expired.json()).toEqual({ error: "restore_period_expired" });
		await setDeleteDate(pin.pin_id, daysAgo(1));
		expect((await restore(editor.email)).status).toBe(403);
		expect((await restore(host.email, crypto.randomUUID())).status).toBe(404);
	});

	it("他のグループのピンは消せない・戻せない", async () => {
		const { host, g } = await setup();
		const g2 = await createGroup(host.email);
		const pin = await createPin(host.email, g2);
		expect((await api(host.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`)).status).toBe(404);
		await api(host.email, "DELETE", `/api/groups/${g2}/pins/${pin.pin_id}`);
		expect((await api(host.email, "POST", `/api/groups/${g}/pins/${pin.pin_id}/restore`)).status).toBe(404);
	});
});
