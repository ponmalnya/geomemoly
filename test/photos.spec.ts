import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { PIN_PHOTOS_MAX } from "../shared/limits";
import { PURGE_PINS_PER_RUN, runCleanup } from "../src/cleanup";
import { createApp } from "../src/index";
import { THUMBNAIL_MAX_BYTES } from "../src/types";
import { addMember, api, createGroup, registerUser, SAME_ORIGIN } from "./helpers";
import * as img from "./images";

type Photo = { photo_id: string; url: string; taken_at: string | null };
type Pin = {
	pin_id: string;
	thumbnail_url: string | null;
	cover_photo_id: string | null;
	photos: Photo[];
	updated_by: { user_id: string | null } | null;
};

// 後ろに番号を付けて、中身（ハッシュ）の違う JPEG を作る
const jpeg = (n: number) => new Uint8Array([...img.JPEG, n >> 8, n & 0xff]);

function post(email: string, path: string, body: Uint8Array, takenAt?: string) {
	const query = takenAt === undefined ? "" : `?taken_at=${encodeURIComponent(takenAt)}`;
	return createApp().fetch(new Request(`http://localhost${path}/photos${query}`, { method: "POST", body, headers: SAME_ORIGIN }), {
		...env,
		DEV_USER_EMAIL: email,
		ACCESS_TEAM_DOMAIN: undefined,
		ACCESS_AUD: undefined,
	});
}

async function newPin(email: string, g: string) {
	const pin = await (await api(email, "POST", `/api/groups/${g}/pins`, { title: "p", latitude: 35, longitude: 139 })).json<Pin>();
	return `/api/groups/${g}/pins/${pin.pin_id}`;
}

async function setup() {
	const host = await registerUser("host");
	const viewer = await registerUser("viewer");
	const g = await createGroup(host.email);
	await addMember(g, viewer.user_id);
	const path = await newPin(host.email, g);
	const add = async (n: number, takenAt?: string) => {
		const res = await post(host.email, path, jpeg(n), takenAt);
		expect(res.status).toBe(201);
		return res.json<Photo>();
	};
	const detail = async () => (await api(host.email, "GET", path)).json<Pin>();
	return { host, viewer, g, path, add, detail };
}

const objectCount = async (path: string) => (await env.IMAGES.list({ prefix: `${path.replace("/api/", "")}/` })).objects.length;

