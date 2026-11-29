import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AppEnv } from "./types";

/**
 * Cloudflare Access の JWT を検証して、ログイン中のメールアドレスを取り出す。
 *
 * Access を通ったリクエストには `Cf-Access-Jwt-Assertion` ヘッダーが付く。
 * ただしヘッダーは誰でも付けられるので、「本当に自分の Access が署名したか」を
 * 公開鍵（JWKS）で検証してからメールを信用する。
 *
 * 検証すること：
 *   - 署名が Access の公開鍵で正しいか
 *   - iss（発行元）が自分のチームドメインか
 *   - aud（宛先）が自分のアプリの AUD タグか
 *   - 有効期限切れでないか（jwtVerify が見てくれる）
 */

// isolate（Workerの実行単位）ごとに JWKS をキャッシュする
const jwksCache = new Map<string, JWTVerifyGetKey>();

function remoteJwks(teamDomain: string): JWTVerifyGetKey {
	let jwks = jwksCache.get(teamDomain);
	if (!jwks) {
		jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
		jwksCache.set(teamDomain, jwks);
	}
	return jwks;
}

export async function verifyAccessJwt(
	token: string,
	config: { teamDomain: string; aud: string },
	jwks: JWTVerifyGetKey = remoteJwks(config.teamDomain),
): Promise<string> {
	const { payload } = await jwtVerify(token, jwks, {
		issuer: `https://${config.teamDomain}`,
		audience: config.aud,
	});
	if (typeof payload.email !== "string" || payload.email === "") {
		throw new Error("JWT に email がない");
	}
	return payload.email.toLowerCase();
}

/**
 * 認証ミドルウェア。通ったら c.get("email") でメールアドレスが取れる。
 *
 * - 本番：ACCESS_TEAM_DOMAIN と ACCESS_AUD（secret）が設定されている → 必ず JWT を検証
 * - ローカル：その2つがなく DEV_USER_EMAIL（.dev.vars）だけある → そのメールでログイン扱い
 * - どれもない → 設定ミスなので 500（通してしまわない）
 */
export const accessAuth = (jwks?: JWTVerifyGetKey) =>
	createMiddleware<AppEnv>(async (c, next) => {
		const { ACCESS_TEAM_DOMAIN, ACCESS_AUD, DEV_USER_EMAIL } = c.env;

		if (ACCESS_TEAM_DOMAIN && ACCESS_AUD) {
			const token = c.req.header("Cf-Access-Jwt-Assertion");
			if (!token) return c.json({ error: "unauthorized" }, 401);
			try {
				const email = await verifyAccessJwt(
					token,
					{ teamDomain: ACCESS_TEAM_DOMAIN, aud: ACCESS_AUD },
					jwks,
				);
				c.set("email", email);
			} catch {
				return c.json({ error: "unauthorized" }, 401);
			}
		} else if (DEV_USER_EMAIL) {
			c.set("email", DEV_USER_EMAIL.toLowerCase());
		} else {
			console.error("認証の設定がない：ACCESS_TEAM_DOMAIN / ACCESS_AUD を secret に設定すること");
			return c.json({ error: "server_misconfigured" }, 500);
		}

		await next();
	});
