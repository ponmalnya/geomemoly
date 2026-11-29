import { Hono } from "hono";
import type { JWTVerifyGetKey } from "jose";
import { accessAuth } from "./auth";
import { groups } from "./routes/groups";
import { me } from "./routes/me";
import { myInvites } from "./routes/my-invites";
import type { AppEnv } from "./types";

// jwks を引数で差し替えられるようにしてある（テストでは自前の鍵を使うため）
export function createApp(jwks?: JWTVerifyGetKey) {
	const app = new Hono<AppEnv>();

	// /api 以下は全部ログイン必須
	app.use("/api/*", accessAuth(jwks));
	app.route("/api/me", me);
	app.route("/api/groups", groups);
	app.route("/api/invites", myInvites);

	app.get("/", (c) => c.text("geomemoly"));

	app.notFound((c) => c.json({ error: "not_found" }, 404));
	app.onError((err, c) => {
		console.error(err);
		return c.json({ error: "internal_error" }, 500);
	});

	return app;
}

export default createApp();
