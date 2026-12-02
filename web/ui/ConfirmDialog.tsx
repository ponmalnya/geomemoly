import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

/**
 * window.confirm の代わりに画面の中に出す確認。useConfirm() で出し、押した結果を Promise で受け取る
 *   if (!(await confirm({ message, confirmLabel: "削除する" }))) return;
 *
 * wait: true のときは、決めるボタンを 3 秒押せなくする（灰色 → 押せるようになると赤）。
 * 取り返しのつかない操作（退会・メンバーを外す・グループを抜ける）で、読まずに押すのを防ぐため（本人の判断）
 *
 * 仮決め（Claude、本人から「内部は任せる」）：
 *   - useToast と同じく Provider を 1 つ置いて Promise で返す。呼ぶ側を if (!confirm(...)) の形のまま書き換えられるので
 *     （呼ぶ側ごとに state を持つ形は、6 か所それぞれに state と JSX が増えるのでやめた）
 *   - 標準の <dialog> の showModal() を使う。背面を触れなくする・Esc・フォーカスの閉じ込めをブラウザに任せられるので
 *     （Overlay と同じ div で組む形は、それらを自分で書くことになるのでやめた）
 *   - 最初のフォーカスは「キャンセル」。Enter だけで実行されないように
 *   - 背景を押しても閉じない（window.confirm と同じ）
 */
export type ConfirmOptions = {
	message: string;
	confirmLabel: string;
	wait?: boolean;
};

const WAIT_MS = 3000;

const ConfirmContext = createContext<(options: ConfirmOptions) => Promise<boolean>>(async () => false);

type Request = ConfirmOptions & { id: number; resolve: (ok: boolean) => void };

export function ConfirmProvider({ children }: { children: ReactNode }) {
	const [request, setRequest] = useState<Request | null>(null);
	// 3 秒待ち終わった確認の id。待たない確認は最初から押せる
	const [waitedId, setWaitedId] = useState<number | null>(null);
	const ready = request !== null && (!request.wait || waitedId === request.id);
	const dialogRef = useRef<HTMLDialogElement>(null);
	const nextId = useRef(0);
	// 出ている確認。state とは別に持つのは、confirm を作り直さずに前の確認を閉じるため
	const current = useRef<Request | null>(null);

	const confirm = useCallback(
		(options: ConfirmOptions) =>
			new Promise<boolean>((resolve) => {
				// 出ている途中で別の確認が来たら、前のはキャンセル扱いにする
				current.current?.resolve(false);
				const req = { ...options, id: ++nextId.current, resolve };
				current.current = req;
				setRequest(req);
			}),
		[],
	);

	// 開く・3 秒の待ち
	useEffect(() => {
		if (!request) return;
		const dialog = dialogRef.current;
		if (dialog && !dialog.open) dialog.showModal();
		if (!request.wait) return;
		const id = request.id;
		const timer = window.setTimeout(() => setWaitedId(id), WAIT_MS);
		return () => window.clearTimeout(timer);
	}, [request]);

	function close(ok: boolean) {
		if (!request) return;
		request.resolve(ok);
		current.current = null;
		dialogRef.current?.close();
		setRequest(null);
	}

	return (
		<ConfirmContext.Provider value={confirm}>
			{children}
			<dialog
				ref={dialogRef}
				className="confirm-dialog"
				aria-labelledby="confirm-dialog-message"
				onCancel={(e) => {
					// Esc。<dialog> が自分で閉じる前に止めて、こちらの close で閉じる
					e.preventDefault();
					close(false);
				}}
				onKeyDown={(e) => {
					// 後ろの Overlay も document で Esc を拾って閉じてしまうので、ここで止める
					if (e.key === "Escape") e.stopPropagation();
				}}
			>
				{request && (
					<div key={request.id}>
						<p id="confirm-dialog-message" className="confirm-dialog-message">
							{request.message}
						</p>
						<div className="confirm-dialog-actions">
							<button type="button" autoFocus onClick={() => close(false)}>
								キャンセル
							</button>
							<button
								type="button"
								className={request.wait ? (ready ? "danger-strong" : "waiting") : "danger"}
								disabled={!ready}
								onClick={() => close(true)}
							>
								{request.confirmLabel}
							</button>
						</div>
					</div>
				)}
			</dialog>
		</ConfirmContext.Provider>
	);
}

export const useConfirm = () => useContext(ConfirmContext);
