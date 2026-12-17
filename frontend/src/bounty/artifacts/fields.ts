export const severities = ["Critical", "High", "Medium", "Low", "Info"] as const;
export const validations = ["Pending", "Validated", "Rejected"] as const;

export type FindingState = {
  level: typeof severities[number] | "Unrated";
  validation: typeof validations[number];
};

export type ArtifactFields = {
  severity?: typeof severities[number];
  validation?: typeof validations[number];
  findingType?: string;
  cve?: string;
  cwe?: string;
  proofReference?: string;
  audit?: string;
  research?: string;
};

export const references = {
  cve: "CVE", cwe: "CWE", proofReference: "PoC reference", audit: "Audit reference", research: "Known research",
} as const;
export const referenceKeys = Object.keys(references) as (keyof typeof references)[];
