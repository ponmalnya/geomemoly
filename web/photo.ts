/**
 * 写真まわり（ブラウザの中だけで完結する。旧フロントの photo.js を TypeScript にしたもの）
 *
 *   readExif(file)      … JPEG の EXIF から GPS（緯度経度）と撮影日時（DateTimeOriginal）を読む
 *   toUploadImage(file) … canvas に描き直して JPEG にする（= EXIF などのメタデータは全部落ちる）。
 *                          長い辺 1600px まで縮め、2MB 以下になるまで画質・大きさを下げる
 *
 * EXIF は必ず消してから送る（HANDOFF §5-6 の必須事項）。サーバーも EXIF 付きは 400 で弾く。
 * 撮影日時はタイムゾーンなしの現地時刻なので、変換せずにそのまま使う
 * （OffsetTimeOriginal があっても使わない。#18 の仮決め：visit_time は現地の時計の時刻）
 */

export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024; // サーバーの THUMBNAIL_MAX_BYTES と同じ
const MAX_SIDE = 1600;

export type Exif = {
	gps: { lat: number; lng: number } | null;
	taken: { date: string; time: string } | null; // "YYYY-MM-DD" / "HH:MM"
};

const ascii = (v: DataView, start: number, len: number) => {
	let s = "";
	for (let i = 0; i < len; i++) s += String.fromCharCode(v.getUint8(start + i));
	return s;
};

