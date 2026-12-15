type Schema = Record<string, any>;
const object = (value: unknown): Schema | undefined => value != null && typeof value === "object" && !Array.isArray(value) ? value as Schema : undefined;

/** Only opt-in first-party schemas are normalized. Third-party contracts remain unchanged. */
export function strictFunctionSchema(value: unknown): Schema {
  const root = object(value);
  if (root?.type !== "object") throw new Error("Strict function parameters must have an object root.");
  const visit = (node: unknown): unknown => {
    const schema = object(node);
    if (schema == null) return node;
    const result: Schema = { ...schema };
    // Responses rejects uniqueItems; keep it on the original schema for local validation.
    delete result.uniqueItems;
    for (const keyword of ["oneOf", "allOf"]) if (schema[keyword] != null) throw new Error(`Strict function schemas do not support ${keyword}; provide an explicit supported contract.`);
    if (Object.hasOwn(schema, "const")) {
      if (Array.isArray(schema.enum) && !schema.enum.some((entry: unknown) => JSON.stringify(entry) === JSON.stringify(schema.const))) throw new Error("Strict function schema const contradicts its enum.");
      result.enum = [schema.const];
      delete result.const;
    }
    if (Array.isArray(result.enum)) {
      if (result.enum.length === 0) throw new Error("Strict function enums must contain at least one value.");
      const types = result.enum.map((entry: unknown) => entry === null ? "null" : typeof entry === "number" && Number.isFinite(entry) ? "number" : typeof entry === "string" || typeof entry === "boolean" ? typeof entry : undefined);
      if (types.some((type: unknown) => type == null)) throw new Error("Strict function enums and constants must contain JSON primitive values.");
      if (result.type == null) {
        if (new Set(types).size !== 1) throw new Error("A mixed strict function enum requires an explicit supported type union.");
        result.type = types[0] === "number" && result.enum.every(Number.isInteger) ? "integer" : types[0];
      }
    }
    if (Array.isArray(schema.anyOf)) result.anyOf = schema.anyOf.map(visit);
    for (const keyword of ["$defs", "definitions"]) if (object(schema[keyword])) result[keyword] = Object.fromEntries(Object.entries(schema[keyword]).map(([key, child]) => [key, visit(child)]));
    if (schema.items != null) result.items = visit(schema.items);
    if (schema.type === "object" || object(schema.properties)) {
      if (schema.additionalProperties != null && schema.additionalProperties !== false) throw new Error("Strict function schemas cannot discard an open property contract.");
      const properties = object(schema.properties) ?? {};
      const required = new Set(Array.isArray(schema.required) ? schema.required : []);
      result.properties = Object.fromEntries(Object.entries(properties).map(([key, child]) => {
        const normalized = visit(child);
        return [key, required.has(key) ? normalized : { anyOf: [normalized, { type: "null" }] }];
      }));
      result.required = Object.keys(properties);
      result.additionalProperties = false;
    }
    return result;
  };
  return visit(root) as Schema;
}

/** Remove only nulls introduced for originally optional fields, retaining real nullable data. */
export function restoreOptionalArguments(value: unknown, original: unknown): unknown {
  const schema = object(original);
  if (schema == null) return value;
  if (Array.isArray(value)) return value.map(item => restoreOptionalArguments(item, schema.items));
  const input = object(value), properties = object(schema.properties);
  if (input == null || properties == null) return value;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return Object.fromEntries(Object.entries(input).flatMap(([key, item]) => {
    const child = object(properties[key]);
    const nullable = child?.type === "null" || child?.const === null || (Array.isArray(child?.enum) && child.enum.includes(null)) || (Array.isArray(child?.type) && child.type.includes("null")) || ["anyOf", "oneOf"].some(keyword => Array.isArray(child?.[keyword]) && child[keyword].some((branch: any) => branch?.type === "null"));
    if (item === null && !required.has(key) && child != null && !nullable) return [];
    return [[key, restoreOptionalArguments(item, child)]];
  }));
}

/** Validate the common JSON Schema vocabulary locally before any executor sees arguments.
 * Unknown extension keywords stay the responsibility of the original tool executor. */
