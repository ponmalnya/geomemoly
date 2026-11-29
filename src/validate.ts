// リクエストボディのチェックで共通に使う小物

// body を JSON として読む。読めなければ null
export async function readJson(req: { json: () => Promise<unknown> }): Promise<Record<string, unknown> | null> {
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
