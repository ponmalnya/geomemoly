import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addMember, api, createGroup, registerUser } from "./helpers";

const recorded = async (groupId: string) =>
	(await env.DB.prepare("SELECT 1 AS x FROM dissolved_groups WHERE group_id = ?").bind(groupId).first()) !== null;

describe("解散したグループの記録（dissolved_groups）", () => {
	it("ホストが解散すると記録される", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		expect(await recorded(g)).toBe(false);
		expect((await api(host.email, "DELETE", `/api/groups/${g}`)).status).toBe(204);
		expect(await recorded(g)).toBe(true);
	});

	it("最後の 1 人が抜けたら記録される。まだ人が残っていれば記録されない", async () => {
		const host = await registerUser();
		const other = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, other.user_id);
		await api(host.email, "POST", `/api/groups/${g}/leave`);
		expect(await recorded(g)).toBe(false);
		await api(other.email, "POST", `/api/groups/${g}/leave`);
		expect(await recorded(g)).toBe(true);
	});

	it("退会で解散したグループも記録される", async () => {
		const host = await registerUser();
		const solo = await createGroup(host.email);
		await api(host.email, "DELETE", "/api/me");
		expect(await recorded(solo)).toBe(true);
	});
});