// JPEG 以外（PNG・HEIC など）や、EXIF が壊れているときは両方 null
export async function readExif(file: Blob): Promise<Exif> {
	const none: Exif = { gps: null, taken: null };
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

type Entry = { type: number; count: number; at: number };

// EXIF の中身は TIFF の形：先頭にバイト順（II = リトルエンディアン / MM = ビッグ）、そのあと IFD（タグの表）
function parseTiff(v: DataView, t: number): Exif {
	const le = v.getUint16(t) === 0x4949;
	const u16 = (o: number) => v.getUint16(t + o, le);
	const u32 = (o: number) => v.getUint32(t + o, le);

	// IFD：[個数 2][エントリ 12 バイト × 個数]。エントリは [タグ 2][型 2][個数 4][値か、値の場所 4]
	const readIfd = (off: number) => {
		const tags = new Map<number, Entry>();
		const n = u16(off);
		for (let k = 0; k < n; k++) {
			const e = off + 2 + k * 12;
			tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
		}
		return tags;
	};
	// 文字列（型 2）。4 バイト以下ならエントリの中、長ければ別の場所にある
	const str = (entry?: Entry) => {
		if (!entry || entry.type !== 2) return null;
		const at = entry.count <= 4 ? entry.at : u32(entry.at);
		return ascii(v, t + at, entry.count).replace(/\0+$/, "");
	};
	// 有理数（型 5）の配列。[分子 4][分母 4] の繰り返し
	const rationals = (entry?: Entry) => {
		if (!entry || entry.type !== 5) return null;
		const at = u32(entry.at);
		return Array.from({ length: entry.count }, (_, k) => u32(at + k * 8) / u32(at + k * 8 + 4));
	};

	const ifd0 = readIfd(u32(4));

	let gps: Exif["gps"] = null;
	const gpsPtr = ifd0.get(0x8825);
	if (gpsPtr) {
		const g = readIfd(u32(gpsPtr.at));
		const dms = (entry?: Entry) => {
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

	let taken: Exif["taken"] = null;
	const exifPtr = ifd0.get(0x8769);
	if (exifPtr) {
		const exif = readIfd(u32(exifPtr.at));
		// DateTimeOriginal（0x9003）："2026:11:01 09:05:30"（秒は捨てる。visit_time は分まで）
		const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(str(exif.get(0x9003)) ?? "");
		if (m && m[1] !== "0000") taken = { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
	}
	return { gps, taken };
}

/**
 * canvas で描き直した JPEG（Blob）を返す。EXIF・位置情報は入らない。
 * 縦横の向きは、ブラウザが <img> を描くときに EXIF の向きを反映してくれるので、それをそのまま描く。
 * ブラウザが読めない HEIC（Chrome など）は、先に端末の中で JPEG にしてから同じように描き直す（heicToJpeg）
 */
export async function toUploadImage(file: Blob): Promise<Blob> {
	const img = await decodeImage(file).catch(async () => {
		const jpeg = await heicToJpeg(file);
		if (!jpeg) throw new Error("この画像は読み込めません（JPEG・PNG・WebP・HEIC を選んでください）");
		return decodeImage(jpeg).catch(() => {
			throw new HeicError();
		});
	});
	try {
		let scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
		for (let round = 0; round < 6; round++) {
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
			canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
			canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
			for (const quality of [0.85, 0.7, 0.55]) {
				const drawn = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
				// iPhone（WebKit）は canvas の JPEG にも EXIF を付けるので、送る前に取り除く（サーバーは EXIF 付きを 400 で弾く）
				const blob = drawn && (await stripJpegExif(drawn));
				if (blob && blob.size <= UPLOAD_MAX_BYTES) return blob;
			}
			scale *= 0.75; // それでも大きければ縮める
		}
		throw new Error("画像を 2MB 以下にできませんでした");
	} finally {
		URL.revokeObjectURL(img.src);
	}
}

/**
 * JPEG から EXIF の入った APP1（"Exif\0\0"）を全部取り除いた Blob を返す。なければそのまま返す。
 * canvas で描き直したあとの JPEG に使う（元の写真の撮影日時・場所は、描き直す前に readExif で読んでいる）。
 * サーバーの jpegHasExif（src/image.ts）と同じ歩き方をする：画像データ（SOS）の前までのセグメントだけを見る
 * （本人の判断：EXIF は端末で取り除く。サーバーの「EXIF 付きは弾く」はそのまま）
 */
export async function stripJpegExif(jpeg: Blob): Promise<Blob> {
	const b = new Uint8Array(await jpeg.arrayBuffer());
	if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return jpeg; // JPEG ではない
	const keep: Uint8Array[] = [b.subarray(0, 2)];
	let removed = false;
	let i = 2;
	while (i + 4 <= b.length) {
		if (b[i] !== 0xff) break; // 壊れている。ここから先はそのまま残す
		const marker = b[i + 1];
		if (marker === 0xff) {
			keep.push(b.subarray(i, i + 1)); // 詰め物の 0xFF
			i++;
			continue;
		}
		if (marker === 0xda || marker === 0xd9) break; // SOS / EOI：ここから先は画像データ
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			keep.push(b.subarray(i, i + 2)); // 長さのないマーカー
			i += 2;
			continue;
		}
		const end = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
		const isExif = marker === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 10)) === "Exif\0\0";
		if (isExif) removed = true;
		else keep.push(b.subarray(i, end));
		i = end;
	}
	if (!removed) return jpeg;
	keep.push(b.subarray(i));
	return new Blob(keep as BlobPart[], { type: "image/jpeg" });
}

// <img> に読ませる。読めなければ reject（URL はここで片付ける）。読めたら URL は呼んだ側で片付ける
async function decodeImage(blob: Blob): Promise<HTMLImageElement> {
	const img = new Image();
	img.src = URL.createObjectURL(blob);
	try {
		await img.decode();
		return img;
	} catch (err) {
		URL.revokeObjectURL(img.src);
		throw err;
	}
}

/**
 * HEIC なら JPEG にして返す。HEIC でなければ null。
 * heic-to（LGPL-3.0、本人の判断：更新が続いているから）は大きい（約 3MB）ので、HEIC を選んだときだけ読み込む（別のファイルになる）。
 * heic-to は改造せずに使う（LGPL）。CSP の 'unsafe-eval' がいらない "heic-to/csp" の方を使う。
 * ここで出る JPEG もこのあと canvas で描き直すので、EXIF・位置情報は送らない
 */
async function heicToJpeg(file: Blob): Promise<Blob | null> {
	const { heicTo, isHeic } = await import("heic-to/csp");
	if (!(await isHeic(new File([file], "photo")))) return null;
	try {
		return await heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
	} catch {
		throw new HeicError();
	}
}

/**
 * HEIC だと分かったのに JPEG にできなかった。画面ではトーストではなく、サムネの枠の中に出す（本人の判断）
 */
export class HeicError extends Error {
	constructor() {
		super("HEIC の写真を読み込めませんでした。JPEG にしてから選んでください");
		this.name = "HeicError";
	}
}

/**
 * 撮影日時を、行った日・時刻の欄に入れる（本人の判断：欄が空なら自動で入れる。入力済みは上書きしない）。
 *   - 日付が空 → 撮影日を入れる
 *   - 時刻が空 → 日付が空だった、または撮影日と同じ日のときだけ撮影時刻を入れる
 *     （別の日付が入っているのに、違う日に撮った写真の時刻だけ入るのを防ぐ）
 */
export function fillVisitFromPhoto(current: { date: string; time: string }, taken: Exif["taken"]) {
	if (!taken) return current;
	const date = current.date || taken.date;
	const time = current.time || (!current.date || current.date === taken.date ? taken.time : "");
	return { date, time };
}
