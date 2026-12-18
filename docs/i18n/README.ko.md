<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · **한국어** · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**하나의 데스크톱 앱에서 여러 AI 모델과 대화하고, 노트를 서로 연결하고, 보고서를 작성하세요.**

채팅 옆에 PDF나 표를 나란히 열어 두세요. 읽던 위치를 놓치지 않고 출처를 확인하고 관련 구절을 저장한 뒤, 노트를 Markdown 보고서로 정리할 수 있습니다.

[53초 데모 보기](https://martyn-ai.com/) · [동영상 다운로드](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub 릴리스](https://github.com/Eldergenix/Martyn/releases/latest)

![프로젝트 대화와 CSV 표, 작업 목록이 나란히 표시된 화면](../assets/martyn/tour-panels.png)

## Martyn 다운로드

| 컴퓨터 | 다운로드 |
| --- | --- |
| Apple Silicon(M 시리즈) 탑재 Mac | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Intel 프로세서 탑재 Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [설치 프로그램](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Mac에서는 디스크 이미지를 열고 Martyn을 ‘응용 프로그램’ 폴더로 드래그하세요. Windows에서는 설치 프로그램을 실행하세요. Linux에서는 Debian 패키지를 설치하거나 AppImage 파일에 실행 권한을 부여한 뒤 여세요.

**설치 전 확인 사항**

Mac용 Martyn 0.18.6 두 버전 모두 Developer ID로 서명되었으며 Apple의 공증을 받았습니다. Windows 설치 프로그램은 서명되지 않아 경고가 표시될 수 있습니다. [SHA-256 체크섬 확인하기](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)

## 첫 프로젝트 만들기

1. Martyn은 시스템 언어 설정을 따릅니다. 다른 언어를 선택하려면 **설정 → 언어**를 여세요. 일부 패널은 아직 영어로 표시됩니다.
2. **설정 → 제공자**를 여세요. 이미 로그인한 Claude Code나 OpenAI Codex CLI에 연결하거나 본인의 API 키를 사용할 수 있습니다. OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM 또는 OpenAI 호환 엔드포인트를 사용할 수 있습니다. 사용 가능한 모델과 요금은 계정에 따라 다릅니다.
3. **새 프로젝트**를 선택하고 이름을 지정하세요. **지식 보관함**에서 Markdown 파일, Obsidian 보관함 또는 GitHub 공개 저장소를 가져오세요. 그래프에서 링크를 따라가며 관련 노트를 살펴볼 수 있습니다.
4. **새 채팅**을 열고 모델을 선택한 다음 `@`를 입력해 구절을 삽입하세요. “어떤 관찰 결과가 이 결론을 뒷받침하나요? 표에서 관련 행을 인용하고 누락된 데이터를 표시해 주세요.”라고 질문해 보세요.

## 조사와 글쓰기

- **문헌 검색** — Crossref와 OpenAlex에서 논문을 찾아보세요. 발췌문을 초안에 넣기 전에 출처를 확인하세요.
- **모델 비교** — LLM Council(위원회)에서 각 모델의 답변을 비교하고 종합한 내용을 검토하세요. 여러 모델에 요청을 보내면 각각 요금이 부과될 수 있습니다.
- **문서** — PDF와 DOCX 파일을 읽고, CSV와 TSV 표의 데이터를 필터링하고, 채팅 옆에 작업 목록을 표시할 수 있습니다. 패널을 분할하거나 탭을 별도의 창으로 옮길 수도 있습니다.
- **보고서** — Markdown 초안을 편집하고 버전별로 저장한 뒤 사본을 내보낼 수 있습니다. 채팅 기록을 검색하거나 보관된 채팅을 복원할 수도 있습니다.
- **확장 기능** — `/`를 입력하면 명령어가 표시됩니다. Markdown으로 작성한 스킬, 글쓰기 플러그인, MCP 커넥터가 제공하는 텍스트 리소스를 추가할 수 있습니다.

![대화 옆에 Markdown 요약문과 저장된 버전이 표시된 화면](../assets/martyn/tour-brief.png)

## 키보드 단축키

| 동작 | macOS | Windows / Linux |
| --- | --- | --- |
| 새 채팅 | `⌘ N` | `Ctrl N` |
| 검색 | `⌘ K` | `Ctrl K` |
| 설정 | `⌘ ,` | `Ctrl ,` |
| 응답 중지 | `Esc` | `Esc` |

## 개인정보 보호 및 이용 범위

노트, 채팅, 보고서는 이 컴퓨터의 사용자 프로필에 저장됩니다. 모델 서비스 계정이 없어도 노트와 보고서를 편집할 수 있습니다. 앱에 API 키는 포함되어 있지 않습니다. 최근 메시지, 프로젝트 메모리, 첨부 파일, 선택한 구절이 원격 모델로 전송될 수 있습니다. 카탈로그 조회, 문헌 검색, 원격 커넥터 사용에도 네트워크 연결이 필요합니다.

설정에서 샌드박스의 통계 계산을 승인할 수 있습니다.

모든 다운로드에는 ARTEX 침투 테스트, NotHoly 조사 및 정찰 도구, Hinoki·Abliteration·Lysios 제공자, 클릭 한 번으로 실행하는 OBLITERATUS, 클라우드 샌드박스, 데스크톱 제어가 포함됩니다. 샌드박스, 데스크톱 세션, 포트 스캔, 파일 업로드, ARTEX 설정은 모두 먼저 승인을 요청합니다. 소유하고 있거나 테스트 권한을 받은 시스템만 테스트하세요.

[영문 가이드 원문](../../README.md) · [보안 문제 신고](../../SECURITY.md) · [프로젝트 고지 사항](../../NOTICE.md)
