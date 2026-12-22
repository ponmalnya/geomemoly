import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import { THUMBNAIL_MAX_BYTES } from "../src/types";
import { addMember, api, createGroup, registerUser, SAME_ORIGIN } from "./helpers";
import * as img from "./images";

// 画像のバイト列をそのまま送る
function upload(email: string, path: string, body: Uint8Array, contentType = "image/jpeg") {
	return createApp().fetch(
		new Request(`http://localhost${path}`, { method: "PUT", body, headers: { ...SAME_ORIGIN, "Content-Type": contentType } }),
		{ ...env, DEV_USER_EMAIL: email, ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined },
	);
}

function get(email: string, path: string, headers: Record<string, string> = {}) {
	return createApp().fetch(new Request(`http://localhost${path}`, { headers }), {
		...env,
		DEV_USER_EMAIL: email,
		ACCESS_TEAM_DOMAIN: undefined,
		ACCESS_AUD: undefined,
	});
}

type Pin = { pin_id: string; thumbnail_url: string | null; updated_by: { user_id: string | null } | null; update_date: string | null };

async function setup() {
	const host = await registerUser("host");
	const viewer = await registerUser("viewer");
	const editor = await registerUser("editor");
	const g = await createGroup(host.email);
	await addMember(g, viewer.user_id);
	await addMember(g, editor.user_id, { can_edit: true });
	const pin = await (
		await api(host.email, "POST", `/api/groups/${g}/pins`, { title: "p", latitude: 35, longitude: 139 })
	).json<Pin>();
	const path = `/api/groups/${g}/pins/${pin.pin_id}/thumbnail`;
	return { host, viewer, editor, g, pin, path };
}

const keyOf = async (pinId: string) =>
	(await env.DB.prepare("SELECT ph.r2_key FROM pins p LEFT JOIN pin_photos ph ON ph.photo_id = p.cover_photo_id WHERE p.pin_id = ?").bind(pinId).first<{ r2_key: string | null }>())!
		.r2_key;

const detail = async (email: string, g: string, pinId: string) =>
	(await api(email, "GET", `/api/groups/${g}/pins/${pinId}`)).json<Pin>();

