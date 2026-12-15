export interface OnePasswordInvocation {
  readonly file: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

export const ONEPASSWORD_WINDOWS_REQUEST_ENV = "SAND_ONEPASSWORD_REQUEST";

// https://support.1password.com/verify-download/ documents the earlier signing
// certificates and the stable subscriber identity EKU used by Trusted Signing.
export const ONEPASSWORD_WINDOWS_CERTIFICATE_SHA256 = [
  "FA3D247EB500F5900A063FF371533E8F7371C282E06D2A718E8E42D722F979CC",
  "141DD87B2B231211F1440849798007DF621DE6EB3DAB985BC964EE9704C4A1C1",
] as const;
export const ONEPASSWORD_WINDOWS_SUBSCRIBER_EKU = "1.3.6.1.4.1.311.97.661420558.769123285.207353056.500447802";

/** Quote an argv entry for CreateProcess, without passing it through a shell. */
export function quoteWindowsArgument(argument: string): string {
  if (argument.includes("\0")) throw new TypeError("A 1Password argument contains a null character.");
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, "$1$1")}"`;
}

const WINDOWS_JOB_SOURCE = String.raw`
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class SandOnePasswordJob {
  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimits {
    public long ProcessTime, JobTime;
    public uint Flags;
    public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
    public uint ActiveProcesses;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct IoCounters { public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes; }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimits {
    public BasicLimits Basic;
    public IoCounters Io;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetInformationJobObject(IntPtr job, int informationClass, ref ExtendedLimits limits, uint size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  public static IntPtr Install() {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    ExtendedLimits limits = new ExtendedLimits();
    limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimits))) ||
        !AssignProcessToJobObject(job, GetCurrentProcess())) {
      int error = Marshal.GetLastWin32Error();
      CloseHandle(job);
      throw new Win32Exception(error);
    }
    // The launcher keeps this non-inheritable handle until it exits. Its CLI
    // child joins the job automatically and is killed if Node cancels the
    // launcher, times it out, or closes it after an output-limit failure.
    return job;
  }
}`;

/**
 * Windows has no recovered sand-op-launcher. Use the OS PowerShell host to
 * verify Authenticode while holding a read-only, non-delete-sharing file lock,
 * then invoke the same file through CreateProcess. No execution-policy bypass,
 * unsigned-CLI fallback, PATH launcher lookup, or shell interpolation is used.
 */
export function windowsOnePasswordInvocation(
  powerShellPath: string,
  opPath: string,
  args: readonly string[] | null,
): OnePasswordInvocation {
  const payload = JSON.stringify({
    path: opPath,
    commandLine: args == null ? null : args.map(quoteWindowsArgument).join(" "),
    pins: ONEPASSWORD_WINDOWS_CERTIFICATE_SHA256,
    subscriberEku: ONEPASSWORD_WINDOWS_SUBSCRIBER_EKU,
  });
  // Keeping data out of -EncodedCommand prevents long Windows paths from
  // exhausting CreateProcess's command-line limit. Individual environment
  // variable values still have their own Windows limit, including the null.
  if (payload.length >= 32767) throw new RangeError("The 1Password invocation exceeds the Windows environment value limit.");
  const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  $requestJson = [Environment]::GetEnvironmentVariable('${ONEPASSWORD_WINDOWS_REQUEST_ENV}', 'Process')
  [Environment]::SetEnvironmentVariable('${ONEPASSWORD_WINDOWS_REQUEST_ENV}', $null, 'Process')
  if ([string]::IsNullOrEmpty($requestJson)) { throw 'Missing CLI request' }
  $request = $requestJson | ConvertFrom-Json
  $requestJson = $null
  Add-Type -TypeDefinition @'
${WINDOWS_JOB_SOURCE}
'@
  $job = [SandOnePasswordJob]::Install()
  $locked = [IO.File]::Open($request.path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try {
    $signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $request.path
    if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate) { throw 'Untrusted CLI signature' }
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try { $fingerprint = [BitConverter]::ToString($sha256.ComputeHash($signature.SignerCertificate.RawData)).Replace('-', '') }
    finally { $sha256.Dispose() }
    $identityMatches = @($signature.SignerCertificate.EnhancedKeyUsageList.ObjectId) -contains $request.subscriberEku
    if ($request.pins -notcontains $fingerprint -and -not $identityMatches) { throw 'Unexpected CLI publisher' }
    if ($null -eq $request.commandLine) { $exitCode = 0 }
    else {
      $start = New-Object Diagnostics.ProcessStartInfo
      $start.FileName = $request.path
      $start.Arguments = $request.commandLine
      $start.UseShellExecute = $false
      $start.CreateNoWindow = $true
      $start.RedirectStandardInput = $true
      $process = [Diagnostics.Process]::Start($start)
      try {
        $process.StandardInput.Close()
        $process.WaitForExit()
        $exitCode = $process.ExitCode
      } finally { $process.Dispose() }
    }
  } finally { $locked.Dispose() }
  [Environment]::Exit($exitCode)
} catch {
  [Console]::Error.WriteLine('The secure 1Password CLI signature or execution could not be verified.')
  [Environment]::Exit(1)
}`;
  return { file: powerShellPath, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], env: { [ONEPASSWORD_WINDOWS_REQUEST_ENV]: payload } };
}
