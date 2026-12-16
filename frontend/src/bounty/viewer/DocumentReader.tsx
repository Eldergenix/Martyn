import { createElement, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Minus, Plus, Search } from "lucide-react";
import { readDocument, type Preview } from "./documentFormats";
import { useReadingPosition, useTabField } from "../TabState";
import "./document-reader.css";

export function DocumentReader({ file }: { file: File }) {
  const [result, setResult] = useState<{ file: File; content: Preview | string }>();
  useEffect(() => {
    let active = true;
    void readDocument(file).then(content => {
      if (active) setResult({ file, content });
    }, error => {
      if (active) setResult({ file, content: error?.name === "Error" ? error.message : "Unable to preview this file." });
    });
    return () => { active = false; };
  }, [file]);

  if (result?.file !== file) return <p className="vwMessage" role="status">Opening document…</p>;
  if (typeof result.content === "string") return <p className="vwMessage" role="alert">{result.content}</p>;
  return result.content.kind === "table" ? <TablePreview rows={result.content.rows}/> : <WordPreview body={result.content.body}/>;
}

const pageSize = 50;
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function TablePreview({ rows }: { rows: string[][] }) {
  const [query, setQuery] = useTabField("query", "");
  const [page, setPage] = useTabField("page", 0);
  const [header, setHeader] = useTabField("header", true);
  const [sort, setSort] = useTabField<{ column: number; descending: boolean } | undefined>("sort", undefined);
  const position = useReadingPosition<HTMLDivElement>("table:" + page);
  const labels = useMemo(() => Array.from({ length: rows.reduce((n, row) => Math.max(n, row.length), 0) },
    (_, i) => (header && rows[0][i]?.trim()) || "Column " + (i + 1)), [rows, header]);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const indices: number[] = [];
    for (let i = Number(header); i < rows.length; i++) {
      if (!needle || rows[i].some(value => value.toLowerCase().includes(needle))) indices.push(i);
    }
    if (sort) indices.sort((a, b) => {
      const left = rows[a][sort.column] ?? "", right = rows[b][sort.column] ?? "";
      const numbers = left.trim() && right.trim() && isFinite(Number(left)) && isFinite(Number(right));
      const delta = numbers ? Number(left) - Number(right) : byName.compare(left, right);
      return sort.descending ? -delta : delta;
    });
    return indices;
  }, [rows, header, query, sort]);

  const start = page * pageSize;
  const end = Math.min(start + pageSize, matches.length);
  return <>
    <div className="vwTools">
      <label className="vwUrl"><Search/><input type="search" aria-label="Filter rows" placeholder="Filter rows" value={query}
        onChange={e => { setQuery(e.target.value); setPage(0); }}/></label>
      <label className="drHeader"><input type="checkbox" checked={header} onChange={e => { setHeader(e.target.checked); setPage(0); }}/>Header row</label>
    </div>
    <div ref={position} className="scroll drTable" tabIndex={0} aria-label="Table preview" key={page}>
      <table>
        <thead><tr><th scope="col">#</th>{labels.map((label, i) => {
          const active = sort?.column === i;
          return <th key={i} scope="col" aria-sort={!active ? "none" : sort.descending ? "descending" : "ascending"}>
            <button type="button" title={"Sort by " + label} onClick={() => {
              setSort(active && sort.descending ? undefined : { column: i, descending: active });
              setPage(0);
            }}>
              <span>{label}</span>{active && (sort.descending ? <ArrowDown/> : <ArrowUp/>)}
            </button>
          </th>;
        })}</tr></thead>
        <tbody>{matches.slice(start, end).map(index => <tr key={index}>
          <th scope="row">{index + 1 - Number(header)}</th>
          {labels.map((_, i) => <td key={i}>{rows[index][i]}</td>)}
        </tr>)}</tbody>
      </table>
      {!matches.length && <p role="status">{query ? "No rows match this filter." : "No data below the header."}</p>}
    </div>
    <div className="vwTools drFooter">
      <span className="vwCounter" role="status">{matches.length ? (start + 1) + "–" + end + " of " : ""}{matches.length.toLocaleString()} rows · {labels.length} columns</span>
      <span className="spacer"/>
      <button className="icon" title="Previous rows" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft/></button>
      <button className="icon" title="Next rows" disabled={end >= matches.length} onClick={() => setPage(page + 1)}><ChevronRight/></button>
    </div>
  </>;
}

