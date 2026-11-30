// @ts-check
import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * ESLint の設定。Worker（src/）・テスト（test/）・画面（web/）を 1 つの設定で見る。
 *   - typescript-eslint は recommended だけ（型情報を使う type-checked / strict は入れない）
 *   - 画面（web/）だけ React Hooks のルール（recommended。React Compiler 向けのルールも入っている）
 *   - 最後に eslint-config-prettier。Prettier とぶつかる書式のルールを切る
 */
export default defineConfig(
	// .claude/ は Claude Code の作業用（worktree にリポジトリの写しが入る）なので見ない
	globalIgnores(["**/dist/", ".wrangler/", "**/node_modules/", "worker-configuration.d.ts", ".claude/"]),
	eslint.configs.recommended,
	tseslint.configs.recommended,
	{
		rules: {
			// 全角空白は日本語の文言・コメント・正規表現でわざと使っている（「札幌市　中央区」など）。
			// 文字列・テンプレート・JSX の文言・コメント・正規表現の中は見ない（コードの中に紛れたものだけ見る）
			"no-irregular-whitespace": ["error", { skipStrings: true, skipTemplates: true, skipJSXText: true, skipComments: true, skipRegExps: true }],
			// 使わない引数は _ で始める（Worker の scheduled(controller, env, _ctx) など、形を合わせるために受けるもの）。
			// オブジェクトから 1 つ抜いて残りを使う（{ [id]: _, ...rest }）ときの抜いた方も見ない
			"@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
		},
	},
	{
		files: ["web/**/*.{ts,tsx}"],
		extends: [reactHooks.configs.flat.recommended],
	},
	eslintConfigPrettier,
);
