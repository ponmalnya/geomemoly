import { describe, expect, it } from "vitest";
import { detectImageType, hasExif } from "../src/image";
import * as img from "./images";

describe("画像の形式と EXIF の判定", () => {
	it.each([
		["JPEG", img.JPEG, "image/jpeg", false],
		["JPEG + EXIF", img.JPEG_WITH_EXIF, "image/jpeg", true],
		["JPEG + XMP だけ", img.JPEG_WITH_XMP_ONLY, "image/jpeg", false],
		["JPEG（画像データ中に Exif の並び）", img.JPEG_EXIF_IN_DATA, "image/jpeg", false],
		["PNG", img.PNG, "image/png", false],
		["PNG + eXIf", img.PNG_WITH_EXIF, "image/png", true],
		["WebP", img.WEBP, "image/webp", false],
		["WebP + EXIF", img.WEBP_WITH_EXIF, "image/webp", true],
	])("%s", (_, bytes, mime, exif) => {
		const type = detectImageType(bytes);
		expect(type?.mime).toBe(mime);
		expect(hasExif(bytes, type!)).toBe(exif);
	});

	it("GIF や空のデータは対応外", () => {
		expect(detectImageType(img.GIF)).toBeNull();
		expect(detectImageType(new Uint8Array())).toBeNull();
	});
});
