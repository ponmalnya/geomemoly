import { Overlay } from "../ui/Overlay";

/**
 * 初めて使う人向けの操作説明（1 枚）。地図の画面に初めて入ったときに出す（出したかは端末に覚える）。
 * PC とスマホで言い方を変える（クリック / タップ、カルーセル / シート）。
 * ピンを立てる説明は、編集の権限がある人にだけ出す
 */
export function Guide({ canEdit, narrow, onClose }: { canEdit: boolean; narrow: boolean; onClose: () => void }) {
	const press = narrow ? "タップ" : "クリック";
	return (
		<Overlay title="使い方" onClose={onClose}>
			<div className="guide">
				{canEdit && (
					<section>
						<h2>ピンを立てる</h2>
						<p>
							{narrow
								? "地図をタップするか、右下の「＋」を押します。"
								: "地図をクリックするか、上の「＋ ピンを追加」を押します。"}
							登録の画面でサムネに写真を選ぶと、写真に入っている日付と場所を使えます。
						</p>
					</section>
				)}
				<section>
					<h2>ピンを見る</h2>
					<p>
						{narrow
							? "地図のピンか、下のカードをタップして選びます。カードを横にすべらせても選べます。下のシートを上に引くと、くわしい内容が出ます。"
							: "地図のピンか、下に並んだカードをクリックすると、くわしい内容が右に出ます。カードは横にすべらせても選べます。"}
					</p>
				</section>
				<section>
					<h2>タグで絞り込む</h2>
					<p>
						地図の上のタグを{press}すると、そのタグが付いたピンだけになります。いくつか選ぶと、どれかが付いたピンが出ます。「すべて」で元に戻ります。
					</p>
				</section>
				<section>
					<h2>検索</h2>
					<p>
						{narrow
							? "上の「検索」から、登録した場所（名前・メモ・タグ）と地名の 2 つを探せます。"
							: "上の左の欄で登録した場所（名前・メモ・タグ）を、右の欄で地名を探せます。"}
						地名は、入れ終わってから{narrow ? "検索ボタン" : " Enter "}を押すと探します。
					</p>
				</section>
				<p className="muted small">この説明は、グループ名のメニューの「使い方」からまた見られます。</p>
				{/* 使っているライブラリのライセンス表示（heic-to は LGPL なので必須。仮決め：Claude、本人から「任せる」） */}
				<p className="muted small">
					<a href="/THIRD_PARTY_LICENSES.txt" target="_blank" rel="noopener">
						使っているソフトウェアのライセンス
					</a>
				</p>
			</div>
		</Overlay>
	);
}
