import type { PinSummary } from "./api/types";

// ピンの訪問日時 "2026-11-01 09:05"（時刻なしなら日付だけ、どちらもなければ ""）。
// 時刻は現地の時刻のまま入っている（タイムゾーンは持たない。#18）ので、変換せずにそのまま出す
export const visitText = (pin: Pick<PinSummary, "visit_date" | "visit_time">) =>
	[pin.visit_date, pin.visit_time].filter(Boolean).join(" ");

// "2026-11-01" → "2026年11月"（カルーセルのカード用）
export function yearMonth(date: string | null): string {
	if (!date) return "日付なし";
	const [y, m] = date.split("-");
	return `${y}年${Number(m)}月`;
}

// "2026-11-29T04:00:00.000Z" → "2026/11/29 13:00"（ブラウザのタイムゾーンで）
export function formatDateTime(iso: string | null): string {
	if (!iso) return "";
	return new Date(iso).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" });
}

// メンバーのアイコンに出す頭文字（最初の 1 文字。絵文字などの合成文字も 1 つとして切る）
export function initial(name: string): string {
	const first = [...new Intl.Segmenter("ja", { granularity: "grapheme" }).segment(name.trim())][0];
	return first?.segment ?? "?";
}
