import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./types";

/**
 * CSRF 対策（#33）。/api/* で、データを変えうるメソッド（GET / HEAD / OPTIONS 以外）は
 * 「同じオリジンの画面から来たリクエスト」だけ通す。
 *
 * 本番の認証は Cloudflare Access の Cookie なので、他のサイトの画面からフォームや fetch（no-cors）で
 * /api/* に POST されると、ブラウザが Cookie を付けてしまい、本人の操作として通ってしまう。
 * それを防ぐために、ブラウザが自動で付ける（ページの JS からは書き換えられない）ヘッダーを見る：
 *
 *   1. Sec-Fetch-Site があれば、same-origin のときだけ通す
 *      （cross-site / same-site / none は拒否。same-site は別サブドメインからの送信なので通さない）
 *   2. Sec-Fetch-Site がなければ（古いブラウザ）、Origin がリクエスト先の URL のオリジンと一致するときだけ通す
 *   3. どちらもなければ拒否（ブラウザは POST などに必ずどちらかを付けるので、付いていないのはブラウザ以外。
 *      curl やテストから叩くときは `Sec-Fetch-Site: same-origin` を付ける）
 *
 * ボディのない POST（/leave や招待の受諾など）も対象。hono/csrf は使わない
 * （フォームで送れる Content-Type のときしか見ないので、ボディなしや no-cors の fetch が素通りする）。
 * 拒否は 403 csrf_rejected。認証（auth.ts）より前に置く。
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isSameOriginRequest(req: Request): boolean {
	if (SAFE_METHODS.has(req.method)) return true;
	const site = req.headers.get("Sec-Fetch-Site");
	if (site !== null) return site === "same-origin";
	const origin = req.headers.get("Origin");
	if (origin !== null) return origin === new URL(req.url).origin;
	return false;
}

export const sameOriginOnly = createMiddleware<AppEnv>(async (c, next) => {
	if (!isSameOriginRequest(c.req.raw)) return c.json({ error: "csrf_rejected" }, 403);
	await next();
});
