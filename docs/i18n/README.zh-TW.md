<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**在同一款桌面應用程式裡與不同的 AI 模型對話、串連筆記、撰寫報告。**

將對話和 PDF 或表格並排開啟。你可以邊讀邊核對來源、儲存相關段落，再把筆記整理成 Markdown 報告，隨時從剛才讀到的地方繼續。

[觀看 53 秒示範影片](https://martyn-ai.com/) · [下載影片](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub 發行版本](https://github.com/Eldergenix/Martyn/releases/latest)

![專案對話、CSV 表格和任務清單並排顯示](../assets/martyn/tour-panels.png)

## 下載 Martyn

| 電腦 | 下載 |
| --- | --- |
| 搭載 Apple 晶片（M 系列）的 Mac | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| 搭載 Intel 處理器的 Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [安裝程式](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

在 Mac 上，打開磁碟映像檔，將 Martyn 拖到「應用程式」檔案夾。在 Windows 上，執行安裝程式。在 Linux 上，安裝 Debian 套件，或是將 AppImage 檔案設為可執行後再開啟。

**安裝前須知**

Martyn 0.18.5 的兩個 Mac 版本均已使用 Developer ID 簽署，並通過 Apple 公證。Windows 安裝程式未經簽署，系統可能會顯示警告。[核對 SHA-256 校驗碼](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)。

## 建立第一個專案

1. Martyn 預設使用系統語言。如要切換語言，請開啟 **設定 → 語言**。部分面板仍以英文顯示。
2. 開啟 **設定 → 供應商**。你可以連接已登入的 Claude Code 或 OpenAI Codex CLI，也可以使用自己的 API 金鑰。支援 OpenRouter、Hugging Face、NVIDIA、Vercel AI Gateway、Cloudflare AI Gateway、LiteLLM，以及與 OpenAI 相容的端點。可用模型和價格依你的帳號而定。
3. 選取 **新增專案**，為專案命名。在 **知識庫** 匯入 Markdown 檔案、Obsidian 儲存庫或 GitHub 公開儲存庫。你可以在關聯圖中循著連結瀏覽相關筆記。
4. 開啟 **新增聊天**，選取模型，輸入 `@` 插入段落。試著問「哪些觀察結果支持這項結論？請引用表格中相關的資料列，並標出缺漏的資料。」

## 研究與寫作

- **文獻搜尋** — 透過 Crossref 和 OpenAlex 查找論文。將摘錄加入草稿前，先核對來源。
- **模型比較** — 使用 LLM Council（評議團）比較各模型的回答，查看彙整結果。向多個模型送出的請求可能會分別計費。
- **文件** — 閱讀 PDF 和 DOCX 檔案，篩選 CSV 和 TSV 表格中的資料，並在聊天旁查看任務。你可以分割面板，或將分頁移至獨立視窗。
- **報告** — 編輯 Markdown 草稿、儲存不同版本並匯出副本。你也可以搜尋聊天紀錄，或還原已封存的聊天。
- **擴充功能** — 輸入 `/` 查看指令。你可以新增 Markdown 技能、寫作外掛程式，以及 MCP 連接器提供的文字資源。

![對話旁顯示 Markdown 摘要及其已儲存的版本](../assets/martyn/tour-brief.png)

## 鍵盤快速鍵

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 新增聊天 | `⌘ N` | `Ctrl N` |
| 搜尋 | `⌘ K` | `Ctrl K` |
| 設定 | `⌘ ,` | `Ctrl ,` |
| 停止回應 | `Esc` | `Esc` |

## 隱私權與功能範圍

筆記、聊天和報告都儲存在本機的使用者設定檔中。即使沒有模型服務帳號，也能編輯筆記和報告。應用程式未隨附 API 金鑰。遠端模型可能會收到最近的訊息、專案記憶、附件和選取的段落。存取目錄、搜尋文獻和使用遠端連接器也需要網路連線。

你可以在設定中核准在沙箱內進行統計運算。

每個下載版本都包含 ARTEX 滲透測試、NotHoly 研究與偵察工具、Hinoki、Abliteration 和 Lysios 供應商、一鍵 OBLITERATUS、雲端沙箱和桌面控制。每個沙箱、桌面工作階段、連接埠掃描、檔案上傳和 ARTEX 設定都會先徵求你的同意。只測試你擁有或已獲授權測試的系統。

[英文原版指南](../../README.md) · [回報安全性問題](../../SECURITY.md) · [專案聲明](../../NOTICE.md)
