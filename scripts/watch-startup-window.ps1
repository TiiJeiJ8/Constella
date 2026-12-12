param([Parameter(Mandatory=$true)][string]$EvidenceDirectory)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ConstellaStartupWindowProbe {
    public static string LastWindows="";
    public delegate bool WindowCallback(IntPtr handle, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr handle, StringBuilder value, int capacity);
    public static bool Visible(uint target) {
        bool found=false;
        var observed=new StringBuilder();
        EnumWindows((handle, ignored) => {
            uint owner; GetWindowThreadProcessId(handle, out owner);
            var name=new StringBuilder(256); GetClassName(handle,name,name.Capacity);
            if(owner==target || name.ToString().StartsWith("Chrome_WidgetWin")) observed.Append(owner+":"+name+":"+IsWindowVisible(handle)+";");
            if(owner!=target || !IsWindowVisible(handle)) return true;
            if(name.ToString().StartsWith("Chrome_WidgetWin")){found=true;return false;}
            return true;
        },IntPtr.Zero);
        LastWindows=observed.ToString();
        return found;
    }
}
'@
$probeRoot = [System.IO.Path]::GetFullPath($EvidenceDirectory)
[System.IO.File]::WriteAllText((Join-Path $probeRoot 'native-probe-ready'), 'ready')
$probeDeadline = [DateTimeOffset]::UtcNow.AddSeconds(45)
$probePidFile = Join-Path $probeRoot 'native-probe-pid'
while (-not (Test-Path -LiteralPath $probePidFile)) {
    if ([DateTimeOffset]::UtcNow -gt $probeDeadline) { throw 'No owned application PID supplied' }
    Start-Sleep -Milliseconds 5
}
$probeProcessId = [uint32]([System.IO.File]::ReadAllText($probePidFile))
while (-not [ConstellaStartupWindowProbe]::Visible($probeProcessId)) {
    if ([DateTimeOffset]::UtcNow -gt $probeDeadline) {
        [System.IO.File]::WriteAllText((Join-Path $probeRoot 'native-window-diagnostic.txt'), [ConstellaStartupWindowProbe]::LastWindows)
        throw 'Owned main window never became visible'
    }
    Start-Sleep -Milliseconds 5
}
[System.IO.File]::WriteAllText((Join-Path $probeRoot 'native-window-visible.json'), (@{
    epochMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    processId = $probeProcessId
    scope = 'Win32 visible top-level Chromium window, polling every 5ms; OS scheduling adds uncertainty'
} | ConvertTo-Json -Compress))
