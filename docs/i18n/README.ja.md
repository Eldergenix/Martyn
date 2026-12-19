<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · **日本語** · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**複数の AI モデルとのチャット、ノート同士のリンク、レポートの作成が、ひとつのデスクトップアプリでできます。**

チャットの横に PDF や表を開いておけば、読んでいる箇所を見失わずに、出典の確認や関連する段落の保存ができます。そのままノートを Markdown 形式のレポートにまとめられます。

[53 秒のデモを見る](https://martyn-ai.com/) · [動画をダウンロード](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub のリリース](https://github.com/Eldergenix/Martyn/releases/latest)

![プロジェクトの会話、CSV の表、タスク一覧を並べた画面](../assets/martyn/tour-panels.png)

## Martyn をダウンロード

| コンピュータ | ダウンロード |
| --- | --- |
| Apple シリコン（M シリーズ）搭載 Mac | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Intel プロセッサ搭載 Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [インストーラー](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Mac ではディスクイメージを開き、Martyn を「アプリケーション」フォルダにドラッグします。Windows ではインストーラーを実行します。Linux では Debian パッケージをインストールするか、AppImage に実行権限を付与してから開きます。

**インストールの前に**

Mac 版 Martyn 0.18.7 はどちらも Developer ID で署名され、Apple の公証を受けています。Windows 版のインストーラーは未署名のため、警告が表示される場合があります。[SHA-256 チェックサムを確認する](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)。

## 最初のプロジェクトを作成する

1. Martyn はシステムの言語設定に従います。別の言語を選ぶには、**設定 → 言語** を開きます。一部のパネルはまだ英語で表示されます。
2. **設定 → プロバイダ** を開きます。ログイン済みの Claude Code または OpenAI Codex CLI に接続するか、お手持ちの API キーを使います。OpenRouter、Hugging Face、NVIDIA、Vercel AI Gateway、Cloudflare AI Gateway、LiteLLM、OpenAI 互換のエンドポイントが利用できます。使えるモデルや料金はアカウントによって異なります。
3. **新規プロジェクト** を選んで名前を付けます。**ナレッジ保管庫** に Markdown ファイル、Obsidian の保管庫、または GitHub の公開リポジトリをインポートします。グラフ上のリンクをたどると、関連するノートを読めます。
4. **新規チャット** を開き、モデルを選んで `@` を入力すると、段落を挿入できます。「この結論を裏付ける観察結果はどれですか？ 表の該当する行を引用し、データが欠けている箇所を示してください」と聞いてみましょう。

## 調査と執筆

- **文献検索** — Crossref や OpenAlex で論文を探せます。抜粋を下書きに加える前に、出典を確認しましょう。
- **モデルの比較** — LLM Council（カウンシル）で各モデルの回答を比較し、それらをまとめた回答を確認できます。複数のモデルにリクエストを送ると、個別に料金が発生する場合があります。
- **ドキュメント** — PDF や DOCX ファイルを読み、CSV や TSV の表を絞り込みながら、チャットの横にタスクを表示できます。パネルを分割したり、タブを別のウィンドウに移したりすることもできます。
- **レポート** — Markdown の下書きを編集し、バージョンごとに保存して、コピーをエクスポートできます。チャット履歴の検索や、アーカイブ済みのチャットの復元もできます。
- **拡張機能** — `/` を入力するとコマンドが表示されます。Markdown で書かれたスキル、執筆用プラグイン、MCP コネクタが提供するテキストリソースを追加できます。

![会話の横に Markdown の概要資料と保存済みのバージョンを表示した画面](../assets/martyn/tour-brief.png)

## キーボードショートカット

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 新規チャット | `⌘ N` | `Ctrl N` |
| 検索 | `⌘ K` | `Ctrl K` |
| 設定 | `⌘ ,` | `Ctrl ,` |
| 応答を停止 | `Esc` | `Esc` |

## プライバシーと利用範囲

ノート、チャット、レポートは、お使いのコンピュータのユーザープロファイルに保存されます。モデル提供サービスのアカウントがなくても、ノートやレポートを編集できます。アプリに API キーは付属しません。リモートモデルに、直近のメッセージ、プロジェクトのメモリ、添付ファイル、選択した段落が送信される場合があります。カタログの閲覧、文献検索、リモートコネクタの利用にもネットワーク接続が必要です。

設定画面でサンドボックスでの統計計算を承認できます。

すべてのダウンロードに、ARTEX によるペネトレーションテスト、NotHoly の調査・偵察ツール、Hinoki・Abliteration・Lysios の各プロバイダ、ワンクリックの OBLITERATUS、クラウドサンドボックス、デスクトップ操作が含まれます。サンドボックス、デスクトップセッション、ポートスキャン、ファイルのアップロード、ARTEX のセットアップは、いずれも実行前に承認を求めます。テストするのは、自分が所有するシステムか、テストの許可を得たシステムだけにしてください。

[英語版ガイド（原文）](../../README.md) · [セキュリティ上の問題を報告](../../SECURITY.md) · [プロジェクトの告知事項](../../NOTICE.md)
