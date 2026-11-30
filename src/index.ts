import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { JWTVerifyGetKey } from "jose";
import { accessAuth } from "./auth";
import { runCleanup } from "./cleanup";
import { sameOriginOnly } from "./csrf";
import { geocode } from "./routes/geocode";
import { groups } from "./routes/groups";
import { me } from "./routes/me";
import { myInvites } from "./routes/my-invites";
import { reverseGeocode } from "./routes/reverse-geocode";
import type { AppEnv } from "./types";

// jwks を引数で差し替えられるようにしてある（テストでは自前の鍵を使うため）
export function createApp(jwks?: JWTVerifyGetKey) {
	const app = new Hono<AppEnv>();

	// GET 以外は同じオリジンの画面からだけ（CSRF 対策。src/csrf.ts）。認証より前に見る
	app.use("/api/*", sameOriginOnly);
	// /api 以下は全部ログイン必須
	app.use("/api/*", accessAuth(jwks));
	app.route("/api/me", me);
	app.route("/api/groups", groups);
	app.route("/api/invites", myInvites);
	app.route("/api/geocode", geocode);
	app.route("/api/reverse-geocode", reverseGeocode);

	// 画面（/ や /app.js など）は Static Assets（public/）が返すので、ここには来ない（wrangler.jsonc の assets）

	app.notFound((c) => c.json({ error: "not_found" }, 404));
	app.onError((err, c) => {
		// readJson の 415 など、意図して返すエラー
		if (err instanceof HTTPException) return err.getResponse();
		console.error(err);
		return c.json({ error: "internal_error" }, 500);
	});

	return app;
}

const app = createApp();

export default {
	fetch: app.fetch,
	// Cron Triggers（wrangler.jsonc の triggers.crons）。論理削除ピンの物理削除と、解散したグループの R2 画像の掃除
	async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
		const result = await runCleanup(env, new Date(controller.scheduledTime));
		console.log("cleanup", controller.cron, JSON.stringify(result));
	},
} satisfies ExportedHandler<Env>;
