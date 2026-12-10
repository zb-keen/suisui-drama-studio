# 🎬 Suisui Drama Studio（穗穗短剧工坊）

AI ショートドラマ制作スタジオ：小説・アイデア → 脚本リライト → キャラクター/シーン/小道具抽出 → 参考画像 → 絵コンテ分解 → 画像/動画生成 → 音声 → FFmpeg で完成。

オープンソースの AI ドラマツールをベースに、**アセットロック、シリーズバイブル、音声システム、品質検査＋バッチ編成**の 4 層を補強し、モデルは阿里云百炼（Bailian）に統一（1 つの API Key でテキスト/画像/動画/音声）。

- クイックスタート：`cd backend && npm install && npm run dev`（5680）／`cd frontend && npm install && npm run dev`（3014）
- 初回設定：設定ページの「Bailian クイック設定」に Bailian API Key を貼るだけで 4 ライン一括設定。
- 設計と機能マップ：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)
- ライセンス：**CC BY-NC-SA 4.0**（非商用。商用は上流著作者の書面許可が必要）。出典は [NOTICE.md](NOTICE.md) を参照。
