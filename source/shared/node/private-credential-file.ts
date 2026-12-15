import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";

// The path is supplied as data, never interpolated into PowerShell source.
const WINDOWS_CREDENTIAL_ACL_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$acl = Microsoft.PowerShell.Security\\Get-Acl -LiteralPath $env:GROK_BOT_CREDENTIAL_PATH
$raw = [System.Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object {
  [ordered]@{
    sid = $_.IdentityReference.Value
    type = $_.AccessControlType.ToString()
    inheritOnly = [bool]($_.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly)
  }
})
$hasDacl = $null -ne $raw.DiscretionaryAcl
$knownAceTypes = $hasDacl
if ($hasDacl) {
  foreach ($ace in $raw.DiscretionaryAcl) {
    if ($ace.AceType -ne [System.Security.AccessControl.AceType]::AccessAllowed -and $ace.AceType -ne [System.Security.AccessControl.AceType]::AccessDenied) {
      $knownAceTypes = $false
    }
  }
  $knownAceTypes = $knownAceTypes -and ($raw.DiscretionaryAcl.Count -eq $rules.Count)
}
[ordered]@{
  currentUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  ownerSid = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
  hasDacl = $hasDacl
  knownAceTypes = $knownAceTypes
  rules = $rules
} | ConvertTo-Json -Compress -Depth 4
`;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isPrivateWindowsCredentialAcl(value: unknown): boolean {
  const acl = asRecord(value);
  if (acl == null || typeof acl.currentUserSid !== "string" || !/^S-1-\d+(?:-\d+)+$/.test(acl.currentUserSid) || acl.ownerSid !== acl.currentUserSid || acl.hasDacl !== true || acl.knownAceTypes !== true || !Array.isArray(acl.rules) || acl.rules.length === 0) return false;
  // SYSTEM and Administrators already control the machine, like root on POSIX.
  const trusted = new Set([acl.currentUserSid, "S-1-5-18", "S-1-5-32-544"]);
  return acl.rules.every(raw => {
    const rule = asRecord(raw);
    if (rule == null || typeof rule.sid !== "string" || !/^S-1-\d+(?:-\d+)+$/.test(rule.sid) || (rule.type !== "Allow" && rule.type !== "Deny") || typeof rule.inheritOnly !== "boolean") return false;
    // Deny rules only remove access. Inherit-only rules do not apply to this file.
    return rule.type === "Deny" || rule.inheritOnly || trusted.has(rule.sid);
  });
}

export function isPrivateCredentialFile(path: string): boolean {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    if (process.platform !== "win32") return (stat.mode & 0o077) === 0;
    // Node's Windows mode bits do not represent the NTFS ACL.
    const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || "C:\\Windows";
    const output = execFileSync(join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WINDOWS_CREDENTIAL_ACL_SCRIPT, "utf16le").toString("base64"),
    ], {
      env: { ...process.env, GROK_BOT_CREDENTIAL_PATH: path },
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
      timeout: 3_000, maxBuffer: 64 * 1024,
    });
    return isPrivateWindowsCredentialAcl(JSON.parse(output.trim().replace(/^\uFEFF/, "")));
  } catch { return false; }
}
