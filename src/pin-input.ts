// ピンの入力チェック。OK なら { ok: true, value }、ダメなら { ok: false, error: "invalid_xxx" }
type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const ng = (error: string): Result<never> => ({ ok: false, error });

export const TITLE_MAX = 50;
export const DESCRIPTION_MAX = 1000;
export const SEARCH_MAX = 100;

export type PinFields = {
	title: string;
	latitude: number;
	longitude: number;
	visit_date: string | null;
	visit_time: string | null;
	description: string | null;
};

function parseTitle(v: unknown): Result<string> {
	if (typeof v !== "string") return ng("invalid_title");
	const t = v.trim();
	if (t.length === 0 || t.length > TITLE_MAX) return ng("invalid_title");
	return ok(t);
}

function parseCoord(v: unknown, min: number, max: number, error: string): Result<number> {
	if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) return ng(error);
	return ok(v);
}

// YYYY-MM-DD で、実在する日付（2026-02-30 などは弾く）。null は「日付なし」
function parseVisitDate(v: unknown): Result<string | null> {
	if (v === null) return ok(null);
	if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return ng("invalid_visit_date");
	const d = new Date(`${v}T00:00:00Z`);
	if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return ng("invalid_visit_date");
	return ok(v);
}

// HH:MM（24 時間、00:00〜23:59）。秒は持たない。null は「時刻なし」。
// タイムゾーンは持たない（その場所の現地の時刻をそのまま入れる。migrations/0005 参照）
function parseVisitTime(v: unknown): Result<string | null> {
	if (v === null) return ok(null);
	if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return ng("invalid_visit_time");
	return ok(v);
}

// 空文字・空白だけなら null（説明なし）にする
function parseDescription(v: unknown): Result<string | null> {
	if (v === null) return ok(null);
	if (typeof v !== "string") return ng("invalid_description");
	const t = v.trim();
	if (t.length > DESCRIPTION_MAX) return ng("invalid_description");
	return ok(t.length === 0 ? null : t);
}

const parsers: { [K in keyof PinFields]: (v: unknown) => Result<PinFields[K]> } = {
	title: parseTitle,
	latitude: (v) => parseCoord(v, -90, 90, "invalid_latitude"),
	longitude: (v) => parseCoord(v, -180, 180, "invalid_longitude"),
	visit_date: parseVisitDate,
	visit_time: parseVisitTime,
	description: parseDescription,
};

/**
 * mode = "create"：title / latitude / longitude は必須、visit_date / visit_time / description は省略可（null）
 *   visit_time だけあって visit_date がない、はここでは見ない（DB の CHECK で止めて、pins.ts が 400 にする。
 *   PATCH では「今の行の visit_date」と組み合わせないと判定できないため、作成と編集で同じ仕組みにそろえている）
 * mode = "update"：送られた項目だけ。1 つもなければ no_fields
 */
export function parsePinFields(body: Record<string, unknown> | null, mode: "create"): Result<PinFields>;
export function parsePinFields(body: Record<string, unknown> | null, mode: "update"): Result<Partial<PinFields>>;
export function parsePinFields(
	body: Record<string, unknown> | null,
	mode: "create" | "update",
): Result<Partial<PinFields>> {
	if (!body) return ng("invalid_body");
	const out: Partial<PinFields> = {};
	for (const key of Object.keys(parsers) as (keyof PinFields)[]) {
		const v = body[key];
		if (v === undefined) {
			if (mode === "create" && (key === "title" || key === "latitude" || key === "longitude")) {
				return ng(`invalid_${key}`);
			}
			if (mode === "create") (out as Record<string, unknown>)[key] = null;
			continue;
		}
		const r = parsers[key](v);
		if (!r.ok) return r;
		(out as Record<string, unknown>)[key] = r.value;
	}
	if (mode === "update" && Object.keys(out).length === 0) return ng("no_fields");
	return ok(out);
}

// tag_ids：文字列の配列（重複は落とす）。省略は []
export function parseTagIds(v: unknown): Result<string[]> {
	if (v === undefined) return ok([]);
	if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return ng("invalid_tag_ids");
	return ok([...new Set(v as string[])]);
}

// LIKE 検索用に % _ \ をエスケープする（ESCAPE '\' と組で使う）
export function likePattern(q: string): string {
	return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}