const children = (node: Element, name: string) => Array.from(node.children).filter(child => child.localName === name);
const child = (node: Element | undefined, name: string) => node && children(node, name)[0];
function value(node?: Element) {
  return node?.getAttributeNS(node.namespaceURI, "val") ?? node?.getAttribute("w:val") ?? "";
}

function run(node: Element, index: number) {
  const properties = child(node, "rPr");
  function enabled(name: string) {
    const flag = child(properties, name);
    return !!flag && !/^(?:false|0|none|off)$/.test(value(flag));
  }
  if (enabled("vanish")) return null;
  const baseline = value(child(properties, "vertAlign"));
  const text = Array.from(node.children, part => {
    switch (part.localName) {
      case "t": return part.textContent;
      case "br": case "cr": return "\n";
      case "tab": return "\t";
      default: return "";
    }
  }).join("");
  return text && <span key={index} style={{
    fontWeight: enabled("b") ? 650 : undefined,
    fontStyle: enabled("i") ? "italic" : undefined,
    textDecoration: enabled("u") ? "underline" : enabled("strike") ? "line-through" : undefined,
    verticalAlign: baseline === "superscript" ? "super" : baseline === "subscript" ? "sub" : undefined,
    fontSize: baseline === "superscript" || baseline === "subscript" ? ".78em" : undefined,
  }}>{text}</span>;
}

function paragraph(node: Element, index: number) {
  const properties = child(node, "pPr");
  const style = value(child(properties, "pStyle"));
  const level = style.match(/^heading\s*([1-6])$/i)?.[1];
  const tag = level ? "h" + level : /^title$/i.test(style) ? "h1" : "p";
  const alignment = value(child(properties, "jc"));
  const runs = Array.from(node.getElementsByTagName("*")).filter(part => part.localName === "r");
  return createElement(tag, {
    key: index, className: child(properties, "numPr") || /^ListBullet/i.test(style) ? "drBullet" : undefined,
    style: { textAlign: alignment === "center" || alignment === "right" ? alignment : undefined },
  }, runs.map(run));
}

function WordPreview({ body }: { body: Element }) {
  const [zoom, setZoom] = useTabField("zoom", 100);
  const position = useReadingPosition<HTMLDivElement>("word");
  const blocks = useMemo(() => Array.from(body.children, (node, i) => {
    if (node.localName === "p") return paragraph(node, i);
    if (node.localName !== "tbl") return null;
    return <div className="drWordTable" key={i}><table><tbody>
      {children(node, "tr").map((row, j) => {
        const Cell = child(child(row, "trPr"), "tblHeader") ? "th" : "td";
        return <tr key={j}>{children(row, "tc").map((cell, k) =>
          <Cell key={k} colSpan={Math.min(100, Math.max(1, Number(value(child(child(cell, "tcPr"), "gridSpan"))) || 1))}>
            {children(cell, "p").map(paragraph)}
          </Cell>)}</tr>;
      })}
    </tbody></table></div>;
  }), [body]);
  if (!body.textContent?.trim() || !blocks.some(Boolean))
    return <p className="vwMessage" role="status">This document has no text to preview.</p>;
  return <>
    <div className="vwTools">
      <span className="vwCounter">Text and tables</span><span className="spacer"/>
      <button className="icon" title="Zoom out" disabled={zoom <= 75} onClick={() => setZoom(zoom - 25)}><Minus/></button>
      <button className="vwZoom" title="Reset zoom" onClick={() => setZoom(100)}>{zoom}%</button>
      <button className="icon" title="Zoom in" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}><Plus/></button>
    </div>
    <div ref={position} className="scroll vwDocument" tabIndex={0} aria-label="Document preview">
      <article className="drWord" style={{ fontSize: 14 * zoom / 100 }}>{blocks}</article>
    </div>
  </>;
}
