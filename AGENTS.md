# AGENTS.md

ブラウザーの中だけで動く動画エディター。構成と使い方は `README.md` にある。

## 確かめるコマンド

- `npm run build`：型の検査と本番用のビルド
- `npm run lint`：oxlint
- `npm run lint:ui`：Plain UI の決まりの検査
- `npm test`：タイムラインの編集の処理の単体テスト
- `npm run e2e`：Google Chrome を操作するテスト。書き出した MP4 のフレームの順番と音声まで確かめる

## 守ること

- 動画のデータを外部へ送る処理を足さない。編集の内容を永続化しない
- 書き出しの処理（`src/lib/exporter.ts`）や画面を変えたら、`npm run e2e` を実行する

## Plain UI

画面は、Plain UI（`@knk1313/plain-ui`）の決まりに従って作る。決まりのドキュメントは `node_modules/@knk1313/plain-ui/docs/` にある。

### 画面を作る前に読む

- `design.md`：原則と、ドキュメントの一覧
- `components.md`：部品の一覧と使い分け、共通のprops。使う部品の決まりは `components/<部品>.md` にある
- 作る画面に関わるドキュメント（色は `color.md`、余白は `spacing.md`、画面の骨格は `layout.md`、画面に出す日本語は `writing.md`）

### 守ること

- 部品は `@knk1313/plain-ui/components` から、アイコンは `@knk1313/plain-ui/icons` から読み込む
- 部品の見た目は `variant` と `size` のpropsで選ぶ。`className` には、外側の配置だけを渡す
- 色は、トークンのクラス（`bg-card`、`text-danger-text` など）だけを使う。`gray-200` のようなTailwindの生カラーパレットや、`dark:` のクラスを書かない。タイムラインのように自前で描く部分は、`src/styles.css` で `var(--color-*)` のトークンだけを使う
- 各ドキュメントの「禁止事項」に書かれた作り方をしない
- `node_modules` の中のドキュメントを書き換えない。決まりに合わない作り方が要るときは、作る前に人間に確かめる

### 確かめること

- `npm run lint:ui` を実行し、出た決まりの名前のドキュメントを読んで直す。例外が要るときは、理由を付けた `// lint-ignore <決まりの名前> <理由>` を書く前に人間に確かめる
- `npm run build` と `npm run lint` を実行し、結果を返答に書く
- 画面を開き、キーボードでも操作する
