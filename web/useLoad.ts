import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "./api/client";

/**
 * API から読み込んで持っておく小さなフック。load が変わったら読み直す。
 * load は useCallback で包むか、コンポーネントの外で作って渡す（毎回作ると、描くたびに読み直す）。
 * 何を見て読み直すかは、呼ぶ側の useCallback の依存に書く（そこを ESLint が確かめる）。
 * reload() で手で読み直せる。前の読み込みが遅れて届いても、新しい方を優先する
 */
export function useLoad<T>(load: () => Promise<T>) {
	// どの load で読んだ結果か。load が変わったら、前の load の結果は出さない（読み直すまで null）
	const [result, setResult] = useState<{ load: () => Promise<T>; data: T | null; error: string | null } | null>(null);
	const seq = useRef(0);

	const reload = useCallback(() => {
		const n = ++seq.current;
		return load().then(
			(data) => {
				if (n === seq.current) setResult({ load, data, error: null });
			},
			(err) => {
				// 失敗しても、それまでに読めていた中身は出したまま
				if (n === seq.current) setResult((r) => ({ load, data: r?.load === load ? r.data : null, error: errorMessage(err) }));
			},
		);
	}, [load]);

	useEffect(() => {
		reload();
	}, [reload]);

	const current = result?.load === load ? result : null;
	return { data: current?.data ?? null, error: current?.error ?? null, reload };
}
