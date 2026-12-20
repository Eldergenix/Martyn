<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
**简体中文** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**在同一款桌面应用中与不同的 AI 模型对话、关联笔记、撰写报告。**

把对话和 PDF 或表格并排打开。你可以边读边核对来源、保存相关段落，再把笔记整理成 Markdown 报告，随时从刚才读到的地方继续。

[观看 53 秒演示](https://martyn-ai.com/) · [下载视频](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub 发布页](https://github.com/Eldergenix/Martyn/releases/latest)

![项目对话、CSV 表格和任务列表并排显示](../assets/martyn/tour-panels.png)

## 下载 Martyn

| 电脑 | 下载 |
| --- | --- |
| 搭载 Apple 芯片（M 系列）的 Mac | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| 搭载 Intel 处理器的 Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [安装程序](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

在 Mac 上，打开磁盘映像，将 Martyn 拖入“应用程序”文件夹。在 Windows 上，运行安装程序。在 Linux 上，安装 Debian 软件包，或为 AppImage 文件添加执行权限后打开它。

**安装前须知**

Martyn 0.18.8 的两个 Mac 版本均已使用 Developer ID 签名并通过 Apple 公证。Windows 安装程序未签名，系统可能会显示警告。[核对 SHA-256 校验和](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)。

## 创建第一个项目

1. Martyn 默认使用系统语言。要切换语言，请打开 **设置 → 语言**。部分面板仍以英语显示。
2. 打开 **设置 → 提供方**。可以连接已登录的 Claude Code 或 OpenAI Codex CLI，也可以使用自己的 API 密钥。支持 OpenRouter、Hugging Face、NVIDIA、Vercel AI Gateway、Cloudflare AI Gateway、LiteLLM 以及兼容 OpenAI 的端点。可用模型和价格取决于你的账号。
3. 选择 **新建项目**，为项目命名。在 **知识库** 中导入 Markdown 文件、Obsidian 仓库或 GitHub 公开仓库。你可以在关系图中沿着链接浏览相关笔记。
4. 打开 **新建聊天**，选择模型，输入 `@` 插入段落。试着问“哪些观察结果支持这一结论？请引用表格中的相关行，并标出缺失的数据。”

## 研究与写作

- **文献检索** — 通过 Crossref 和 OpenAlex 查找论文。将摘录加入草稿前，先核对来源。
- **模型对比** — 使用 LLM Council（评审团）比较各个模型的回答，查看综合结果。向多个模型发出的请求可能会分别计费。
- **文档** — 阅读 PDF 和 DOCX 文件，筛选 CSV 和 TSV 表格中的数据，在聊天旁查看任务。你可以拆分面板，也可以把标签页移到独立窗口。
- **报告** — 编辑 Markdown 草稿，保存不同版本，导出副本。你也可以搜索聊天记录或恢复已归档的聊天。
- **扩展** — 输入 `/` 查看命令。你可以添加 Markdown 技能、写作插件以及 MCP 连接器提供的文本资源。

![对话旁显示 Markdown 简报及其已保存的版本](../assets/martyn/tour-brief.png)

## 键盘快捷键

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 新建聊天 | `⌘ N` | `Ctrl N` |
| 搜索 | `⌘ K` | `Ctrl K` |
| 设置 | `⌘ ,` | `Ctrl ,` |
| 停止回复 | `Esc` | `Esc` |

## 隐私与功能范围

笔记、聊天和报告保存在本机的用户配置文件中。即使没有模型服务账号，也可以编辑笔记和报告。应用不附带 API 密钥。远程模型可能会收到最近的消息、项目记忆、附件和选中的段落。访问目录、检索文献和使用远程连接器也需要联网。

你可以在设置中批准在沙箱内进行统计计算。

每个下载版本都包含 ARTEX 渗透测试、NotHoly 研究与侦察工具、Hinoki、Abliteration 和 Lysios 提供方、一键 OBLITERATUS、云沙箱和桌面控制。每个沙箱、桌面会话、端口扫描、文件上传和 ARTEX 设置都会先征求你的批准。只测试你拥有或已获授权测试的系统。

[英文原版指南](../../README.md) · [报告安全问题](../../SECURITY.md) · [项目声明](../../NOTICE.md)
