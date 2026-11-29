/**
 * サムネ画像のチェック（形式の判定・EXIF が残っていないか）。
 *
 * 形式は Content-Type ではなく先頭のバイト（マジックナンバー）で決める（ヘッダーは何とでも書けるため）。
 *
 * EXIF（GPS など）は「必ず消してからアップロードする」（HANDOFF §5-6、必須事項）。
 * 消すのはフロント（canvas で描き直す）の役目だが、消し忘れた画像が R2 に入ると
 * あとから全部処理し直すことになるので、サーバー側でも EXIF が入っていたら受け付けない。
 * ここでは EXIF のかたまり（JPEG の APP1 "Exif"、PNG の eXIf チャンク、WebP の EXIF チャンク）が
 * あるかどうかだけ見る。XMP など他のメタデータは見ていない。
 */

export type ImageType = { mime: "image/jpeg" | "image/png" | "image/webp"; ext: "jpg" | "png" | "webp" };

const JPEG: ImageType = { mime: "image/jpeg", ext: "jpg" };
const PNG: ImageType = { mime: "image/png", ext: "png" };
const WEBP: ImageType = { mime: "image/webp", ext: "webp" };

const ascii = (b: Uint8Array, start: number, len: number) => String.fromCharCode(...b.subarray(start, start + len));

export function detectImageType(b: Uint8Array): ImageType | null {
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return JPEG;
	if (b.length >= 8 && ascii(b, 0, 8) === "\x89PNG\r\n\x1a\n") return PNG;
	if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return WEBP;
	return null;
}

// JPEG：SOI のあとのセグメントを順に見る。APP1 で中身が "Exif\0\0" なら EXIF あり。SOS（画像データ）まで来たら終わり
function jpegHasExif(b: Uint8Array): boolean {
	let i = 2;
	while (i + 4 <= b.length) {
		if (b[i] !== 0xff) return false; // 壊れている。ここから先は読まない
		const marker = b[i + 1];
		if (marker === 0xff) {
			i++; // 詰め物の 0xFF
			continue;
		}
		if (marker === 0xda || marker === 0xd9) return false; // SOS / EOI
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			i += 2; // 長さのないマーカー
			continue;
		}
		const len = (b[i + 2] << 8) | b[i + 3];
		if (marker === 0xe1 && ascii(b, i + 4, 6) === "Exif\0\0") return true;
		i += 2 + len;
	}
	return false;
}

// PNG：シグネチャのあとは [長さ 4][種類 4][データ][CRC 4] の繰り返し
function pngHasExif(b: Uint8Array): boolean {
	let i = 8;
	while (i + 8 <= b.length) {
		const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
		const type = ascii(b, i + 4, 4);
		if (type === "eXIf") return true;
		if (type === "IEND") return false;
		i += 12 + len;
	}
	return false;
}

// WebP：RIFF ヘッダー 12 バイトのあとは [種類 4][長さ 4（リトルエンディアン）][データ（偶数に詰める）]
function webpHasExif(b: Uint8Array): boolean {
	let i = 12;
	while (i + 8 <= b.length) {
		const type = ascii(b, i, 4);
		const len = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0;
		if (type === "EXIF") return true;
		i += 8 + len + (len % 2);
	}
	return false;
}

export function hasExif(b: Uint8Array, type: ImageType): boolean {
	switch (type.ext) {
		case "jpg":
			return jpegHasExif(b);
		case "png":
			return pngHasExif(b);
		case "webp":
			return webpHasExif(b);
	}
}
