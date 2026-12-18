<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · **Español** · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Chatea con distintos modelos de IA, conecta tus notas y redacta informes en una sola aplicación de escritorio.**

Mantén una conversación abierta junto a un PDF o una tabla. Consulta una fuente, guarda el fragmento que te interesa y convierte tus notas en un informe en Markdown sin perder el hilo.

[Ver la demostración de 53 segundos](https://martyn-ai.com/) · [Descargar el vídeo](../assets/martyn/martyn-tour.mp4?raw=true) · [Versiones en GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Una conversación del proyecto junto a una tabla CSV y una lista de tareas](../assets/martyn/tour-panels.png)

## Descargar Martyn

| Equipo | Descarga |
| --- | --- |
| Mac con chip de Apple (serie M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac con procesador Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Instalador](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

En Mac, abre la imagen de disco y arrastra Martyn a la carpeta Aplicaciones. En Windows, ejecuta el instalador. En Linux, instala el paquete de Debian o dale permisos de ejecución al archivo AppImage y ábrelo.

**Antes de instalar Martyn**

Las dos versiones de Martyn 0.18.5 para Mac están firmadas con Developer ID y notarizadas por Apple. El instalador de Windows no está firmado y puede mostrar una advertencia. [Comprueba las sumas de verificación SHA-256](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Tu primer proyecto

1. Martyn usa el idioma del sistema. Para elegir otro, abre **Configuración → Idioma**. Algunos paneles siguen en inglés.
2. Abre **Configuración → Proveedores**. Si ya has iniciado sesión en la CLI de Claude Code o de OpenAI Codex, conéctala a Martyn. También puedes usar tu propia clave de API. Puedes elegir OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM o un endpoint compatible con OpenAI. Los modelos disponibles y los precios dependen de tu cuenta.
3. Selecciona **Nuevo proyecto** y ponle un nombre. En **Bóveda de conocimiento**, importa archivos Markdown, una bóveda de Obsidian o un repositorio público de GitHub. Sigue los enlaces entre las notas en el grafo.
4. Abre **Nuevo chat**, selecciona un modelo y escribe `@` para insertar un fragmento. Prueba a preguntar «¿Qué observaciones respaldan esta conclusión? Cita las filas pertinentes e indica qué datos faltan».

## Investigación y redacción

- **Búsqueda bibliográfica** — Busca artículos científicos en Crossref y OpenAlex. Revisa las fuentes antes de añadir fragmentos a un borrador.
- **Comparación de modelos** — Usa la función Consejo (LLM Council) para comparar las respuestas y revisar una síntesis. Si envías varias solicitudes a los modelos, podrían cobrarte cada una por separado.
- **Documentos** — Lee archivos PDF y DOCX, filtra tablas CSV y TSV y mantén las tareas a la vista junto al chat. Divide el panel o mueve una pestaña a una ventana independiente.
- **Informes** — Edita un borrador en Markdown, guarda versiones y exporta una copia. Busca en el historial de conversaciones o restaura un chat archivado.
- **Extensiones** — Escribe `/` para ver los comandos. Añade habilidades en Markdown, complementos de redacción y recursos de texto de conectores MCP.

![Un informe breve en Markdown con sus versiones guardadas junto a la conversación](../assets/martyn/tour-brief.png)

## Atajos de teclado

| Acción | macOS | Windows / Linux |
| --- | --- | --- |
| Nuevo chat | `⌘ N` | `Ctrl N` |
| Buscar en el historial | `⌘ K` | `Ctrl K` |
| Configuración | `⌘ ,` | `Ctrl ,` |
| Detener respuesta | `Esc` | `Esc` |

## Privacidad y disponibilidad

Tus notas, chats e informes se guardan en tu perfil local. Puedes trabajar en tus notas e informes sin tener una cuenta con un proveedor de modelos. Martyn no incluye claves de API. Un modelo remoto puede recibir mensajes recientes, la memoria del proyecto, archivos adjuntos y fragmentos seleccionados. Los catálogos, las búsquedas bibliográficas y los conectores remotos también usan la red.

En Ajustes puedes autorizar el cálculo de estadísticas en un entorno aislado.

Cada descarga incluye pentests con ARTEX, las herramientas de investigación y reconocimiento de NotHoly, los proveedores Hinoki, Abliteration y Lysios, OBLITERATUS con un clic, sandboxes en la nube y control del escritorio. Cada sandbox, sesión de escritorio, escaneo de puertos, subida de archivos y configuración de ARTEX pide tu aprobación antes. Prueba solo sistemas que te pertenezcan o que tengas autorización para probar.

[Guía original en inglés](../../README.md) · [Informar de un problema de seguridad](../../SECURITY.md) · [Avisos del proyecto](../../NOTICE.md)