describe("サムネの登録・差し替え", () => {
	it("編集権限があれば登録できて、メンバーは Worker 経由で見られる。更新者・更新日時も変わる", async () => {
		const { editor, viewer, g, pin, path } = await setup();
		expect(pin.thumbnail_url).toBeNull();

		const res = await upload(editor.email, path, img.PNG, "application/octet-stream"); // 形式は中身で判定する
		expect(res.status).toBe(204);

		const key = await keyOf(pin.pin_id);
		expect(key).toMatch(new RegExp(`^groups/${g}/pins/${pin.pin_id}/[0-9a-f-]{36}\\.png$`));

		const d = await detail(viewer.email, g, pin.pin_id);
		expect(d.thumbnail_url).toMatch(new RegExp(`^${path}\\?v=[0-9a-f-]{36}$`));
		expect(d.updated_by?.user_id).toBe(editor.user_id);
		expect(d.update_date).not.toBeNull();

		const got = await get(viewer.email, d.thumbnail_url!);
		expect(got.status).toBe(200);
		expect(got.headers.get("Content-Type")).toBe("image/png");
		expect(got.headers.get("Cache-Control")).toContain("private");
		expect(new Uint8Array(await got.arrayBuffer())).toEqual(img.PNG);

		// ETag が一致すれば 304
		const again = await get(viewer.email, path, { "If-None-Match": got.headers.get("ETag")! });
		expect(again.status).toBe(304);
	});

	it("差し替えると新しいキーになり、古い画像は R2 から消える。URL の v も変わる", async () => {
		const { host, g, pin, path } = await setup();
		await upload(host.email, path, img.JPEG);
		const oldKey = (await keyOf(pin.pin_id))!;
		const oldUrl = (await detail(host.email, g, pin.pin_id)).thumbnail_url;

		expect((await upload(host.email, path, img.WEBP)).status).toBe(204);
		const newKey = (await keyOf(pin.pin_id))!;
		expect(newKey).not.toBe(oldKey);
		expect(newKey.endsWith(".webp")).toBe(true);
		expect(await env.IMAGES.head(oldKey)).toBeNull();
		expect(await env.IMAGES.head(newKey)).not.toBeNull();
		expect((await detail(host.email, g, pin.pin_id)).thumbnail_url).not.toBe(oldUrl);
	});

	it("一覧にもサムネの URL が入る（なければ null）", async () => {
		const { host, g, path } = await setup();
		await api(host.email, "POST", `/api/groups/${g}/pins`, { title: "no-thumb", latitude: 1, longitude: 1 });
		await upload(host.email, path, img.JPEG);
		const { pins } = await (await api(host.email, "GET", `/api/groups/${g}/pins`)).json<{ pins: (Pin & { title: string })[] }>();
		const byTitle = Object.fromEntries(pins.map((p) => [p.title, p.thumbnail_url]));
		expect(byTitle["p"]).toMatch(/\?v=/);
		expect(byTitle["no-thumb"]).toBeNull();
		expect(pins[0]).not.toHaveProperty("thumbnail_key"); // R2 のキーは返さない
	});

	it("EXIF が入っていたら 400、対応外の形式は 415、大きすぎたら 413。どれも R2 にも DB にも入らない", async () => {
		const { host, pin, path } = await setup();
		const exif = await upload(host.email, path, img.JPEG_WITH_EXIF);
		expect(exif.status).toBe(400);
		expect(await exif.json()).toEqual({ error: "exif_not_allowed" });
		expect((await upload(host.email, path, img.PNG_WITH_EXIF)).status).toBe(400);
		expect((await upload(host.email, path, img.WEBP_WITH_EXIF)).status).toBe(400);
		expect((await upload(host.email, path, img.GIF, "image/gif")).status).toBe(415);

		const big = new Uint8Array(THUMBNAIL_MAX_BYTES + 1);
		big.set(img.JPEG);
		expect((await upload(host.email, path, big)).status).toBe(413);

		expect(await keyOf(pin.pin_id)).toBeNull();
		const listed = await env.IMAGES.list({ prefix: `groups/` });
		expect(listed.objects.filter((o) => o.key.includes(pin.pin_id))).toEqual([]);
	});

	it("編集権限がなければ 403、削除済み・ないピンは 404、メンバーでなければ 403", async () => {
		const { host, viewer, g, pin, path } = await setup();
		expect((await upload(viewer.email, path, img.JPEG)).status).toBe(403);
		expect((await upload(host.email, `/api/groups/${g}/pins/${crypto.randomUUID()}/thumbnail`, img.JPEG)).status).toBe(404);
		const outsider = await registerUser();
		expect((await upload(outsider.email, path, img.JPEG)).status).toBe(403);
		expect((await get(outsider.email, path)).status).toBe(403);

		await api(host.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`);
		expect((await upload(host.email, path, img.JPEG)).status).toBe(404);
	});
});

describe("サムネの配信・削除", () => {
	it("サムネがなければ GET は 404 thumbnail_not_found", async () => {
		const { viewer, path } = await setup();
		const res = await get(viewer.email, path);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: "thumbnail_not_found" });
	});

	it("論理削除したピンのサムネは見えないが R2 には残り、復元すると戻る", async () => {
		const { host, g, pin, path } = await setup();
		await upload(host.email, path, img.JPEG);
		const key = (await keyOf(pin.pin_id))!;
		await api(host.email, "DELETE", `/api/groups/${g}/pins/${pin.pin_id}`);
		expect((await get(host.email, path)).status).toBe(404);
		expect(await env.IMAGES.head(key)).not.toBeNull();

		await api(host.email, "POST", `/api/groups/${g}/pins/${pin.pin_id}/restore`);
		expect((await get(host.email, path)).status).toBe(200);
	});

	it("DELETE で外せる（R2 からも消える、更新者が変わる）。権限なし 403、サムネなし 404", async () => {
		const { host, editor, viewer, g, pin, path } = await setup();
		await upload(host.email, path, img.JPEG);
		const key = (await keyOf(pin.pin_id))!;
		expect((await api(viewer.email, "DELETE", path)).status).toBe(403);

		expect((await api(editor.email, "DELETE", path)).status).toBe(204);
		expect(await keyOf(pin.pin_id)).toBeNull();
		expect(await env.IMAGES.head(key)).toBeNull();
		const d = await detail(host.email, g, pin.pin_id);
		expect(d.thumbnail_url).toBeNull();
		expect(d.updated_by?.user_id).toBe(editor.user_id);

		expect((await api(editor.email, "DELETE", path)).status).toBe(404);
	});
});
