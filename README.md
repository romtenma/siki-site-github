# GitHub Issues サイトプラグイン（Siki）

Siki で [GitHub](https://github.com/) のリポジトリの Issue を閲覧するためのサイトプラグインです。閲覧専用で、書き込みはできません。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが行うのは、api.github.com の公開 API の取得だけです。ファイル操作、子プロセスの起動、api.github.com 以外への通信はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「GitHub Issues」を導入します。

以前の Siki に内蔵されていた GitHub の対応は、このプラグインに置き換わりました。内蔵の対応で保存したログは、このプラグインでもそのまま読めます。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://github.com/<owner>/<repo>/issues` | リポジトリの Issue の一覧（板 `<owner>.<repo>`） |
| `https://github.com/<owner>/<repo>/issues/<番号>` | Issue（スレッド） |

## 動作

- 1 番のレスが Issue の本文、2 番以降がコメントです。
- 一覧は API が返す最新の 100 件で、プルリクエストも含みます。
- コメントは 100 件ずつ取得します。更新では、まだ保存していないコメントを含むページから取得し、新しいコメントがなければ取得しません。5000 件を超えるコメントは読みません。
- 本文は GitHub の Markdown をそのまま表示します（改行だけを `<br>` にします）。
- トークンを使わずに取得するため、GitHub の制限（IP アドレスごとに 1 時間 60 回）を受けます。制限に達したときは、解除される時刻をエラーに表示します。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。手で書いた小さな JSON を使い、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/github-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。プラグインが SDK から使うのは型だけで、`dist/index.js` には `src/index.ts` のコードだけが入ります。

## ライセンス

MIT
