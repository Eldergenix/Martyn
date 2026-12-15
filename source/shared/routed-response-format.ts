/** Internal extraction contract. Ordinary chat remains natural language. */
export interface RoutedJsonSchemaFormat {
  readonly type: "json_schema";
  readonly name: string;
  readonly strict: true;
  readonly schema: Record<string, unknown>;
}
