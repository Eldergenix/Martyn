# Additional coding themes

These are upstream syntax palettes absent from the bundled Shiki themes. Each `.ts` file exports a complete `ThemeRegistration`; its internal name is the file name without the extension. Display labels match the theme choices in Appearance settings.

VS Code JSONC comments are removed. Only string-valued VS Code colors and supported TextMate token settings (foreground, background, font style) are retained; semantic-only rules are unused by Shiki. Modern Dark includes are flattened in source order (`dark_vs.json`, `dark_plus.json`, `dark_modern.json`). Shades of Purple uses its creator's official TextMate palette and derives editor foreground/background from the global rule. One Monokai omits an editor foreground, so it uses the [registered VS Code dark default](https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/platform/theme/common/colors/editorColors.ts). Upstream syntax colors and scopes are preserved.

All sources are MIT licensed; the complete copyright and license notices are retained in the adjacent `<name>.LICENSE.txt` files. Snapshot downloaded 2026-10-09.

| Theme module | Original source | License source |
| --- | --- | --- |
| `atom-one-dark.ts` | [akamud/vscode-theme-onedark](https://raw.githubusercontent.com/akamud/vscode-theme-onedark/master/themes/OneDark.json) | [MIT](https://raw.githubusercontent.com/akamud/vscode-theme-onedark/master/LICENSE) |
| `cobalt2.ts` | [wesbos/cobalt2-vscode](https://raw.githubusercontent.com/wesbos/cobalt2-vscode/master/theme/cobalt2.json) | [MIT](https://raw.githubusercontent.com/wesbos/cobalt2-vscode/master/LICENSE) |
| `darcula.ts` | [rokoroku/vscode-theme-darcula](https://raw.githubusercontent.com/rokoroku/vscode-theme-darcula/master/themes/darcula.json) | [MIT](https://raw.githubusercontent.com/rokoroku/vscode-theme-darcula/master/LICENSE) |
| `edge-dark.ts` | [sainnhe/edge-vscode](https://raw.githubusercontent.com/sainnhe/edge-vscode/master/themes/edge-dark.json) | [MIT](https://raw.githubusercontent.com/sainnhe/edge-vscode/master/LICENSE) |
| `halcyon.ts` | [bchiang7/halcyon-vscode](https://raw.githubusercontent.com/bchiang7/halcyon-vscode/main/themes/halcyon-color-theme.json) | [MIT](https://raw.githubusercontent.com/bchiang7/halcyon-vscode/main/LICENSE) |
| `iceberg-dark.ts` | [cocopon/vscode-iceberg-theme](https://raw.githubusercontent.com/cocopon/vscode-iceberg-theme/main/themes/iceberg.color-theme.json) | [MIT](https://raw.githubusercontent.com/cocopon/vscode-iceberg-theme/main/LICENSE.txt) |
| `modern-dark.ts` | [microsoft/vscode](https://raw.githubusercontent.com/microsoft/vscode/main/extensions/theme-defaults/themes/dark_modern.json) | [MIT](https://raw.githubusercontent.com/microsoft/vscode/main/LICENSE.txt) |
| `one-monokai.ts` | [azemoh/vscode-one-monokai](https://raw.githubusercontent.com/azemoh/vscode-one-monokai/master/themes/OneMonokai-color-theme.json) | [MIT](https://raw.githubusercontent.com/azemoh/vscode-one-monokai/master/LICENSE) |
| `shades-of-purple.ts` | [ahmadawais/shades-of-purple-bat-theme](https://raw.githubusercontent.com/ahmadawais/shades-of-purple-bat-theme/main/themes/Shades-of-Purple.tmTheme) | [MIT](https://raw.githubusercontent.com/ahmadawais/shades-of-purple-bat-theme/main/LICENSE) |
| `sonokai.ts` | [sainnhe/sonokai-vscode](https://raw.githubusercontent.com/sainnhe/sonokai-vscode/master/themes/sonokai-default.json) | [MIT](https://raw.githubusercontent.com/sainnhe/sonokai-vscode/master/LICENSE) |
| `andromeda.ts` | [EliverLara/Andromeda](https://raw.githubusercontent.com/EliverLara/Andromeda/master/themes/Andromeda-color-theme.json) | [MIT](https://raw.githubusercontent.com/EliverLara/Andromeda/master/LICENSE.md) |

Modern Dark inherited sources: [Dark+](https://raw.githubusercontent.com/microsoft/vscode/main/extensions/theme-defaults/themes/dark_plus.json), [Dark Visual Studio](https://raw.githubusercontent.com/microsoft/vscode/main/extensions/theme-defaults/themes/dark_vs.json).

`palettes.ts` contains compact preview colors generated from each original theme using Shiki on representative TypeScript and HTML tokens. Missing token distinctions use the theme foreground. Error colors use the theme's invalid token rule or editor error color.
