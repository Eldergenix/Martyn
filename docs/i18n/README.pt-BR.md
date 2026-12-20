<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · **Português (Brasil)** · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Converse com diferentes modelos de IA, conecte suas notas e escreva relatórios em um único aplicativo para computador.**

Mantenha uma conversa aberta ao lado de um PDF ou de uma tabela. Confira uma fonte, salve o trecho que interessa e transforme suas notas em um relatório em Markdown sem perder o fio da conversa.

[Ver a demonstração de 53 segundos](https://martyn-ai.com/) · [Baixar o vídeo](../assets/martyn/martyn-tour.mp4?raw=true) · [Versões no GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Uma conversa do projeto ao lado de uma tabela CSV e de uma lista de tarefas](../assets/martyn/tour-panels.png)

## Baixar o Martyn

| Computador | Download |
| --- | --- |
| Mac com chip da Apple (série M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac com processador Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Instalador](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

No Mac, abra a imagem de disco e arraste o Martyn para a pasta Aplicativos. No Windows, execute o instalador. No Linux, instale o pacote Debian ou dê permissão de execução ao arquivo AppImage e abra-o.

**Antes de instalar**

As duas versões do Martyn 0.18.8 para Mac têm assinatura com Developer ID e foram notarizadas pela Apple. O instalador do Windows não tem assinatura digital e pode gerar um aviso. [Confira as somas de verificação SHA-256](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Seu primeiro projeto

1. O Martyn usa o idioma do sistema. Para escolher outro, abra **Configurações → Idioma**. Alguns painéis ainda estão em inglês.
2. Abra **Configurações → Provedores**. Se você já fez login na CLI do Claude Code ou do OpenAI Codex, conecte-a ao Martyn. Você também pode usar sua própria chave de API. As opções incluem OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM ou um endpoint compatível com a OpenAI. Os modelos disponíveis e os preços dependem da sua conta.
3. Selecione **Novo projeto** e dê um nome a ele. Em **Cofre de conhecimento**, importe arquivos Markdown, um cofre do Obsidian ou um repositório público do GitHub. No grafo, siga os links entre as notas.
4. Abra **Nova conversa**, selecione um modelo e digite `@` para inserir um trecho. Experimente perguntar “Quais observações sustentam essa conclusão? Cite as linhas relevantes e indique quais dados estão faltando.”

## Pesquisa e redação

- **Pesquisa bibliográfica** — Encontre artigos científicos no Crossref e no OpenAlex. Confira as fontes antes de adicionar trechos a um rascunho.
- **Comparação de modelos** — Use o recurso Conselho (LLM Council) para comparar as respostas e revisar uma síntese. Cada solicitação enviada a um modelo pode ser cobrada separadamente.
- **Documentos** — Leia arquivos PDF e DOCX, filtre tabelas CSV e TSV e mantenha suas tarefas à vista ao lado da conversa. Divida o painel ou mova uma aba para uma janela própria.
- **Relatórios** — Edite um rascunho em Markdown, salve versões e exporte uma cópia. Pesquise no histórico de conversas ou restaure uma conversa arquivada.
- **Extensões** — Digite `/` para ver os comandos. Adicione habilidades em Markdown, plugins de apoio à escrita e recursos de texto de conectores MCP.

![Um relatório breve em Markdown e suas versões salvas ao lado da conversa](../assets/martyn/tour-brief.png)

## Atalhos de teclado

| Ação | macOS | Windows / Linux |
| --- | --- | --- |
| Nova conversa | `⌘ N` | `Ctrl N` |
| Pesquisar histórico | `⌘ K` | `Ctrl K` |
| Configurações | `⌘ ,` | `Ctrl ,` |
| Parar resposta | `Esc` | `Esc` |

## Privacidade e disponibilidade

Suas notas, conversas e relatórios ficam salvos localmente no seu perfil. Você pode trabalhar nas notas e nos relatórios sem ter uma conta em um provedor de modelos. O Martyn não inclui chaves de API. Um modelo remoto pode receber mensagens recentes, a memória do projeto, anexos e trechos selecionados. Os catálogos, as pesquisas bibliográficas e os conectores remotos também usam a rede.

Nas configurações, você pode aprovar cálculos estatísticos em uma sandbox.

Todo download inclui pentests com ARTEX, as ferramentas de pesquisa e reconhecimento do NotHoly, os provedores Hinoki, Abliteration e Lysios, OBLITERATUS com um clique, sandboxes na nuvem e controle da área de trabalho. Cada sandbox, sessão de área de trabalho, varredura de portas, envio de arquivo e configuração do ARTEX pede sua aprovação antes. Teste apenas sistemas que sejam seus ou que você tenha autorização para testar.

[Guia original em inglês](../../README.md) · [Relatar um problema de segurança](../../SECURITY.md) · [Avisos do projeto](../../NOTICE.md)
