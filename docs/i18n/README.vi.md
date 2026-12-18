<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · **Tiếng Việt**

</div>

**Trò chuyện với nhiều mô hình AI, liên kết ghi chú và viết báo cáo trong cùng một ứng dụng máy tính.**

Mở cuộc trò chuyện bên cạnh tệp PDF hoặc bảng dữ liệu. Bạn có thể đối chiếu nguồn, lưu đoạn trích cần dùng và viết báo cáo Markdown từ ghi chú mà vẫn theo dõi được cuộc trò chuyện.

[Xem video giới thiệu 53 giây](https://martyn-ai.com/) · [Tải video](../assets/martyn/martyn-tour.mp4?raw=true) · [Bản phát hành trên GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Cuộc trò chuyện trong dự án bên cạnh bảng CSV và danh sách tác vụ](../assets/martyn/tour-panels.png)

## Tải Martyn

| Máy tính | Bản tải xuống |
| --- | --- |
| Mac dùng chip Apple silicon (dòng M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac dùng bộ xử lý Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Trình cài đặt](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Trên máy Mac, mở tệp DMG rồi kéo Martyn vào thư mục Ứng dụng. Trên Windows, chạy trình cài đặt. Trên Linux, cài gói Debian hoặc cấp quyền thực thi cho tệp AppImage rồi mở tệp.

**Trước khi cài đặt**

Cả hai bản Martyn 0.18.5 cho Mac đều được ký bằng Developer ID và được Apple công chứng. Trình cài đặt Windows chưa được ký nên có thể xuất hiện cảnh báo. [Đối chiếu mã SHA-256 của tệp tải xuống](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Dự án đầu tiên của bạn

1. Martyn dùng ngôn ngữ của hệ thống. Để đổi ngôn ngữ, mở **Cài đặt → Ngôn ngữ**. Một số bảng vẫn hiển thị bằng tiếng Anh.
2. Mở **Cài đặt → Nhà cung cấp**. Kết nối Claude Code hoặc OpenAI Codex nếu bạn đã đăng nhập qua CLI, hoặc dùng khóa API riêng. Martyn hỗ trợ OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM và các điểm cuối tương thích với OpenAI. Danh sách mô hình và mức phí tùy thuộc vào tài khoản của bạn.
3. Chọn **Dự án mới** và đặt tên. Trong **Kho tri thức**, nhập tệp Markdown, kho ghi chú Obsidian hoặc kho mã GitHub công khai. Dùng đồ thị để lần theo các liên kết giữa những ghi chú.
4. Mở **Cuộc trò chuyện mới**, chọn mô hình rồi gõ `@` để chèn đoạn trích. Hãy thử hỏi “Những quan sát nào củng cố kết luận này? Hãy trích dẫn các hàng liên quan và chỉ ra dữ liệu còn thiếu.”

## Nghiên cứu và viết báo cáo

- **Tìm tài liệu** — Tìm bài báo khoa học qua Crossref và OpenAlex. Kiểm tra nguồn trước khi thêm đoạn trích vào bản nháp.
- **So sánh mô hình** — Dùng LLM Council để so sánh câu trả lời và xem bản tổng hợp. Nhà cung cấp có thể tính phí riêng cho từng yêu cầu gửi đến mô hình.
- **Tài liệu** — Đọc tệp PDF và DOCX, lọc bảng CSV và TSV, đồng thời theo dõi tác vụ bên cạnh cuộc trò chuyện. Bạn có thể chia đôi bảng hoặc tách một thẻ thành cửa sổ riêng.
- **Báo cáo** — Chỉnh sửa bản nháp Markdown, lưu các phiên bản và xuất bản sao. Tìm trong lịch sử trò chuyện hoặc khôi phục cuộc trò chuyện đã lưu trữ.
- **Tiện ích mở rộng** — Gõ `/` để xem các lệnh. Thêm kỹ năng viết bằng Markdown, tiện ích hỗ trợ soạn thảo và tài nguyên văn bản từ trình kết nối MCP.

![Bản tóm tắt Markdown cùng các phiên bản đã lưu bên cạnh cuộc trò chuyện](../assets/martyn/tour-brief.png)

## Phím tắt

| Thao tác | macOS | Windows / Linux |
| --- | --- | --- |
| Cuộc trò chuyện mới | `⌘ N` | `Ctrl N` |
| Tìm kiếm | `⌘ K` | `Ctrl K` |
| Cài đặt | `⌘ ,` | `Ctrl ,` |
| Dừng trả lời | `Esc` | `Esc` |

## Quyền riêng tư và phạm vi tính năng

Ghi chú, cuộc trò chuyện và báo cáo được lưu trong hồ sơ trên máy tính của bạn. Bạn có thể viết ghi chú và báo cáo mà không cần tài khoản của nhà cung cấp mô hình. Ứng dụng không kèm khóa API. Mô hình từ xa có thể nhận các tin nhắn gần đây, bộ nhớ dự án, tệp đính kèm và đoạn trích bạn chọn. Danh mục mô hình, tính năng tìm tài liệu và trình kết nối từ xa cũng sử dụng mạng.

Trong phần cài đặt, bạn có thể phê duyệt phép tính thống kê trong môi trường cách ly.

Mọi bản tải xuống đều có kiểm thử xâm nhập ARTEX, công cụ nghiên cứu và trinh sát của NotHoly, các nhà cung cấp Hinoki, Abliteration và Lysios, OBLITERATUS chỉ với một cú nhấp, sandbox trên đám mây và điều khiển máy tính. Mỗi sandbox, phiên điều khiển máy tính, lần quét cổng, lần tải tệp lên và lần thiết lập ARTEX đều hỏi ý kiến của bạn trước. Chỉ kiểm thử những hệ thống bạn sở hữu hoặc được phép kiểm thử.

[Hướng dẫn về mã nguồn bằng tiếng Anh](../../README.md) · [Báo cáo vấn đề bảo mật](../../SECURITY.md) · [Thông báo của dự án](../../NOTICE.md)
