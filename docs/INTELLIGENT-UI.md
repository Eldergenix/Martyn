# Streamed Intelligent UI

OpenAI's [GPT-6 announcement](https://openai.com/index/gpt-6-for-everyone/) describes a native, streamable component library and a compiler that renders interfaces during generation. The article does not publish that compiler or a public Intelligent UI API. [ChatKit widgets](https://developers.openai.com/api/docs/guides/chatkit-widgets) and [actions](https://developers.openai.com/api/docs/guides/chatkit-actions) provide public examples of structured presentation and explicit interaction.

Praxa implements that pattern with native React components and the app's Cursor controls and tokens. The configured provider/model and existing agent loop remain the owners of generation. Components have no outer card background or border. Input groups, checkboxes, buttons, tabs, disclosures, and sliders use the installed Cursor control geometry and focus behavior.

## Incremental text protocol

Local routed and host agents receive the shared catalog in `source/shared/intelligent-ui.ts`. They can mix Markdown with a `praxa-ui` fence containing one complete JSON record per line. Only assistant output renders as UI; user messages and other code fences remain literal.

````text
```praxa-ui
{"version":1,"event":"create","revision":1,"component":{"id":"bill","type":"calculator","title":"Split the bill","dataLabel":"Example data","inputs":[{"id":"total","label":"Total ($)","value":120,"min":1,"max":500,"step":1,"control":"slider"},{"id":"people","label":"People","value":4,"min":1,"max":30,"step":1}],"outputs":[{"label":"Per person","expression":"total / people","prefix":"$","precision":2}]}}
{"version":1,"event":"update","revision":2,"component":{"id":"bill","type":"calculator","title":"Split the bill","dataLabel":"Example data","inputs":[{"id":"total","label":"Total ($)","value":160,"min":1,"max":500,"step":1,"control":"slider"},{"id":"people","label":"People","value":4,"min":1,"max":30,"step":1}],"outputs":[{"label":"Per person","expression":"total / people","prefix":"$","precision":2}]}}
{"version":1,"event":"complete","revision":3,"id":"bill"}
```
````

`create` establishes stable component identity; `update` replaces its authored snapshot with the same component type and a higher revision; `complete` seals it. User edits survive compatible revisions. Malformed, partial, stale, or invalid updates retain the last valid snapshot. Legacy component-only JSON records remain supported. Unfinished records show a quiet pending state, and invalid final records show a readable error without exposing JSON in the interface. Original response text remains in transcript persistence.

Bounds: 24 unique components, 256 records, eight layout levels, 128 KiB of source characters, and 16 KiB per record. Schemas also bound individual arrays, strings, numeric ranges, and expressions. Layout cycles, ambiguous child ownership, missing references, and invalid bindings are rejected.

## Components and linked controls

| Type | Behavior |
| --- | --- |
| `card`, `metrics`, `table` | Explanations, summary figures, and exact comparisons |
| `chart` | Numeric bars, including negative values; optional `calculatorId` and arithmetic expressions bind bars to inputs |
| `calculator` | Bounded number fields or sliders with immediate derived outputs |
| `checklist`, `timeline` | Local planning selections and ordered time entries |
| `group`, `grid` | Child component IDs composed in a vertical group or responsive two/three column layout |
| `tabs`, `disclosure` | Keyboard accessible alternative views and optional detail; hidden content stays mounted |

Expressions support numbers, declared input identifiers, parentheses, and `+ - * / ^`. No JavaScript evaluation, calls, or property access is allowed. Invalid inputs receive field-specific accessible errors. Division by zero and non-finite results show an unavailable value and prevent submission. HTML/scripts are text. Illustrative values can be marked `Example data`; authored UI cannot invent canonical provenance or live status.

The catalog includes selection recipes and `INTELLIGENT_UI_SCENARIO_EXAMPLE`: a slider/number calculator, linked chart, plan tab, and assumptions disclosure.

## Saved interaction and agent feedback

Local drafts are keyed by authenticated account, conversation, assistant message, block, and component. The bounded store persists numeric edits, checkboxes, tabs, and disclosures. Compatible revisions preserve edits; removed fields and changed bounds reconcile values. Storage failures leave controls usable in memory. Unscoped embeds remain ephemeral. Drafts do not modify canonical tasks, approvals, or authored results.

Calculator/checklist buttons explicitly send validated scalar values through the existing authenticated user-message queue. Input changes alone send nothing. The UI awaits send admission, disables duplicate in-flight clicks, and presents delivery errors. Typed composer content and reply drafts are preserved. Feedback is user input; it does not authorize a payment, booking, or external effect.

## Canonical cloud surfaces

The SDK's governed `data-praxa.genui` surfaces retain their validated typed data in desktop transcript projection, alongside legacy text fallback. Native views provide coordinate map/list selection for places, section citations for research, shopping comparison/detail tabs, PDF field state, and authenticated artifact preview. The coordinate view has no external map tile provider. Remaining domains retain their fields, sources, observed revisions, warnings, and operation status.

An explicit canonical action click calls `invokePraxaGenUiAction`. The coordinator rereads the SDK materialized surface, resolves privileged resource and operation identifiers server-side, fences account/chat/surface revisions and expiry, and invokes the existing authenticated SDK action policy. The key is stable across remounts and lost responses. Uncertain original operations are reported without replay. Approval and browser takeover surfaces keep their dedicated owners; this UI never approves them. Artifact preview uses the existing authenticated reader and conversation ownership checks.

The canonical SDK send contract has no hidden per-turn UI instruction or capability field. Its existing governed surface path is supported, while automatic arbitrary catalog selection in that remote runtime still requires configuration by its owner. No user messages or saved agent profiles are silently rewritten to simulate that capability.

This is an app-owned implementation of the published pattern. ChatGPT's private compiler, model training, and complete component library are outside the public contract.
