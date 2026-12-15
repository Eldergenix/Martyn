import { contextReferenceDataAttributes, type ContextReferenceChipMetadata } from "./context-reference-model";
import { MessageLink } from "./message-link";
import { nativeReferenceDisplayLabel, nativeReferencePath, parseNativeReferenceMetadata } from "./native-reference-metadata";

export function isBrowserSkillLink(href: string): boolean {
  return href.length <= 32_768 && /^browser-skill:/iu.test(href) && !/[\u0000-\u0020\u007f]/u.test(href);
}

/** Native nKc deliberately yields to the ordinary link renderer. A saved
 * browser-skill atom uses its exact serializer's authored prompt label. */
export function NativeBrowserSkillMessageReference({ attrs }: { readonly attrs: ContextReferenceChipMetadata }) {
  const native = parseNativeReferenceMetadata(attrs.nativeMetadata);
  const label = `@${nativeReferenceDisplayLabel(native) ?? attrs.label ?? ""}`;
  const href = native == null ? null : nativeReferencePath(native);
  const data = contextReferenceDataAttributes(attrs);
  delete data.title;
  return <span {...data}>{href ? <MessageLink href={href}>{label}</MessageLink> : label}</span>;
}
