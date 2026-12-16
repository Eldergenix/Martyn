# Claude Science desktop interaction notes

This targeted static review covered the installed macOS Claude Science 0.1.76 package. Nullwright uses a separate local implementation. The installed Claude Science Beta window offered **Sign in on the web**. The observations below come from the installed files. No authenticated screens were inspected. The [Claude Code interaction notes](claude-code-ui.md) cover the other desktop reference.

## Findings and boundaries

| Question | Observed in the reference | Nullwright behavior and remaining limits |
| --- | --- | --- |
| Who owns the side panel? | Shell `main.js` lines 1442 and 1644 mount a WebContentsView from a connection URL. The preload near line 57 handles a WebSocket bridge. `popout.js` near line 89 manages secondary windows. | The workspace owns one collapsible, expandable panel. It switches between an isolated HTTPS view, PDF.js, local document previews, project tasks, editable artifacts and reports. Separate pop-out windows are outside this implementation. |
| How does a conversation expose work? | Renderer offsets 2942520, 3196289, 3038190 and 3273322 locate the composer, user message, activity groups and turn artifact tray. Offset 1100458 identifies a source row. | The + menu opens attachments and extensions. Each turn can show its source excerpts, model contributions, generated cards and a viewer tile. The detail menu expands activity. Exact animation, virtualization and spacing parity are unverified. |
| How are approvals handled? | Renderer offsets 2235365 and 2784805 locate approval and plan review cards. Host offsets 96444765 and 95490317 expose request availability and decline handling. | Review a single pending request, the provider and the data to share. Cancel returns to the draft. Plan is a writing mode. There is no remote tool approval or autonomous execution. |
| How are artifacts grouped? | Host offset 96884100 relates an artifact to a project and creates an initial version. `ArtifactTile-ie8jidy5.js` includes open, rename and version navigation. `ProjectSettings-kkg1tokm.js` contains project details and filters for recent and all artifacts. | Each saved reply has one stable turn ID. The viewer can switch between replies in the same thread, show source or preview, copy and export. Project replies and saved reports can be renamed, edited and saved as new versions in IndexedDB. The source stays intact. Comments belong to the selected version. A changed source can be reviewed and saved separately. |
| Which settings and readers are exposed? | `CapabilitiesPage-ihqyxm3v.js`, `PermissionsWidgetCard-kxfuknq3.js` and `ConnectorIcon-esvwacco.js` separate capabilities and connector presentation. `PdfPreview-jdfdrs1r.js` contains zoom controls. `LineageMessagesDrawer-k1qithkt.js` groups related messages. | Settings separate providers, model selection, chat, connectors, plugins, skills and appearance. Nullwright uses Lucide icons and local provider marks. Its connectors can read public MCP text resources or search publication indexes. Users can inspect the text before attaching it to a draft. No private connector sign-in was reconstructed. |
| How is research rendered? | A search limit appears at host offset 96385674. The selected modules did not establish an RSC transport or a general model-driven component protocol. | Nullwright suggests vault excerpts and searches [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) or [OpenAlex](https://developers.openalex.org/api-reference/works/list-works) on request. Both indexes are local design choices. The user selects the excerpts and approves the call count. |
| How do tasks and readers appear? | Renderer offset 2791946 groups subagents and opens individual entries. Offset 2845730 shows Delegation, View plan, completion counts and Your files. `PlanPreview-v9gqmwwm.js` and `ProjectControlPlane-ir46tbih.js` contain review states and approval outcomes. | Tasks lists personal or project tasks, conversation checklists and research activity. Each completed journal reading can be expanded. |
| How are files displayed? | Offset 3493688 opens the viewer. `CsvPreview-b9fbr9lx.js` uses sticky table headers. `DocxPreview-k45e7apy.js` handles wrapping and empty text. `PdfPreview-jdfdrs1r.js` includes zoom reset and selection comments. | Documents opens local PDFs, DOCX text and tables, and searchable, sortable CSV and TSV tables. DOCX layout, spreadsheet formulas and PDF selection comments are outside this implementation. |
| How do users find connectors? | Renderer offset 2493772 presents Add connector and the connector display name. `McpAppTile-nx3vamcu.js` labels external servers and `HostMcpAppTile-n82mhkm4.js` exposes Save as new version. | Settings lists publication indexes and public MCP resources with a search field, read-only details and draft attachment controls. No external MCP app code runs in the viewer. |

## Implementation choices

The macOS dark shell follows Muse's `MainWebContainer.swift` lines 21–27 and 60–72 and `desktop-dark-glass.css` lines 51–69. It uses active sidebar material, black at 64/255, a 36% shell tint and a 72% inner tint. Light appearance and Reduce Transparency keep opaque surfaces.

The generated card format belongs to Nullwright. A model may provide JSON inside a fenced `nullwright` block. Only known card types, titles, labels and finite values survive parsing. Chat checklists share local completion state with Tasks. A checklist preview in an edited document is separate. The main process creates the bars and metrics with [React Server Components](https://react.dev/reference/rsc/server-components) and returns a local Flight payload over IPC. Only this local output goes to the Flight decoder. The desktop build pins React, React DOM and the Flight implementation together. It opens no HTTP service for components. Malformed cards fall back to text.

The optional literature review sends one selected journal record at a time to the chosen model, up to six records. The reader prompt omits the conversation, other papers and project notes. The final writer receives the selected excerpts, reader notes and the usual chat context. Citation checks only flag out-of-range reference numbers. They cannot establish whether an article supports a claim.

## Local observations and limits

In Electron, a three-row CSV opened with a filter and sort controls, a DOCX displayed its heading, and a completed task survived closing and reopening Tasks. An OpenAlex search for “stellar spectra” returned publication records with **Attach to draft**. The test stopped before attaching or sending a draft. Focused tests checked reader input isolation, reference numbering and interruption. Artifact editing and navigation were checked with simulated browser storage. Live provider synthesis, native version persistence across restarts and authenticated Claude Science behavior remain unverified.

## Reproduction anchors

The input folder was `/Applications/Claude Science.app/Contents/Resources`. The SHA-256 digests were `247a181000f4d10f265c279b1625dc7b0197027684a5cd4691f556491374ae1f` for `app.asar` and `a19b46594710cb3d00192d3a66100d546f6e8d8638675d7b77001f94118494e2` for `bin/claude-science`. The host positions above are byte offsets in the embedded JavaScript. The gzip archive at byte 106799255 contains the web assets. Renderer offsets are UTF-16 positions in `web-dist/assets/index-hy9frvzd.js`. Static selections were parsed as JavaScript without executing the extracted files. Offsets apply only to this package version.

| REA selection | Evidence ID |
| --- | --- |
| Desktop shell | `ev_f070115f56197cd306dd5bec4f8d850d1e4755e6cbe16061718bd9bc8786d346` |
| Shell module page | `ev_5139ce9f35df4d3a7ab2aede11b43cfdf0f4823117535eadf0166b5619aba6f6` |
| Host method selections | `ev_b0b9d595432b3dfb97fbaa6301523432657ef285f3683453835e7e19f84f4e64` |
| Seven selected renderer modules | `ev_beb74e431a587a3b3ac262ad4eeb217aa5bcaeeda0a63415ed89e94e6270eff3` |
| Conversation expression selections | `ev_a39a484d93378bcf665cebe374fa8f6d65dc05e5058cf090bd1cedaca981a2c7` |
| Nine document, plan, project and MCP modules | `ev_076edde5a410102a7fa3dbfed10f880803d645df7fa48f2a312297393c342050` |
| Connector, delegation, progress and viewer expressions | `ev_ab674610d121759d9b4c970b0bb962134bfa501712df6dda4cc6014d5a1b3131` |

The static evidence identifies the reference controls above. It does not establish identical visuals, backend operations, service permissions or the behavior of other versions.