describe("写真の登録", () => {
	it("1 枚目が表紙になり、2 枚目を足しても表紙は変わらない。メンバーは見られる", async () => {
		const { host, viewer, path, add, detail } = await setup();
		expect(await detail()).toMatchObject({ photos: [], cover_photo_id: null, thumbnail_url: null });
		const a = await add(1, "2026-05-01T10:00:00");
		await add(2, "2026-04-01T10:00:00");
		const d = await detail();
		expect(d.cover_photo_id).toBe(a.photo_id);
		expect(d.thumbnail_url).toMatch(/\?v=/);
		expect(d.updated_by?.user_id).toBe(host.user_id);
		expect(d.photos[0]).not.toHaveProperty("r2_key");

		const got = await api(viewer.email, "GET", a.url);
		expect(got.status).toBe(200);
		expect(new Uint8Array(await got.arrayBuffer())).toEqual(jpeg(1));
		expect((await api(viewer.email, "GET", d.thumbnail_url!)).status).toBe(200);
		expect((await post(viewer.email, path, jpeg(3))).status).toBe(403);
	});

	it("撮影日時の古い順に並ぶ。同じ日時は登録順、日時なしは最後", async () => {
		const { add, detail } = await setup();
		const none = await add(1);
		const late = await add(2, "2026-05-02T00:00:00");
		const same1 = await add(3, "2026-05-01T00:00:00");
		await new Promise((r) => setTimeout(r, 5));
		const same2 = await add(4, "2026-05-01T00:00:00");
		expect((await detail()).photos.map((p) => p.photo_id)).toEqual([same1, same2, late, none].map((p) => p.photo_id));
	});

	it("同じ画像をもう一度送ると 200 で既存の写真を返し、増えない。別のピンには入る", async () => {
		const { host, g, path, add, detail } = await setup();
		const a = await add(1, "2026-05-01T10:00:00");
		const again = await post(host.email, path, jpeg(1));
		expect(again.status).toBe(200);
		expect(await again.json()).toMatchObject({ photo_id: a.photo_id, taken_at: "2026-05-01T10:00:00" });
		expect((await detail()).photos).toHaveLength(1);
		expect(await objectCount(path)).toBe(1);
		expect((await post(host.email, await newPin(host.email, g), jpeg(1))).status).toBe(201);
	});

	it("同じ画像が同時に来ても 1 枚だけ入り、その画像は R2 に残る", async () => {
		const { host, path, detail } = await setup();
		const res = await Promise.all([1, 2, 3, 4].map(() => post(host.email, path, jpeg(1))));
		expect(res.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
		const { photos } = await detail();
		expect(photos).toHaveLength(1);
		expect(await objectCount(path)).toBe(1);
		expect((await api(host.email, "GET", photos[0].url)).status).toBe(200);
	});

	it("上限を超えると 409。同時に来ても超えず、入らなかった画像は R2 に残らない。登録済みの再送は 200", async () => {
		const { host, path, add, detail } = await setup();
		for (let i = 0; i < PIN_PHOTOS_MAX - 1; i++) await add(i);
		const res = await Promise.all([100, 101, 102].map((n) => post(host.email, path, jpeg(n))));
		expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409]);
		expect(await res.find((r) => r.status === 409)!.json()).toEqual({ error: "photo_limit_reached", max: PIN_PHOTOS_MAX });
		expect((await detail()).photos).toHaveLength(PIN_PHOTOS_MAX);
		expect(await objectCount(path)).toBe(PIN_PHOTOS_MAX);
		expect((await post(host.email, path, jpeg(0))).status).toBe(200);
	});

	it("日時の形・EXIF・形式・大きさがダメなら入らない。削除済みのピンは 404", async () => {
		const { host, path, detail } = await setup();
		for (const bad of ["", "2026-05-01", "2026-05-01T10:00", "2026-02-30T10:00:00", "2026-05-01T24:00:00", "2026-05-01T10:00:00Z"]) {
			expect((await post(host.email, path, jpeg(1), bad)).status, bad).toBe(400);
		}
		expect((await post(host.email, path, img.JPEG_WITH_EXIF)).status).toBe(400);
		expect((await post(host.email, path, img.GIF)).status).toBe(415);
		const big = new Uint8Array(THUMBNAIL_MAX_BYTES + 1);
		big.set(img.JPEG);
		expect((await post(host.email, path, big)).status).toBe(413);
		expect((await detail()).photos).toEqual([]);
		expect(await objectCount(path)).toBe(0);
		await api(host.email, "DELETE", path);
		expect((await post(host.email, path, jpeg(1))).status).toBe(404);
	});
});

