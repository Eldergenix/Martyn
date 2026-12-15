import type { ThemeRegistration } from 'shiki';

// Source and license: see README.md and shades-of-purple.LICENSE.txt.
export default {
  "name": "shades-of-purple",
  "displayName": "Shades of Purple",
  "type": "dark",
  "fg": "#FFFFFF",
  "bg": "#2D2B55",
  "colors": {
    "editor.foreground": "#FFFFFF",
    "editor.background": "#2D2B55",
    "editorCursor.foreground": "#FAD000",
    "editor.lineHighlightBackground": "#1F1F41",
    "editor.selectionBackground": "#B362FF88"
  },
  "tokenColors": [
    {
      "settings": {
        "background": "#2D2B55",
        "foreground": "#FFFFFF"
      }
    },
    {
      "name": "Comment",
      "scope": "comment, punctuation.definition.comment",
      "settings": {
        "foreground": "#B362FF"
      }
    },
    {
      "name": "String",
      "scope": "string, punctuation.definition.string",
      "settings": {
        "foreground": "#A5FF90"
      }
    },
    {
      "name": "String Template",
      "scope": "string.template, punctuation.definition.string.template",
      "settings": {
        "foreground": "#3AD900"
      }
    },
    {
      "name": "Number",
      "scope": "constant.numeric",
      "settings": {
        "foreground": "#FF628C"
      }
    },
    {
      "name": "Constant",
      "scope": "constant",
      "settings": {
        "foreground": "#FF628C"
      }
    },
    {
      "name": "Keyword",
      "scope": "keyword, storage.type.class",
      "settings": {
        "foreground": "#FF9D00"
      }
    },
    {
      "name": "Storage",
      "scope": "storage",
      "settings": {
        "foreground": "#FAD000"
      }
    },
    {
      "name": "Entity",
      "scope": "entity",
      "settings": {
        "foreground": "#FAD000"
      }
    },
    {
      "name": "Function",
      "scope": "entity.name.function, support.function",
      "settings": {
        "foreground": "#FF9D00"
      }
    },
    {
      "name": "Variable",
      "scope": "variable",
      "settings": {
        "foreground": "#E1EFFF"
      }
    },
    {
      "name": "Support",
      "scope": "support",
      "settings": {
        "foreground": "#80FFBB"
      }
    },
    {
      "name": "Class name",
      "scope": "entity.name.class, entity.name.type",
      "settings": {
        "foreground": "#FAD000"
      }
    },
    {
      "name": "Meta",
      "scope": "meta",
      "settings": {
        "foreground": "#9EFFFF"
      }
    },
    {
      "name": "Punctuation",
      "scope": "punctuation, meta.brace",
      "settings": {
        "foreground": "#E1EFFF"
      }
    },
    {
      "name": "Invalid",
      "scope": "invalid",
      "settings": {
        "foreground": "#EC3A37"
      }
    },
    {
      "name": "Markup Bold",
      "scope": "markup.bold",
      "settings": {
        "foreground": "#FF9D00",
        "fontStyle": "bold"
      }
    },
    {
      "name": "Markup Italic",
      "scope": "markup.italic",
      "settings": {
        "foreground": "#B362FF",
        "fontStyle": "italic"
      }
    },
    {
      "name": "Markup Heading",
      "scope": "markup.heading",
      "settings": {
        "foreground": "#FAD000",
        "fontStyle": "bold"
      }
    },
    {
      "name": "Markup Link",
      "scope": "markup.underline.link",
      "settings": {
        "foreground": "#80FFBB"
      }
    },
    {
      "name": "Markup Quote",
      "scope": "markup.quote",
      "settings": {
        "foreground": "#B362FF"
      }
    }
  ]
} satisfies ThemeRegistration;
