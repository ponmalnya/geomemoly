import { HTTPException } from "hono/http-exception";

// リクエストボディのチェックで共通に使う小物

// Content-Type が application/json か（"application/json; charset=utf-8" なども可。大文字小文字は見ない）
export function isJsonContentType(value: string | null | undefined): boolean {
	if (!value) return false;
	return value.split(";")[0]!.trim().toLowerCase() === "application/json";
}

/**
 * body を JSON として読む。読めなければ null。
 * Content-Type が application/json でなければ 415 unsupported_media_type を投げる（#33）。
 * text/plain やボディだけの fetch は、他のサイトのフォームや no-cors の fetch からでも送れるので、
 * JSON を受けるルートでは受け付けない。JSON を読むルートは全部ここを通すので、ルートごとに書き足さなくていい。
 * 投げた例外は src/index.ts の onError がそのままレスポンスにする
 */
export async function readJson(req: {
	header: (name: string) => string | undefined;
	json: () => Promise<unknown>;
}): Promise<Record<string, unknown> | null> {
	if (!isJsonContentType(req.header("Content-Type"))) {
		throw new HTTPException(415, { res: Response.json({ error: "unsupported_media_type" }, { status: 415 }) });
	}
	const body = await req.json().catch(() => null);
	if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
	return body as Record<string, unknown>;
}

// 前後の空白を落とした 1〜max 文字の文字列。ダメなら null
export function parseText(value: unknown, max: number): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > max) return null;
	return trimmed;
}

// SQLite の UNIQUE 制約違反か（D1 はエラーメッセージに含めて返す）
export function isUniqueViolation(err: unknown): boolean {
	return err instanceof Error && err.message.includes("UNIQUE constraint failed");
}

// SQLite の名前付き CHECK 制約の違反か（例：CONSTRAINT pins_visit_time_needs_date CHECK (...)）
export function isCheckViolation(err: unknown, constraintName: string): boolean {
	return err instanceof Error && err.message.includes(`CHECK constraint failed: ${constraintName}`);
}