export function validateFunctionArguments(value: unknown, rawSchema: unknown): string | undefined {
  const root = object(rawSchema);
  if (root == null) return "Tool parameters do not define an object schema.";
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const visit = (input: unknown, raw: unknown, path: string, depth: number): string | undefined => {
    if (depth > 64) return `${path}: schema nesting limit exceeded`;
    if (raw === false) return `${path}: value is not allowed`;
    if (raw === true) return undefined;
    const schema = object(raw);
    if (schema == null) return undefined;
    if (typeof schema.$ref === "string") {
      if (!schema.$ref.startsWith("#/")) return `${path}: external schema references are not executable`;
      let reference: any = root;
      for (const key of schema.$ref.slice(2).split("/")) reference = reference?.[key.replaceAll("~1", "/").replaceAll("~0", "~")];
      return reference == null ? `${path}: unresolved schema reference` : visit(input, reference, path, depth + 1);
    }
    if (schema.const !== undefined && !equal(input, schema.const)) return `${path}: unexpected constant`;
    if (Array.isArray(schema.enum) && !schema.enum.some((item: unknown) => equal(item, input))) return `${path}: value is not in the allowed set`;
    for (const keyword of ["anyOf", "oneOf", "allOf"]) {
      if (!Array.isArray(schema[keyword])) continue;
      const count = schema[keyword].filter((branch: unknown) => visit(input, branch, path, depth + 1) == null).length;
      if (keyword === "anyOf" ? count === 0 : keyword === "oneOf" ? count !== 1 : count !== schema[keyword].length) return `${path}: value does not match ${keyword}`;
    }
    const types = Array.isArray(schema.type) ? schema.type : typeof schema.type === "string" ? [schema.type] : [];
    const matches = (type: string) => type === "null" ? input === null : type === "array" ? Array.isArray(input) : type === "object" ? object(input) != null : type === "integer" ? typeof input === "number" && Number.isInteger(input) : type === "number" ? typeof input === "number" && Number.isFinite(input) : typeof input === type;
    if (types.length > 0 && !types.some(matches)) return `${path}: expected ${types.join(" or ")}`;
    if (typeof input === "string") {
      if (Number.isFinite(schema.minLength) && input.length < schema.minLength) return `${path}: string is too short`;
      if (Number.isFinite(schema.maxLength) && input.length > schema.maxLength) return `${path}: string is too long`;
      if (typeof schema.pattern === "string") { try { if (!new RegExp(schema.pattern).test(input)) return `${path}: string does not match pattern`; } catch { return `${path}: invalid schema pattern`; } }
    }
    if (typeof input === "number") {
      if ((Number.isFinite(schema.minimum) && input < schema.minimum) || (Number.isFinite(schema.exclusiveMinimum) && input <= schema.exclusiveMinimum)) return `${path}: number is below minimum`;
      if ((Number.isFinite(schema.maximum) && input > schema.maximum) || (Number.isFinite(schema.exclusiveMaximum) && input >= schema.exclusiveMaximum)) return `${path}: number exceeds maximum`;
    }
    if (Array.isArray(input)) {
      if (Number.isFinite(schema.minItems) && input.length < schema.minItems) return `${path}: too few items`;
      if (Number.isFinite(schema.maxItems) && input.length > schema.maxItems) return `${path}: too many items`;
      if (schema.uniqueItems === true && new Set(input.map(item => JSON.stringify(item))).size !== input.length) return `${path}: duplicate items`;
      for (let index = 0; index < input.length; index++) { const error = visit(input[index], schema.items, `${path}[${index}]`, depth + 1); if (error) return error; }
    }
    const inputObject = object(input);
    if (inputObject != null) {
      const properties = object(schema.properties) ?? {};
      for (const key of Array.isArray(schema.required) ? schema.required : []) if (!Object.hasOwn(inputObject, key)) return `${path}.${key}: required field is missing`;
      for (const [key, item] of Object.entries(inputObject)) {
        if (!Object.hasOwn(properties, key) && schema.additionalProperties === false) return `${path}.${key}: unknown field`;
        const error = visit(item, Object.hasOwn(properties, key) ? properties[key] : schema.additionalProperties, `${path}.${key}`, depth + 1);
        if (error) return error;
      }
    }
    return undefined;
  };
  return visit(value, root, "arguments", 0);
}
