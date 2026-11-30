import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { R2_CALL_BUDGET, runCleanup } from "../src/cleanup";
import worker, { createApp } from "../src/index";
import { PIN_RESTORE_DAYS } from "../src/types";
import { api, createGroup, registerUser, SAME_ORIGIN, tagIdOf } from "./helpers";
import { JPEG } from "./images";

const DAY = 24 * 60 * 60 * 1000;

async function pinWithThumb(email: string, g: string, tagIds: string[] = []) {
	const pin = await (
		await api(email, "POST", `/api/groups/${g}/pins`, { title: "p", latitude: 35, longitude: 139, tag_ids: tagIds })
	).json<{ pin_id: string }>();
	const res = await createApp().fetch(
		new Request(`http://localhost/api/groups/${g}/pins/${pin.pin_id}/thumbnail`, { method: "PUT", body: JPEG, headers: SAME_ORIGIN }),
		{ ...env, DEV_USER_EMAIL: email, ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined },
	);
	expect(res.status).toBe(204);
	const row = await env.DB.prepare("SELECT thumbnail_key FROM pins WHERE pin_id = ?").bind(pin.pin_id).first<{ thumbnail_key: string }>();
	return { pinId: pin.pin_id, key: row!.thumbnail_key };
}

// 論理削除して、delete_date を「daysAgo 日前」にずらす
async function softDelete(email: string, g: string, pinId: string, daysAgo: number) {
	await api(email, "DELETE", `/api/groups/${g}/pins/${pinId}`);
	await env.DB.prepare("UPDATE pins SET delete_date = ? WHERE pin_id = ?")
		.bind(new Date(Date.now() - daysAgo * DAY).toISOString(), pinId)
		.run();
}

const pinExists = async (pinId: string) =>
	(await env.DB.prepare("SELECT 1 AS x FROM pins WHERE pin_id = ?").bind(pinId).first()) !== null;
const imageExists = async (key: string) => (await env.IMAGES.head(key)) !== null;

describe("論理削除ピンの物理削除", () => {
	it(`削除から ${PIN_RESTORE_DAYS} 日を過ぎたピンだけ消える。pin_tags と R2 のサムネも消える`, async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		const travel = await tagIdOf(g, "旅行");
		const expired = await pinWithThumb(host.email, g, [travel]);
		const recent = await pinWithThumb(host.email, g);
		const alive = await pinWithThumb(host.email, g);
		await softDelete(host.email, g, expired.pinId, PIN_RESTORE_DAYS + 1);
		await softDelete(host.email, g, recent.pinId, PIN_RESTORE_DAYS - 1);

		const result = await runCleanup(env, new Date());
		expect(result.purged_pins).toBeGreaterThanOrEqual(1);

		expect(await pinExists(expired.pinId)).toBe(false);
		expect(await imageExists(expired.key)).toBe(false);
		const tags = await env.DB.prepare("SELECT 1 FROM pin_tags WHERE pin_id = ?").bind(expired.pinId).first();
		expect(tags).toBeNull();

		// 期限内の削除済み・削除されていないピンは残る（復元できる）
		expect(await pinExists(recent.pinId)).toBe(true);
		expect(await imageExists(recent.key)).toBe(true);
		expect(await pinExists(alive.pinId)).toBe(true);
		expect(await imageExists(alive.key)).toBe(true);
		expect((await api(host.email, "POST", `/api/groups/${g}/pins/${recent.pinId}/restore`)).status).toBe(200);
	});

	it("サムネのないピンも消える", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		const pin = await (await api(host.email, "POST", `/api/groups/${g}/pins`, { title: "p", latitude: 1, longitude: 1 })).json<{
			pin_id: string;
		}>();
		await softDelete(host.email, g, pin.pin_id, PIN_RESTORE_DAYS + 1);
		await runCleanup(env, new Date());
		expect(await pinExists(pin.pin_id)).toBe(false);
	});
});

describe("解散したグループの R2 画像の掃除", () => {
	it("接頭辞 groups/<group_id>/ の画像を全部消して、記録も消す。他のグループの画像は残る", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		const a = await pinWithThumb(host.email, g);
		const b = await pinWithThumb(host.email, g);
		// 論理削除中のピンの画像も、解散したら消える
		await softDelete(host.email, g, b.pinId, 1);
		const keep = await createGroup(host.email);
		const k = await pinWithThumb(host.email, keep);

		await api(host.email, "DELETE", `/api/groups/${g}`);
		expect(await imageExists(a.key)).toBe(true); // 解散しただけではまだ残っている

		await runCleanup(env, new Date());
		expect(await imageExists(a.key)).toBe(false);
		expect(await imageExists(b.key)).toBe(false);
		expect(await imageExists(k.key)).toBe(true);
		const rec = await env.DB.prepare("SELECT 1 FROM dissolved_groups WHERE group_id = ?").bind(g).first();
		expect(rec).toBeNull();
	});

	it("R2 を呼べる回数を使い切ったら記録は残して、次の回に続きをやる", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		await api(host.email, "DELETE", `/api/groups/${g}`);

		// いつまでも「続きがある」と返す R2 に差し替えて、回数を使い切らせる
		let calls = 0;
		const endless = {
			list: async () => {
				calls++;
				return { objects: [{ key: `groups/${g}/pins/x/${calls}.jpg` }], truncated: true, delimitedPrefixes: [] };
			},
			delete: async () => {
				calls++;
			},
		} as unknown as R2Bucket;
		await runCleanup({ ...env, IMAGES: endless }, new Date());
		expect(calls).toBeLessThanOrEqual(R2_CALL_BUDGET);
		const rec = await env.DB.prepare("SELECT 1 AS x FROM dissolved_groups WHERE group_id = ?").bind(g).first();
		expect(rec).not.toBeNull();

		// 本物の R2 に戻すと（画像はないので）片付いて記録が消える
		await runCleanup(env, new Date());
		expect(await env.DB.prepare("SELECT 1 FROM dissolved_groups WHERE group_id = ?").bind(g).first()).toBeNull();
	});
});

describe("scheduled ハンドラ", () => {
	it("Cron から呼ばれると、scheduledTime を今として掃除する", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		const p = await pinWithThumb(host.email, g);
		await softDelete(host.email, g, p.pinId, 1); // 今から見れば期限内

		const run = async (time: number) => {
			const ctx = createExecutionContext();
			await worker.scheduled(createScheduledController({ scheduledTime: time, cron: "0 18 * * *" }), env, ctx);
			await waitOnExecutionContext(ctx);
		};
		await run(Date.now());
		expect(await pinExists(p.pinId)).toBe(true);
		// PIN_RESTORE_DAYS 日後の実行なら期限切れ
		await run(Date.now() + PIN_RESTORE_DAYS * DAY);
		expect(await pinExists(p.pinId)).toBe(false);
		expect(await imageExists(p.key)).toBe(false);
	});
});
