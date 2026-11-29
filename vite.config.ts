import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * 画面（web/）と API（src/index.ts の Worker）を 1 つの vite で動かす。
 *   npm run dev    … vite dev。Worker は Cloudflare の Vite プラグインが workerd（本番と同じランタイム）で動かす。
 *                    D1 / R2 はローカルのシミュレーション（.wrangler/state。wrangler dev と同じ場所）
 *   npm run build  … dist/client（画面）と dist/geomemoly（Worker と、それ用の wrangler.json）を作る
 *   npm run deploy … build してから wrangler deploy（dist/geomemoly/wrangler.json を読む）
 *
 * テスト（vitest）は vitest.config.mts を使うので、この設定は読まない
 */
export default defineConfig({
	plugins: [react(), cloudflare()],
	build: {
		// 地図（Leaflet）の分だけ大きくなるので、警告の閾値を少し上げる
		chunkSizeWarningLimit: 800,
	},
});
