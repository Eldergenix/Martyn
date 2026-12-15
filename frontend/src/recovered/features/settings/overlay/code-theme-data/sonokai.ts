import type { ThemeRegistration } from 'shiki';

// Source and license: see README.md and sonokai.LICENSE.txt.
export default {
  "name": "sonokai",
  "displayName": "Sonokai",
  "type": "dark",
  "fg": "#e2e2e3",
  "bg": "#2c2e34",
  "colors": {
    "foreground": "#e2e2e3",
    "editor.background": "#2c2e34",
    "editor.foreground": "#e2e2e3",
    "focusBorder": "#41455000",
    "widget.shadow": "#00000070",
    "selection.background": "#414550e0",
    "errorForeground": "#fc5d7c",
    "icon.foreground": "#76cce0",
    "textLink.foreground": "#9ed072",
    "textLink.activeForeground": "#9ed072a0",
    "textCodeBlock.background": "#30323a",
    "textBlockQuote.background": "#30323a",
    "textBlockQuote.border": "#7f8490",
    "button.background": "#85d3f2",
    "button.hoverBackground": "#76cce0",
    "button.foreground": "#2c2e34",
    "checkbox.background": "#2c2e34",
    "checkbox.foreground": "#f39660",
    "checkbox.border": "#414550",
    "dropdown.border": "#414550",
    "dropdown.background": "#2c2e34",
    "dropdown.foreground": "#e2e2e3",
    "input.border": "#414550",
    "input.background": "#2c2e3400",
    "input.foreground": "#e2e2e3",
    "input.placeholderForeground": "#7f8490",
    "inputOption.activeBorder": "#9ed072",
    "inputValidation.errorBorder": "#fc5d7c",
    "inputValidation.errorBackground": "#363944",
    "inputValidation.errorForeground": "#fc5d7c",
    "inputValidation.infoBorder": "#76cce0",
    "inputValidation.infoBackground": "#363944",
    "inputValidation.infoForeground": "#76cce0",
    "inputValidation.warningBorder": "#e7c664",
    "inputValidation.warningBackground": "#363944",
    "inputValidation.warningForeground": "#e7c664",
    "scrollbar.shadow": "#00000070",
    "scrollbarSlider.activeBackground": "#7f8490b0",
    "scrollbarSlider.hoverBackground": "#7f849090",
    "scrollbarSlider.background": "#7f849070",
    "badge.background": "#a7df78",
    "badge.foreground": "#2c2e34",
    "progressBar.background": "#a7df78",
    "list.activeSelectionForeground": "#e2e2e3",
    "list.activeSelectionBackground": "#2c2e34e0",
    "list.dropBackground": "#30323a80",
    "list.focusForeground": "#e2e2e3",
    "list.focusBackground": "#36394480",
    "list.inactiveFocusBackground": "#36394468",
    "list.highlightForeground": "#9ed072",
    "list.hoverForeground": "#e2e2e3",
    "list.hoverBackground": "#22232700",
    "list.inactiveSelectionForeground": "#7f8490",
    "list.inactiveSelectionBackground": "#2c2e34c8",
    "list.invalidItemForeground": "#fc5d7c80",
    "list.errorForeground": "#fc5d7c",
    "list.warningForeground": "#e7c664",
    "quickInputList.focusBackground": "#3b3e48f0",
    "tree.indentGuidesStroke": "#7f8490",
    "activityBar.border": "#181819",
    "activityBar.background": "#181819",
    "activityBar.foreground": "#e2e2e3",
    "activityBar.inactiveForeground": "#7f8490",
    "activityBar.dropBackground": "#2c2e34",
    "activityBar.activeBorder": "#76cce0",
    "activityBar.activeFocusBorder": "#76cce0",
    "activityBarBadge.background": "#85d3f2",
    "activityBarBadge.foreground": "#2c2e34",
    "sideBar.foreground": "#7f8490",
    "sideBar.background": "#222327",
    "sideBarSectionHeader.background": "#2c2e3400",
    "sideBarTitle.foreground": "#7f8490",
    "sideBarSectionHeader.foreground": "#7f8490",
    "panel.background": "#30323a",
    "panel.border": "#30323a",
    "panelInput.border": "#414550",
    "panelTitle.activeForeground": "#e2e2e3",
    "panelTitle.activeBorder": "#76cce0",
    "panelTitle.inactiveForeground": "#7f8490",
    "minimap.findMatchHighlight": "#9ed07240",
    "minimap.selectionHighlight": "#414550f0",
    "minimap.errorHighlight": "#fc5d7c70",
    "minimap.warningHighlight": "#e7c66450",
    "minimapGutter.addedBackground": "#9ed072a0",
    "minimapGutter.modifiedBackground": "#76cce0a0",
    "minimapGutter.deletedBackground": "#fc5d7ca0",
    "editorGroup.border": "#181819",
    "editorGroupHeader.tabsBackground": "#2c2e34",
    "editorGroupHeader.noTabsBackground": "#2c2e34",
    "editorGroup.dropBackground": "#41455060",
    "tab.border": "#2c2e34",
    "tab.activeBorder": "#76cce0",
    "tab.inactiveBackground": "#2c2e34",
    "tab.hoverBackground": "#2c2e34",
    "tab.activeBackground": "#2c2e34",
    "tab.activeForeground": "#e2e2e3",
    "tab.inactiveForeground": "#7f8490",
    "tab.unfocusedActiveForeground": "#e2e2e3",
    "tab.unfocusedActiveBorder": "#2c2e3400",
    "tab.unfocusedInactiveForeground": "#7f8490",
    "editorLineNumber.foreground": "#7f8490",
    "editorLineNumber.activeForeground": "#e2e2e3",
    "editorCursor.foreground": "#e2e2e3",
    "editor.selectionBackground": "#3b3e48f0",
    "editor.selectionHighlightBackground": "#3b3e48f0",
    "editor.wordHighlightBackground": "#363944c0",
    "editor.wordHighlightStrongBackground": "#363944c0",
    "editor.findMatchBackground": "#fc5d7c40",
    "editor.findMatchHighlightBackground": "#b39df340",
    "editor.findRangeHighlightBackground": "#b39df340",
    "editor.lineHighlightBorder": "#30323a00",
    "editor.lineHighlightBackground": "#30323ae0",
    "editor.rangeHighlightBackground": "#b39df340",
    "editor.symbolHighlightBackground": "#9ed07238",
    "editor.hoverHighlightBackground": "#9ed07238",
    "editorLink.activeForeground": "#9ed072",
    "editorWhitespace.foreground": "#7f8490",
    "editorIndentGuide.background": "#363944",
    "editorIndentGuide.activeBackground": "#414550",
    "editorRuler.foreground": "#414550",
    "editorCodeLens.foreground": "#7f8490",
    "editorBracketMatch.border": "#2c2e3400",
    "editorBracketMatch.background": "#414550",
    "editorOverviewRuler.border": "#2c2e3400",
    "editorOverviewRuler.findMatchForeground": "#9ed07280",
    "editorOverviewRuler.rangeHighlightForeground": "#9ed07280",
    "editorOverviewRuler.selectionHighlightForeground": "#9ed07280",
    "editorOverviewRuler.wordHighlightForeground": "#7f849080",
    "editorOverviewRuler.wordHighlightStrongForeground": "#7f849060",
    "editorOverviewRuler.modifiedForeground": "#76cce080",
    "editorOverviewRuler.addedForeground": "#9ed07280",
    "editorOverviewRuler.deletedForeground": "#fc5d7c80",
    "editorOverviewRuler.errorForeground": "#fc5d7c",
    "editorOverviewRuler.warningForeground": "#e7c664",
    "editorOverviewRuler.infoForeground": "#76cce0",
    "editorOverviewRuler.currentContentForeground": "#76cce0a0",
    "editorOverviewRuler.incomingContentForeground": "#9ed072a0",
    "editorOverviewRuler.commonContentForeground": "#7f8490",
    "problemsErrorIcon.foreground": "#fc5d7c",
    "problemsWarningIcon.foreground": "#e7c664",
    "problemsInfoIcon.foreground": "#76cce0",
    "editorUnnecessaryCode.border": "#7f8490",
    "editorUnnecessaryCode.opacity": "#ffffffff",
    "editorError.foreground": "#fc5d7c",
    "editorWarning.foreground": "#e7c664",
    "editorInfo.foreground": "#76cce0",
    "editorHint.foreground": "#9ed072",
    "editorGutter.background": "#2c2e3400",
    "editorGutter.modifiedBackground": "#76cce040",
    "editorGutter.addedBackground": "#9ed07240",
    "editorGutter.deletedBackground": "#fc5d7c40",
    "diffEditor.insertedTextBackground": "#9ed07220",
    "diffEditor.removedTextBackground": "#fc5d7c28",
    "editorSuggestWidget.background": "#33363f",
    "editorSuggestWidget.foreground": "#e2e2e3",
    "editorSuggestWidget.highlightForeground": "#9ed072",
    "editorSuggestWidget.selectedBackground": "#3b3e48",
    "editorSuggestWidget.border": "#33363f",
    "editor.snippetTabstopHighlightBackground": "#414550a0",
    "editor.snippetFinalTabstopHighlightBackground": "#b39df330",
    "editor.snippetFinalTabstopHighlightBorder": "#2c2e34",
    "editorWidget.background": "#2c2e34",
    "editorWidget.border": "#414550",
    "editorHoverWidget.background": "#30323a",
    "editorHoverWidget.border": "#414550",
    "editorMarkerNavigation.background": "#33363f",
    "editorMarkerNavigationError.background": "#fc5d7c",
    "editorMarkerNavigationWarning.background": "#e7c664",
    "editorMarkerNavigationInfo.background": "#76cce0",
    "peekView.border": "#3b3e48",
    "peekViewTitle.background": "#3b3e48",
    "peekViewEditor.background": "#30323a",
    "peekViewEditor.matchHighlightBackground": "#76cce028",
    "peekViewEditorGutter.background": "#30323a",
    "peekViewResult.fileForeground": "#e2e2e3",
    "peekViewResult.matchHighlightBackground": "#f3966050",
    "peekViewResult.selectionBackground": "#9ed07228",
    "peekViewTitleDescription.foreground": "#7f8490",
    "peekViewTitleLabel.foreground": "#e2e2e3",
    "peekViewResult.background": "#30323a",
    "pickerGroup.border": "#e2e2e31a",
    "breadcrumb.foreground": "#7f8490",
    "breadcrumb.focusForeground": "#e2e2e3",
    "breadcrumb.activeSelectionForeground": "#e2e2e3",
    "editorLightBulb.foreground": "#f39660",
    "editorLightBulbAutoFix.foreground": "#9ed072",
    "welcomePage.buttonBackground": "#363944a0",
    "welcomePage.buttonHoverBackground": "#36394460",
    "merge.incomingHeaderBackground": "#9ed07230",
    "merge.incomingContentBackground": "#9ed0721a",
    "merge.currentHeaderBackground": "#76cce030",
    "merge.currentContentBackground": "#76cce01a",
    "merge.border": "#2c2e3400",
    "statusBar.background": "#222327",
    "statusBar.foreground": "#e2e2e3",
    "statusBar.border": "#222327",
    "statusBar.debuggingForeground": "#2c2e34",
    "statusBar.debuggingBackground": "#fc5d7c",
    "statusBar.debuggingBorder": "#fc5d7c",
    "statusBar.noFolderBackground": "#222327",
    "statusBar.noFolderForeground": "#e2e2e3",
    "statusBar.noFolderBorder": "#222327",
    "statusBarItem.hoverBackground": "#363944",
    "statusBarItem.activeBackground": "#363944a0",
    "statusBar.prominentForeground": "#2c2e34",
    "statusBar.prominentBackground": "#ff6077",
    "statusBar.prominentHoverBackground": "#ff6077",
    "statusBarItem.remoteBackground": "#ff6077",
    "statusBarItem.remoteForeground": "#2c2e34",
    "debugToolBar.background": "#2c2e34",
    "imagePreview.border": "#2c2e34",
    "titleBar.activeBackground": "#222327",
    "titleBar.activeForeground": "#e2e2e3",
    "titleBar.inactiveBackground": "#222327",
    "titleBar.inactiveForeground": "#7f8490",
    "titleBar.border": "#222327",
    "menubar.selectionBackground": "#2c2e34",
    "menubar.selectionBorder": "#2c2e34",
    "menu.foreground": "#e2e2e3",
    "menu.background": "#222327",
    "menu.selectionForeground": "#e2e2e3",
    "menu.selectionBackground": "#2c2e34",
    "gitDecoration.addedResourceForeground": "#9ed07280",
    "gitDecoration.modifiedResourceForeground": "#76cce080",
    "gitDecoration.deletedResourceForeground": "#fc5d7c90",
    "gitDecoration.untrackedResourceForeground": "#e7c66470",
    "gitDecoration.ignoredResourceForeground": "#414550",
    "gitDecoration.conflictingResourceForeground": "#b39df390",
    "gitDecoration.submoduleResourceForeground": "#f3966080",
    "notificationCenterHeader.foreground": "#e2e2e3",
    "notificationCenterHeader.background": "#363944",
    "notifications.foreground": "#e2e2e3",
    "notifications.background": "#2c2e34",
    "notificationLink.foreground": "#9ed072",
    "notificationsErrorIcon.foreground": "#fc5d7c",
    "notificationsWarningIcon.foreground": "#e7c664",
    "notificationsInfoIcon.foreground": "#76cce0",
    "extensionButton.prominentForeground": "#2c2e34",
    "extensionButton.prominentBackground": "#a7df78",
    "extensionButton.prominentHoverBackground": "#9ed072",
    "extensionBadge.remoteBackground": "#76cce0",
    "extensionBadge.remoteForeground": "#2c2e34",
    "settings.headerForeground": "#e2e2e3",
    "settings.numberInputBackground": "#2c2e34",
    "settings.numberInputForeground": "#b39df3",
    "settings.numberInputBorder": "#414550",
    "settings.textInputBackground": "#2c2e34",
    "settings.textInputForeground": "#76cce0",
    "settings.textInputBorder": "#414550",
    "settings.checkboxBackground": "#2c2e34",
    "settings.checkboxForeground": "#f39660",
    "settings.checkboxBorder": "#414550",
    "settings.dropdownBackground": "#2c2e34",
    "settings.dropdownForeground": "#9ed072",
    "settings.dropdownBorder": "#414550",
    "terminal.foreground": "#e2e2e3",
    "terminalCursor.foreground": "#e2e2e3",
    "terminal.ansiBlack": "#414550",
    "terminal.ansiBlue": "#76cce0",
    "terminal.ansiBrightBlack": "#414550",
    "terminal.ansiBrightBlue": "#76cce0",
    "terminal.ansiBrightCyan": "#f39660",
    "terminal.ansiBrightGreen": "#9ed072",
    "terminal.ansiBrightMagenta": "#b39df3",
    "terminal.ansiBrightRed": "#fc5d7c",
    "terminal.ansiBrightWhite": "#e2e2e3",
    "terminal.ansiBrightYellow": "#e7c664",
    "terminal.ansiCyan": "#f39660",
    "terminal.ansiGreen": "#9ed072",
    "terminal.ansiMagenta": "#b39df3",
    "terminal.ansiRed": "#fc5d7c",
    "terminal.ansiWhite": "#e2e2e3",
    "terminal.ansiYellow": "#e7c664",
    "symbolIcon.colorForeground": "#e2e2e3",
    "symbolIcon.snippetForeground": "#e2e2e3",
    "symbolIcon.fieldForeground": "#e2e2e3",
    "symbolIcon.fileForeground": "#e2e2e3",
    "symbolIcon.folderForeground": "#e2e2e3",
    "symbolIcon.textForeground": "#e2e2e3",
    "symbolIcon.unitForeground": "#e2e2e3",
    "symbolIcon.arrayForeground": "#e2e2e3",
    "symbolIcon.variableForeground": "#e2e2e3",
    "symbolIcon.propertyForeground": "#e2e2e3",
    "symbolIcon.keywordForeground": "#fc5d7c",
    "symbolIcon.operatorForeground": "#fc5d7c",
    "symbolIcon.classForeground": "#76cce0",
    "symbolIcon.eventForeground": "#76cce0",
    "symbolIcon.interfaceForeground": "#76cce0",
    "symbolIcon.structForeground": "#76cce0",
    "symbolIcon.functionForeground": "#9ed072",
    "symbolIcon.keyForeground": "#9ed072",
    "symbolIcon.methodForeground": "#9ed072",
    "symbolIcon.stringForeground": "#e7c664",
    "symbolIcon.constantForeground": "#b39df3",
    "symbolIcon.enumeratorMemberForeground": "#b39df3",
    "symbolIcon.nullForeground": "#b39df3",
    "symbolIcon.typeParameterForeground": "#f39660",
    "symbolIcon.referenceForeground": "#76cce0",
    "symbolIcon.booleanForeground": "#b39df3",
    "symbolIcon.constructorForeground": "#9ed072",
    "symbolIcon.enumeratorForeground": "#b39df3",
    "symbolIcon.moduleForeground": "#fc5d7c",
    "symbolIcon.namespaceForeground": "#fc5d7c",
    "symbolIcon.numberForeground": "#b39df3",
    "symbolIcon.objectForeground": "#76cce0",
    "symbolIcon.packageForeground": "#fc5d7c"
  },
  "tokenColors": [
    {
      "scope": [
        "comment",
        "comment keyword",
        "comment markup.underline.link",
        "comment string",
        "comment punctuation.definition",
        "comment punctuation",
        "comment text"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "comment storage.type",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "comment entity.name.type",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "comment variable",
        "comment variable.other"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "comment keyword.codetag.notation",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "comment.git-status.header.remote",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "comment.git-status.header.local",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "comment.other.git-status.head",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "constant",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "constant.other.php",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other.property",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other.citation.latex",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other.color",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other.character-class.escape",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other.key",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.other.symbol",
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": "constant.numeric",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.language",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.character.escape",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "constant.numeric.line-number.find-in-files",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "constant.numeric.line-number.match.find-in-files",
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": "entity.name.section",
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": [
        "entity.name.function",
        "entity.name.function.templated"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "entity.name.function.member.static",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "entity.name.type.class.templated",
        "entity.name.type.class.generic",
        "entity.name.type.namespace"
      ],
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "entity.name.label",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "entity.name.function.preprocessor",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "entity.name",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "entity.name.class",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "entity.name.constant",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "entity.name.namespace",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "entity.other.inherited-class",
      "settings": {
        "fontStyle": "italic",
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "entity.name.function",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": [
        "entity.name.tag",
        "entity.name.tag.js.jsx support.class.component.js.jsx",
        "entity.name.tag support.class.component"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "entity.name.function.operator",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "entity.name.type",
        "entity.name.type.class.reference",
        "entity.name.type.class.value"
      ],
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "entity.other.attribute-name",
      "settings": {
        "fontStyle": "italic",
        "foreground": "#76cce0"
      }
    },
    {
      "scope": [
        "entity.other.attribute-name.class.css",
        "entity.other.attribute-name.parent-selector-suffix.css",
        "entity.other.attribute-name.parent-selector-suffix.css punctuation.definition.entity.css",
        "entity.other.attribute-name.css"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "entity.other.attribute-name.id.css",
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "entity.other.attribute-name.pseudo-class.css",
        "entity.other.pseudo-class.css",
        "entity.other.pseudo-element.css"
      ],
      "settings": {
        "fontStyle": "italic",
        "foreground": "#76cce0"
      }
    },
    {
      "scope": [
        "entity.name.function",
        "support.function"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "entity.other.git-status.hex",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "entity.other.jinja2.delimiter",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "entity.name.operator.custom-literal",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "entity.name.operator.custom-literal.string",
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": "entity.name.operator.custom-literal.number",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "entity.name.type.rust",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "entity.name.lifetime.rust",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "invalid",
      "settings": {
        "fontStyle": "italic"
      }
    },
    {
      "scope": "keyword",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "keyword.control",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "keyword.control.directive",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "keyword.operator",
        "keyword.operator.member",
        "keyword.operator.new"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "keyword.other.substitution",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "keyword.other.template.begin",
        "keyword.other.template.end"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "keyword.operator.heading.restructuredtext",
        "keyword.operator.table.row.restructuredtext keyword.operator.table.data.restructuredtext"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "keyword.other.fn.rust",
        "keyword.other.rust",
        "keyword.other.unsafe.rust",
        "keyword.other.where.rust"
      ],
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": [
        "keyword.control.rust",
        "keyword.operator.misc.rust"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "markup.italic",
      "settings": {
        "fontStyle": "italic"
      }
    },
    {
      "scope": "markup.bold",
      "settings": {
        "fontStyle": "bold"
      }
    },
    {
      "scope": "markup.heading",
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": "markup.raw",
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": "markup.underline",
      "settings": {
        "fontStyle": "underline"
      }
    },
    {
      "scope": "markup.underline.link",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": [
        "markup.inserted",
        "markup.inserted punctuation.definition.inserted"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": [
        "markup.deleted",
        "markup.deleted punctuation.definition.deleted"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "markup.changed",
        "markup.changed punctuation.definition.changed"
      ],
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": [
        "markup.ignored",
        "markup.ignored punctuation.definition.ignored"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "markup.untracked",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "markup.quote",
      "settings": {
        "fontStyle": "italic"
      }
    },
    {
      "scope": [
        "meta.brace.round",
        "meta.brace.square",
        "meta.brace.curly",
        "meta.delimiter.comma.js",
        "meta.function-call.without-arguments.js",
        "meta.function-call.method.without-arguments.js"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "meta.function-call.python",
        "meta.function-call.arguments.python meta.function-call.python"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "meta.function-call.python meta.function-call.arguments.python",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "meta.instance.constructor",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": [
        "meta.attribute-with-value.class string",
        "meta.attribute.class.html string"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": [
        "meta.attribute-with-value.id string",
        "meta.attribute.id.html string"
      ],
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "source.json meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary",
        "source.json meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string",
        "source.json meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary string"
      ],
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "source.json meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string",
        "source.json meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value meta.structure.dictionary meta.structure.dictionary.value string"
      ],
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": "meta.object.member",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "meta.property-list.css variable.other",
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "entity.name.constant.preprocessor",
        "meta.preprocessor"
      ],
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "meta.diff.git-diff.header",
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": "meta.type_params.rust",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "meta.attribute.rust",
        "variable.language.rust"
      ],
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": "punctuation",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "punctuation.definition.tag",
        "punctuation.definition.tag source",
        "punctuation.definition.group.begin.ruby",
        "punctuation.definition.group.end.ruby",
        "punctuation.definition.group.begin.css",
        "punctuation.definition.group.end.css",
        "punctuation.definition.string.end.html source.css"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "punctuation.definition.group",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "punctuation.definition.comment",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "punctuation.definition.variable",
        "punctuation.definition.keyword.scss",
        "punctuation.definition.entity.css"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "punctuation.section.embedded",
        "punctuation.section.embedded entity.name.tag",
        "punctuation.section.embedded constant.other",
        "punctuation.section.embedded source"
      ],
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "punctuation.template-string.element.begin",
        "punctuation.template-string.element.end",
        "punctuation.definition.string.template.begin",
        "punctuation.definition.string.template.end",
        "string.quoted.template punctuation.definition.string.begin",
        "string.quoted.template punctuation.definition.string.end"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "meta.paragraph.markdown meta.dummy.line-break",
        "meta.paragraph.markdown meta.hard-line-break.markdown"
      ],
      "settings": {
        "background": "#b39df3"
      }
    },
    {
      "scope": "region.redish",
      "settings": {
        "foreground": "#fc5d7c",
        "background": "#fc5d7c59"
      }
    },
    {
      "scope": "region.orangish",
      "settings": {
        "foreground": "#f39660",
        "background": "#f3966059"
      }
    },
    {
      "scope": "region.yellowish",
      "settings": {
        "foreground": "#e7c664",
        "background": "#e7c66459"
      }
    },
    {
      "scope": "region.greenish",
      "settings": {
        "foreground": "#9ed072",
        "background": "#9ed07259"
      }
    },
    {
      "scope": "region.bluish",
      "settings": {
        "foreground": "#76cce0",
        "background": "#76cce059"
      }
    },
    {
      "scope": "region.purplish",
      "settings": {
        "foreground": "#b39df3",
        "background": "#b39df359"
      }
    },
    {
      "scope": "region.pinkish",
      "settings": {
        "foreground": "#fc5d7c",
        "background": "#fc5d7c59"
      }
    },
    {
      "scope": "region.whitish",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "source",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "source.scss",
        "source.sass"
      ],
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "source.sass variable.other",
        "source.sass variable.sass",
        "source.scss variable.other",
        "source.scss variable.scss",
        "source.scss variable.sass",
        "source.css variable.other",
        "source.css variable.scss",
        "source.less variable.other",
        "source.less variable.other.less",
        "source.less variable.declaration.less"
      ],
      "settings": {
        "fontStyle": "italic",
        "foreground": "#f39660"
      }
    },
    {
      "scope": "source.git-show.commit.sha",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": [
        "source.git-show.author",
        "source.git-show.date",
        "source.git-diff.command",
        "source.git-diff.command meta.diff.git-diff.header.from-file",
        "source.git-diff.command meta.diff.git-diff.header.to-file"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "source.git-show meta.diff.git-diff.header.extended.index.from-sha",
        "source.git-show meta.diff.git-diff.header.extended.index.to-sha"
      ],
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "source.git-show meta.diff.range.unified",
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "source.git-show meta.diff.header.from-file",
        "source.git-show meta.diff.header.to-file"
      ],
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "storage",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "storage.type",
      "settings": {
        "fontStyle": "italic",
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "storage.type.extends",
      "settings": {
        "fontStyle": "normal",
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "storage.type.function.arrow",
      "settings": {
        "fontStyle": "normal",
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "storage.modifier",
        "storage.type.modifier"
      ],
      "settings": {
        "fontStyle": "italic",
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "storage.class.restructuredtext.ref",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": [
        "storage.modifier.visibility.rust",
        "storage.modifier.lifetime.rust"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "storage.modifier.const.rust",
        "storage.modifier.dyn.rust",
        "storage.modifier.mut.rust",
        "storage.modifier.static.rust",
        "storage.type.rust",
        "storage.type.core.rust",
        "storage.class.std.rust"
      ],
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": [
        "storage.type.rust",
        "storage.modifier.const.rust",
        "storage.modifier.dyn.rust",
        "storage.modifier.mut.rust",
        "storage.modifier.static.rust",
        "keyword.other.rust",
        "keyword.other.where.rust"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "string",
      "settings": {
        "foreground": "#e7c664"
      }
    },
    {
      "scope": "string.unquoted.label",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "string source",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "string source punctuation.section.embedded",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": [
        "string.other.link.title",
        "string.other.link.description"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "string.other.link.description.title",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": [
        "string.regexp punctuation.definition.string.begin",
        "string.regexp punctuation.definition.string.end"
      ],
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": [
        "string.other.ref",
        "string.other.restructuredtext.ref"
      ],
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "string.other.git-status.help.key",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "string.other.git-status.remote",
      "settings": {
        "foreground": "#fc5d7c"
      }
    },
    {
      "scope": "support.constant",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "support.constant.handlebars",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "support.type.vendor-prefix.css",
      "settings": {
        "foreground": "#7f8490"
      }
    },
    {
      "scope": "support.function",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": [
        "support.type",
        "entity.name.type.object.console"
      ],
      "settings": {
        "fontStyle": "italic",
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "support.variable",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "support.type.property-name",
      "settings": {
        "fontStyle": "normal",
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "support.class",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "support.constant.core.rust",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "text",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "text.find-in-files",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "variable",
        "variable.other"
      ],
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": [
        "variable.parameter",
        "parameters variable.function"
      ],
      "settings": {
        "fontStyle": "italic",
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "variable.language",
        "variable.parameter.function.language.special.self.python",
        "variable.parameter.function.language.special.cls.python"
      ],
      "settings": {
        "fontStyle": "italic",
        "foreground": "#f39660"
      }
    },
    {
      "scope": "variable.language.arguments",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "variable.other.class",
      "settings": {
        "foreground": "#76cce0"
      }
    },
    {
      "scope": "variable.other.constant",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "variable.other.member",
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "variable.other.enummember",
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": [
        "variable.other.property",
        "variable.other.property.static",
        "variable.other.event"
      ],
      "settings": {
        "foreground": "#e2e2e3"
      }
    },
    {
      "scope": "variable.function",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "variable.other.substitution",
      "settings": {
        "foreground": "#f39660"
      }
    },
    {
      "scope": [
        "source.ruby variable.other.readwrite.instance.ruby",
        "source.ruby variable.other.readwrite.class.ruby"
      ],
      "settings": {
        "foreground": "#b39df3"
      }
    },
    {
      "scope": "source.jinja2 variable.other.jinja2.block",
      "settings": {
        "foreground": "#9ed072"
      }
    },
    {
      "scope": "source.jinja2 variable.other.jinja2",
      "settings": {
        "foreground": "#f39660"
      }
    }
  ]
} satisfies ThemeRegistration;
