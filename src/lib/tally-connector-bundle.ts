import fs from "fs";
import path from "path";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function buildZip(files: Array<{ name: string; content: string | Buffer }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes =
      typeof file.content === "string"
        ? encoder.encode(file.content)
        : new Uint8Array(file.content);
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatBytes([...localParts, ...centralParts, eocd]);
}

export interface ConnectorBundleParams {
  crmBaseUrl: string;
  connectorToken: string;
  companyName: string;
  companyCode: string;
  tallyUrl: string;
  backupFolderPath: string;
  backupAutoDetect: boolean;
  pollIntervalSeconds: number;
}

export function buildOneClickConnectorZip(params: ConnectorBundleParams): Uint8Array {
  const safeSlug = params.companyCode.replace(/[^A-Za-z0-9_-]/g, "") || "COMPANY";
  const connectorSrcPath = path.join(process.cwd(), "scripts", "tally-connector", "connector.mjs");
  const connectorMjs = fs.readFileSync(connectorSrcPath, "utf8");

  const configJson = JSON.stringify(
    {
      crmBaseUrl: params.crmBaseUrl.replace(/\/$/, ""),
      connectorToken: params.connectorToken,
      tallyUrl: params.tallyUrl.replace(/\/$/, ""),
      tallyCompanyName: "",
      backupFolderPath: params.backupFolderPath || "C:\\TallyPrime\\Data\\Backups",
      backupAutoDetect: params.backupAutoDetect,
      pollIntervalSeconds: Math.max(15, params.pollIntervalSeconds || 60),
    },
    null,
    2
  );

  const safeBackupDirForBat = (params.backupFolderPath || "C:\\TallyPrime\\Data\\Backups").replace(
    /[%&|^<>"]/g,
    ""
  );
  const startupName = `NFVS-Tally-Connector-${safeSlug}.vbs`;

  const installBat = `@echo off
setlocal
title NFVS CRM - One-Click TallyPrime Connector Setup (${safeSlug})
cd /d "%~dp0"

echo ====================================================================
echo   NFVS CRM One-Click TallyPrime Connector Setup
echo   Company: ${params.companyName.replace(/[%&|^<>"]/g, "")}
echo   CRM URL: ${params.crmBaseUrl.replace(/\/$/, "")}
echo ====================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed on this PC.
  echo Please install Node.js LTS from https://nodejs.org and double-click this file again.
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

if not exist "${safeBackupDirForBat}" (
  echo [1/4] Creating backup folder: ${safeBackupDirForBat}
  mkdir "${safeBackupDirForBat}" >nul 2>&1
) else (
  echo [1/4] Backup folder ready: ${safeBackupDirForBat}
)

echo [2/4] Enabling automatic background startup on Windows login...
set "STARTUP_VBS=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\${startupName}"
(
  echo Set WshShell = CreateObject("WScript.Shell"^)
  echo WshShell.CurrentDirectory = "%~dp0"
  echo WshShell.Run "node ""%~dp0connector.mjs""", 0, False
) > "%STARTUP_VBS%"

echo [3/4] Running live connection check with TallyPrime & CRM...
echo.
node connector.mjs --once
if errorlevel 1 (
  echo.
  echo ====================================================================
  echo   [CHECK FAILED] The live test did not complete cleanly.
  echo   Please review the message above before continuing:
  echo   - Make sure TallyPrime is open with a company loaded
  echo   - Make sure Port 9000 is enabled (F1 -^> Settings -^> Connectivity)
  echo   - Make sure config.json has crmBaseUrl = ${params.crmBaseUrl.replace(/\/$/, "")}
  echo ====================================================================
  echo.
)

echo [4/4] Starting background TallyPrime sync agent...
wscript.exe "%STARTUP_VBS%"

echo.
echo ====================================================================
echo   DONE! The connector is now running silently in the background
echo   and will start automatically whenever you log in to Windows.
echo.
echo   - Open TallyPrime and enable Port 9000 if not already enabled:
echo     F1 -^> Settings -^> Connectivity -^> Client/Server -^> Both / 9000
echo   - To stop later: double-click Stop-Connector.bat
echo   - To remove auto-start: double-click Uninstall-AutoStart.bat
echo ====================================================================
pause
`;

  const stopBat = `@echo off
title Stop NFVS TallyPrime Connector (${safeSlug})
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='node.exe'\\" | Where-Object { $_.CommandLine -like '*connector.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host ('Stopped connector PID ' + $_.ProcessId) }"
echo Done.
pause
`;

  const uninstallBat = `@echo off
title Remove NFVS TallyPrime Auto-Start (${safeSlug})
set "STARTUP_VBS=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\${startupName}"
if exist "%STARTUP_VBS%" (
  del /f /q "%STARTUP_VBS%"
  echo Removed auto-start entry: %STARTUP_VBS%
) else (
  echo Auto-start entry was not installed.
)
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='node.exe'\\" | Where-Object { $_.CommandLine -like '*connector.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Done.
pause
`;

  const readmeTxt = `NFVS CRM — One-Click TallyPrime Connector (${params.companyName})
=================================================================

Your connector is ALREADY pre-configured for:
  CRM URL:       ${params.crmBaseUrl.replace(/\/$/, "")}
  Tally URL:     ${params.tallyUrl.replace(/\/$/, "")}
  Backup Folder: ${params.backupFolderPath || "C:\\TallyPrime\\Data\\Backups"}

How to Connect (2 Simple Steps):
1. Make sure TallyPrime is open with your company loaded, and Port 9000 is enabled:
   F1 (Help) -> Settings -> Connectivity -> Client/Server Configuration -> Both / Port 9000
2. Unzip this entire folder (e.g. C:\\NFVS-Tally-Connector\\) and double-click:
   Install-And-Start.bat

That's it! It automatically:
- Creates the backup folder if missing
- Connects your open TallyPrime company & imports ledgers
- Syncs approved CRM vouchers & auto-uploads Tally backups
- Starts automatically in the background whenever Windows boots

Keep config.json private — it contains your company's connector token.
`;

  const toCrlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

  return buildZip([
    { name: "connector.mjs", content: connectorMjs },
    { name: "config.json", content: configJson },
    { name: "Install-And-Start.bat", content: toCrlf(installBat) },
    { name: "Stop-Connector.bat", content: toCrlf(stopBat) },
    { name: "Uninstall-AutoStart.bat", content: toCrlf(uninstallBat) },
    { name: "README.txt", content: toCrlf(readmeTxt) },
  ]);
}
