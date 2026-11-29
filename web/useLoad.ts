import { type DependencyList, useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "./api/client";

/**
 * API から読み込んで持っておく小さなフック。deps が変わったら読み直す。
 * reload() で手で読み直せる。前の読み込みが遅れて届いても、新しい方を優先する
 */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList) {
	const [data, setData] = useState<T | null>(null);
	const [error, setError] = useState<string | null>(null);
	const seq = useRef(0);
	const loadRef = useRef(load);
	loadRef.current = load;

	const reload = useCallback(async () => {
		const n = ++seq.current;
		try {
			const v = await loadRef.current();
			if (n === seq.current) {
				setData(v);
				setError(null);
			}
		} catch (err) {
			if (n === seq.current) setError(errorMessage(err));
		}
	}, []);

	useEffect(() => {
		setData(null);
		reload();
	}, deps);

	return { data, error, reload };
}