describe("写真の削除と表紙", () => {
	it("表紙を消すと、撮影日時がいちばん近い写真が表紙になる（差が同じなら古い方）。R2 からも消える", async () => {
		const { host, path, add, detail } = await setup();
		const cover = await add(1, "2026-05-01T12:00:00");
		await add(2); // 日時なしは後回し
		await add(3, "2026-05-01T09:00:00");
		await add(4, "2026-05-01T13:00:00");
		const older = await add(5, "2026-05-01T11:00:00");
		expect((await api(host.email, "DELETE", cover.url)).status).toBe(204);
		const d = await detail();
		expect(d.cover_photo_id).toBe(older.photo_id);
		expect(d.photos).toHaveLength(4);
		expect(await objectCount(path)).toBe(4);
		expect((await api(host.email, "GET", cover.url)).status).toBe(404);
		expect((await api(host.email, "DELETE", cover.url)).status).toBe(404);
	});

	it("日時のない表紙を消すと並びの先頭が表紙になる。最後の 1 枚を消すと表紙なし", async () => {
		const { host, add, detail } = await setup();
		const cover = await add(1);
		const late = await add(2, "2026-05-02T00:00:00");
		const first = await add(3, "2026-05-01T00:00:00");
		await api(host.email, "DELETE", cover.url);
		expect((await detail()).cover_photo_id).toBe(first.photo_id);
		await api(host.email, "DELETE", late.url); // 表紙でない写真を消しても表紙はそのまま
		expect((await detail()).cover_photo_id).toBe(first.photo_id);
		await api(host.email, "DELETE", first.url);
		expect(await detail()).toMatchObject({ cover_photo_id: null, thumbnail_url: null, photos: [] });
	});

	it("表紙を選べる。別のピンの写真・権限なし・形の違う body は弾く", async () => {
		const { host, viewer, g, path, add, detail } = await setup();
		await add(1);
		const b = await add(2);
		expect((await api(host.email, "PUT", `${path}/cover`, { photo_id: b.photo_id })).status).toBe(204);
		expect((await detail()).cover_photo_id).toBe(b.photo_id);

		const otherPath = await newPin(host.email, g);
		const other = await (await post(host.email, otherPath, jpeg(9))).json<Photo>();
		expect((await api(host.email, "PUT", `${path}/cover`, { photo_id: other.photo_id })).status).toBe(404);
		expect((await api(host.email, "PUT", `${path}/cover`, {})).status).toBe(400);
		expect((await api(viewer.email, "PUT", `${path}/cover`, { photo_id: b.photo_id })).status).toBe(403);
		expect((await api(viewer.email, "DELETE", b.url)).status).toBe(403);
		// 別のピンの URL に写真 ID を混ぜても、見えないし消えない
		expect((await api(host.email, "GET", `${path}/photos/${other.photo_id}`)).status).toBe(404);
		expect((await api(host.email, "DELETE", `${path}/photos/${other.photo_id}`)).status).toBe(404);
		expect((await api(host.email, "GET", other.url)).status).toBe(200);
		expect((await detail()).cover_photo_id).toBe(b.photo_id);
	});
});

describe("/thumbnail（画面が複数枚に対応するまでの入口）", () => {
	it("表紙だけを差し替える。同じピンの別の写真と同じ画像なら 409 で、どの写真も壊れない", async () => {
		const { host, path, add, detail } = await setup();
		const a = await add(1, "2026-05-01T10:00:00");
		const b = await add(2);
		const put = (n: number) =>
			createApp().fetch(new Request(`http://localhost${path}/thumbnail`, { method: "PUT", body: jpeg(n), headers: SAME_ORIGIN }), {
				...env,
				DEV_USER_EMAIL: host.email,
				ACCESS_TEAM_DOMAIN: undefined,
				ACCESS_AUD: undefined,
			});
		expect((await put(2)).status).toBe(409);
		expect((await put(3)).status).toBe(204);
		const d = await detail();
		expect(d.cover_photo_id).toBe(a.photo_id);
		expect(d.photos.find((p) => p.photo_id === a.photo_id)!.taken_at).toBeNull(); // 別の画像になったので日時は消す
		expect(new Uint8Array(await (await api(host.email, "GET", a.url)).arrayBuffer())).toEqual(jpeg(3));
		expect(new Uint8Array(await (await api(host.email, "GET", b.url)).arrayBuffer())).toEqual(jpeg(2));
		expect(await objectCount(path)).toBe(2);
	});
});

describe("写真の掃除", () => {
	it("期限を過ぎたピンは、写真を全部 R2 から消してから物理削除する", async () => {
		const { host, path, add } = await setup();
		for (let i = 0; i < 3; i++) await add(i);
		await api(host.email, "DELETE", path);
		expect(await objectCount(path)).toBe(3); // 論理削除では残る
		await env.DB.prepare("UPDATE pins SET delete_date = '2020-01-01T00:00:00.000Z' WHERE pin_id = ?").bind(path.split("/").pop()).run();
		await runCleanup(env, new Date());
		expect(await objectCount(path)).toBe(0);
		const left = await env.DB.prepare("SELECT 1 FROM pin_photos WHERE pin_id = ?").bind(path.split("/").pop()).first();
		expect(left).toBeNull();
		expect(PURGE_PINS_PER_RUN * PIN_PHOTOS_MAX).toBeLessThanOrEqual(1000);
	});
});
