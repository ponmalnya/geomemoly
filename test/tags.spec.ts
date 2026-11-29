import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TAG_TEMPLATE } from "../src/tag-template";
import { addMember, api, createGroup, registerUser } from "./helpers";

type Tag = { tag_id: string; tag_name: string };

// ホスト＋閲覧のみ＋編集だけ＋削除だけ、の 4 人がいるグループ
async function setup() {
	const host = await registerUser();
	const viewer = await registerUser();
	const editor = await registerUser();
	const deleter = await registerUser();
	const g = await createGroup(host.email);
	await addMember(g, viewer.user_id);
	await addMember(g, editor.user_id, { can_edit: true });
	await addMember(g, deleter.user_id, { can_delete: true });
	return { host, viewer, editor, deleter, g };
}

describe("タグ一覧", () => {
	it("メンバーなら見られる。作成直後はテンプレが入っている", async () => {
		const { viewer, g } = await setup();
		const res = await api(viewer.email, "GET", `/api/groups/${g}/tags`);
		expect(res.status).toBe(200);
		const { tags } = await res.json<{ tags: Tag[] }>();
		expect(tags.map((t) => t.tag_name).sort()).toEqual([...TAG_TEMPLATE].sort());
	});

	it("メンバーでなければ 403、他のグループのタグは出ない", async () => {
		const { g } = await setup();
		const other = await registerUser();
		const g2 = await createGroup(other.email);
		await api(other.email, "POST", `/api/groups/${g2}/tags`, { tag_name: "g2だけ" });
		expect((await api(other.email, "GET", `/api/groups/${g}/tags`)).status).toBe(403);

		const { tags } = await (await api(other.email, "GET", `/api/groups/${g2}/tags`)).json<{ tags: Tag[] }>();
		expect(tags.map((t) => t.tag_name)).toContain("g2だけ");
	});
});

describe("タグ作成", () => {
	it("編集権限があれば作れる、なければ 403", async () => {
		const { editor, viewer, deleter, g } = await setup();
		const res = await api(editor.email, "POST", `/api/groups/${g}/tags`, { tag_name: " 温泉 " });
		expect(res.status).toBe(201);
		expect((await res.json<Tag>()).tag_name).toBe("温泉");

		expect((await api(viewer.email, "POST", `/api/groups/${g}/tags`, { tag_name: "x" })).status).toBe(403);
		expect((await api(deleter.email, "POST", `/api/groups/${g}/tags`, { tag_name: "x" })).status).toBe(403);
	});

	it("同じグループに同名タグは 409。別グループなら同名で作れる", async () => {
		const { host, g } = await setup();
		const res = await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: TAG_TEMPLATE[0] });
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "tag_name_taken" });

		const g2 = await createGroup(host.email);
		expect((await api(host.email, "POST", `/api/groups/${g2}/tags`, { tag_name: "共通" })).status).toBe(201);
		expect((await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "共通" })).status).toBe(201);
	});

	it("名前は NFKC してから trim して保存する（全角英数→半角、半角カナ→全角）", async () => {
		const { host, g } = await setup();
		const res = await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "\u3000ＡＢＣ１２３　" });
		expect(res.status).toBe(201);
		expect((await res.json<Tag>()).tag_name).toBe("ABC123");

		const kana = await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "ｶﾌｪﾗﾃ" });
		expect((await kana.json<Tag>()).tag_name).toBe("カフェラテ");
	});

	it("全角「ＡＢＣ」と半角「ABC」はぶつかる（409）。大文字小文字は区別する", async () => {
		const { host, g } = await setup();
		expect((await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "ABC" })).status).toBe(201);
		const res = await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "ＡＢＣ" });
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "tag_name_taken" });
		// 半角カナと全角カナもぶつかる
		expect((await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "ｶﾌｪ" })).status).toBe(409);
		// 大文字小文字は別物
		expect((await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "abc" })).status).toBe(201);
	});

	it("文字数は正規化したあとで数える", async () => {
		const { host, g } = await setup();
		// 「㌔」は NFKC で「キロ」（2 文字）になる。19 + 1 文字 → 正規化後 21 文字なので 400
		const res = await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "x".repeat(19) + "㌔" });
		expect(res.status).toBe(400);
	});

	it.each([[{}], [{ tag_name: "" }], [{ tag_name: "  " }], [{ tag_name: "x".repeat(21) }], [{ tag_name: 1 }]])(
		"おかしなタグ名は 400：%j",
		async (body) => {
			const { host, g } = await setup();
			expect((await api(host.email, "POST", `/api/groups/${g}/tags`, body)).status).toBe(400);
		},
	);
});

