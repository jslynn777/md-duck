// Both website languages share these verified release files and checksums.
// Deployment still requires full public download verification before activation.
export const release = {
  "version": "0.2.0",
  "status": "published",
  "repositoryUrl": "https://github.com/jslynn777/md-duck",
  "sourceUrl": "https://mdduck.com/downloads/MD-Duck-0.2.0-Corresponding-Source.tar.gz",
  "checksumsUrl": "https://mdduck.com/downloads/MD-Duck-0.2.0-SHA256SUMS.txt",
  "artifacts": [
    {
      "kind": "mac-dmg",
      "label": "Mac DMG",
      "platform": "macOS 13+ · Apple Silicon arm64",
      "url": "https://mdduck.com/downloads/MD-Duck-0.2.0-macOS-arm64.dmg",
      "size": "141.8 MiB",
      "sha256": "2aebe2b253e359065fdbb58b2704fe224af576072133e5f8b62af393287027a3"
    },
    {
      "kind": "windows-setup",
      "label": "Windows Setup",
      "platform": "Windows 10+ · x64",
      "url": "https://mdduck.com/downloads/MD-Duck-0.2.0-Windows-x64-Setup.exe",
      "size": "125.9 MiB",
      "sha256": "2e799756ade8c9334138c83112c2fe70cb3d2f3b0fe465241dd77524c9b803e3"
    }
  ]
} as {
  version: string;
  status: 'preparing' | 'published';
  repositoryUrl: string | null;
  sourceUrl: string | null;
  checksumsUrl: string | null;
  artifacts: { kind: 'mac-dmg' | 'windows-setup'; label: string; platform: string; url: string; size: string; sha256: string }[];
};
