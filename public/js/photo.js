/**
 * 写真まわり（ブラウザの中だけで完結する）
 *
 *   readExif(file)     … JPEG の EXIF から GPS（緯度経度）と撮影日時（DateTimeOriginal）を読む。
 *                         場所と日時の「候補」に使うだけで、確定はユーザーが入力画面で押してから
 *   toUploadImage(file)… canvas に描き直して JPEG にする（= EXIF などのメタデータは全部落ちる）。
 *                         長い辺 1600px まで縮め、2MB 以下になるまで画質・大きさを下げる
 *
 * EXIF は必ず消してから送る（HANDOFF §5-6 の必須事項）。サーバーも EXIF 付きは 400 で弾く。
 * 撮影日時はタイムゾーンなしの現地時刻なので、変換せずにそのまま訪問日・時刻の候補にする
 * （OffsetTimeOriginal があっても使わない。#18 の仮決め：visit_time は現地の時計の時刻）
 */

export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024; // サーバーの THUMBNAIL_MAX_BYTES と同じ
const MAX_SIDE = 1600;

const ascii = (v, start, len) => {
	let s = "";
	for (let i = 0; i < len; i++) s += String.fromCharCode(v.getUint8(start + i));
	return s;
};

/**
 * → { gps: { lat, lng } | null, taken: { date: "YYYY-MM-DD", time: "HH:MM" } | null }
 * JPEG 以外（PNG・HEIC など）や、EXIF が壊れているときは両方 null
 */
export async function readExif(file) {
	const none = { gps: null, taken: null };
	try {
		const v = new DataView(await file.arrayBuffer());
		if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return none; // JPEG ではない
		// JPEG のセグメントを順に見て、APP1 "Exif\0\0" を探す（サーバーの src/image.ts と同じ歩き方）
		let i = 2;
		while (i + 4 <= v.byteLength) {
			if (v.getUint8(i) !== 0xff) return none;
			const marker = v.getUint8(i + 1);
			if (marker === 0xda || marker === 0xd9) return none; // 画像データ / 終わり
			const len = v.getUint16(i + 2);
			if (marker === 0xe1 && ascii(v, i + 4, 6) === "Exif\0\0") return parseTiff(v, i + 10);
			i += 2 + len;
		}
		return none;
	} catch {
		return none; // 範囲外を読んだ（壊れた EXIF）など
	}
}

// EXIF の中身は TIFF の形：先頭にバイト順（II = リトルエンディアン / MM = ビッグ）、そのあと IFD（タグの表）
function parseTiff(v, t) {
	const le = v.getUint16(t) === 0x4949;
	const u16 = (o) => v.getUint16(t + o, le);
	const u32 = (o) => v.getUint32(t + o, le);

	// IFD：[個数 2][エントリ 12 バイト × 個数]。エントリは [タグ 2][型 2][個数 4][値か、値の場所 4]
	const readIfd = (off) => {
		const tags = new Map();
		const n = u16(off);
		for (let k = 0; k < n; k++) {
			const e = off + 2 + k * 12;
			tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
		}
		return tags;
	};
	// 文字列（型 2）。4 バイト以下ならエントリの中、長ければ別の場所にある
	const str = (entry) => {
		if (!entry || entry.type !== 2) return null;
		const at = entry.count <= 4 ? entry.at : u32(entry.at);
		return ascii(v, t + at, entry.count).replace(/\0+$/, "");
	};
	// 有理数（型 5）の配列。[分子 4][分母 4] の繰り返し
	const rationals = (entry) => {
		if (!entry || entry.type !== 5) return null;
		const at = u32(entry.at);
		return Array.from({ length: entry.count }, (_, k) => u32(at + k * 8) / u32(at + k * 8 + 4));
	};

	const ifd0 = readIfd(u32(4));

	let gps = null;
	if (ifd0.has(0x8825)) {
		const g = readIfd(u32(ifd0.get(0x8825).at));
		const dms = (entry) => {
			const r = rationals(entry);
			return r && r.length === 3 ? r[0] + r[1] / 60 + r[2] / 3600 : null;
		};
		const lat = dms(g.get(2));
		const lng = dms(g.get(4));
		if (lat !== null && lng !== null) {
			const la = str(g.get(1)) === "S" ? -lat : lat;
			const ln = str(g.get(3)) === "W" ? -lng : lng;
			// 0,0 は「GPS が取れなかった」機種があるので候補にしない
			if (Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && (la !== 0 || ln !== 0)) {
				gps = { lat: la, lng: ln };
			}
		}
	}

	let taken = null;
	if (ifd0.has(0x8769)) {
		const exif = readIfd(u32(ifd0.get(0x8769).at));
		// DateTimeOriginal（0x9003）："2026:11:01 09:05:30"（秒は捨てる。visit_time は分まで）
		const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(str(exif.get(0x9003)) ?? "");
		if (m && m[1] !== "0000") taken = { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
	}
	return { gps, taken };
}

/**
 * canvas で描き直した JPEG（Blob）を返す。EXIF・位置情報は入らない。
 * 縦横の向きは、ブラウザが <img> を描くときに EXIF の向きを反映してくれるので、それをそのまま描く
 */
export async function toUploadImage(file) {
	const url = URL.createObjectURL(file);
	try {
		const img = new Image();
		img.src = url;
		try {
			await img.decode();
		} catch {
			throw new Error("この画像は読み込めません（HEIC などは JPEG にしてから選んでください）");
		}
		let scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
		for (let round = 0; round < 6; round++) {
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
			canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
			canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
			for (const quality of [0.85, 0.7, 0.55]) {
				const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
				if (blob && blob.size <= UPLOAD_MAX_BYTES) return blob;
			}
			scale *= 0.75; // それでも大きければ縮める
		}
		throw new Error("画像を 2MB 以下にできませんでした");
	} finally {
		URL.revokeObjectURL(url);
	}
}