describe("タグ編集", () => {
	it("名前を変えられる。同名にぶつかったら 409。同じ名前のままなら OK", async () => {
		const { editor, viewer, g } = await setup();
		const created = await (await api(editor.email, "POST", `/api/groups/${g}/tags`, { tag_name: "before" })).json<Tag>();

		const ok = await api(editor.email, "PATCH", `/api/groups/${g}/tags/${created.tag_id}`, { tag_name: "after" });
		expect(ok.status).toBe(200);
		expect((await ok.json<Tag>()).tag_name).toBe("after");

		expect((await api(editor.email, "PATCH", `/api/groups/${g}/tags/${created.tag_id}`, { tag_name: "after" })).status).toBe(200);
		expect(
			(await api(editor.email, "PATCH", `/api/groups/${g}/tags/${created.tag_id}`, { tag_name: TAG_TEMPLATE[0] })).status,
		).toBe(409);
		expect((await api(viewer.email, "PATCH", `/api/groups/${g}/tags/${created.tag_id}`, { tag_name: "x" })).status).toBe(403);
	});

	it("名前変更でも NFKC する。全角にしても既存の半角とぶつかる", async () => {
		const { editor, g } = await setup();
		const a = await (await api(editor.email, "POST", `/api/groups/${g}/tags`, { tag_name: "ABC" })).json<Tag>();
		const b = await (await api(editor.email, "POST", `/api/groups/${g}/tags`, { tag_name: "b" })).json<Tag>();
		const clash = await api(editor.email, "PATCH", `/api/groups/${g}/tags/${b.tag_id}`, { tag_name: "ＡＢＣ" });
		expect(clash.status).toBe(409);
		// 自分自身を全角で付け直すのは同じ名前なので OK（保存されるのは半角）
		const self = await api(editor.email, "PATCH", `/api/groups/${g}/tags/${a.tag_id}`, { tag_name: "ＡＢＣ" });
		expect(self.status).toBe(200);
		expect((await self.json<Tag>()).tag_name).toBe("ABC");
		const renamed = await api(editor.email, "PATCH", `/api/groups/${g}/tags/${b.tag_id}`, { tag_name: "ｶﾞｲﾄﾞ" });
		expect((await renamed.json<Tag>()).tag_name).toBe("ガイド");
	});

	it("他のグループのタグ・存在しないタグは 404", async () => {
		const { host, g } = await setup();
		const g2 = await createGroup(host.email);
		const t2 = await (await api(host.email, "POST", `/api/groups/${g2}/tags`, { tag_name: "g2" })).json<Tag>();
		expect((await api(host.email, "PATCH", `/api/groups/${g}/tags/${t2.tag_id}`, { tag_name: "x" })).status).toBe(404);
		expect((await api(host.email, "PATCH", `/api/groups/${g}/tags/${crypto.randomUUID()}`, { tag_name: "x" })).status).toBe(404);
	});
});

describe("タグ削除", () => {
	it("削除権限があれば消せる（編集権限だけでは 403）。ピンからも外れるがピンは残る", async () => {
		const { host, editor, deleter, g } = await setup();
		const tag = await (await api(host.email, "POST", `/api/groups/${g}/tags`, { tag_name: "消す" })).json<Tag>();
		const pinId = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO pins (pin_id, group_id, user_id, title, latitude, longitude) VALUES (?, ?, ?, 'p', 35, 139)",
			).bind(pinId, g, host.user_id),
			env.DB.prepare("INSERT INTO pin_tags (pin_id, tag_id) VALUES (?, ?)").bind(pinId, tag.tag_id),
		]);

		expect((await api(editor.email, "DELETE", `/api/groups/${g}/tags/${tag.tag_id}`)).status).toBe(403);
		expect((await api(deleter.email, "DELETE", `/api/groups/${g}/tags/${tag.tag_id}`)).status).toBe(204);
		expect((await api(deleter.email, "DELETE", `/api/groups/${g}/tags/${tag.tag_id}`)).status).toBe(404);

		expect(await env.DB.prepare("SELECT 1 FROM pin_tags WHERE tag_id = ?").bind(tag.tag_id).first()).toBeNull();
		expect(await env.DB.prepare("SELECT 1 FROM pins WHERE pin_id = ?").bind(pinId).first()).not.toBeNull();
	});
});
