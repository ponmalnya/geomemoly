import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react";

/**
 * 画面の下に数秒だけ出すメッセージ。useToast() で出す
 */
const ToastContext = createContext<(message: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
	const [message, setMessage] = useState<string | null>(null);
	const timer = useRef<number | undefined>(undefined);
	const show = useCallback((m: string) => {
		setMessage(m);
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => setMessage(null), 3500);
	}, []);
	return (
		<ToastContext.Provider value={show}>
			{children}
			<div className="toast" role="status" aria-live="polite" hidden={message === null}>
				{message}
			</div>
		</ToastContext.Provider>
	);
}

export const useToast = () => useContext(ToastContext);
