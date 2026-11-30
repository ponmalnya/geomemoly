import { api, groupPath } from "../api/client";
import type { PinDetail } from "../api/types";

/**
 * サムネを送ってから、詳細を取り直して返す（thumbnail_url が新しくなるので）。
 * blob は toUploadImage（web/photo.ts）で描き直したもの（EXIF・位置情報は消えている）を渡す。
 * ピンの登録・編集の画面と、詳細パネルの「サムネイルを追加」の両方から使う
 */
export async function uploadThumbnail(groupId: string, pinId: string, blob: Blob): Promise<PinDetail> {
	await api("PUT", groupPath(groupId, "pins", pinId, "thumbnail"), blob);
	return api<PinDetail>("GET", groupPath(groupId, "pins", pinId));
}
