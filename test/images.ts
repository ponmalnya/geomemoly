// テスト用の小さな画像のバイト列（中身の画素は正しくなくてよい。形式と EXIF の判定に使うヘッダー部分だけ本物の形）

const bytes = (...parts: (number[] | string)[]) =>
	new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((ch) => ch.charCodeAt(0)) : p)));

const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

const jfif = [0xff, 0xe0, ...be16(16), ...bytes("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0];
const exifSeg = (() => {
	const payload = bytes("Exif\0\0", "MM\0*", [0, 0, 0, 8]);
	return [0xff, 0xe1, ...be16(payload.length + 2), ...payload];
})();
const xmpSeg = (() => {
	const payload = bytes("http://ns.adobe.com/xap/1.0/\0<x/>");
	return [0xff, 0xe1, ...be16(payload.length + 2), ...payload];
})();
const sos = [0xff, 0xda, ...be16(8), 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0x56, 0xff, 0xd9];

export const JPEG = bytes([0xff, 0xd8], jfif, sos);
export const JPEG_WITH_EXIF = bytes([0xff, 0xd8], jfif, exifSeg, sos);
export const JPEG_WITH_XMP_ONLY = bytes([0xff, 0xd8], jfif, xmpSeg, sos);
// 画像データの中に "Exif" という並びが偶然あっても EXIF 扱いしない
export const JPEG_EXIF_IN_DATA = bytes([0xff, 0xd8], jfif, [0xff, 0xda, ...be16(8), 1, 1, 0, 0, 0x3f, 0], [0xff, 0xe1], "Exif\0\0", [0xff, 0xd9]);

const chunk = (type: string, data: number[]) => [...be32(data.length), ...bytes(type), ...data, 0, 0, 0, 0];
const pngSig = [0x89, ...bytes("PNG\r\n\x1a\n")];
const ihdr = chunk("IHDR", [...be32(1), ...be32(1), 8, 6, 0, 0, 0]);
export const PNG = bytes(pngSig, ihdr, chunk("IDAT", [0x78, 0x9c]), chunk("IEND", []));
export const PNG_WITH_EXIF = bytes(pngSig, ihdr, chunk("eXIf", [...bytes("MM\0*"), 0, 0, 0, 8]), chunk("IDAT", [0]), chunk("IEND", []));

const webp = (...chunks: number[][]) => {
	const body = [...bytes("WEBP"), ...chunks.flat()];
	return bytes("RIFF", le32(body.length), body);
};
const riffChunk = (type: string, data: number[]) => [...bytes(type), ...le32(data.length), ...data, ...(data.length % 2 ? [0] : [])];
export const WEBP = webp(riffChunk("VP8 ", [1, 2, 3]));
export const WEBP_WITH_EXIF = webp(riffChunk("VP8X", [8, 0, 0, 0, 0, 0, 0, 0, 0, 0]), riffChunk("VP8 ", [1, 2, 3]), riffChunk("EXIF", [...bytes("MM\0*")]));

export const GIF = bytes("GIF89a", [1, 0, 1, 0, 0, 0, 0]);
