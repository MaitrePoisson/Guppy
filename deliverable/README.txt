Guppy 1.2.0 — a minimalist web browser (Electron)

Windows (64-bit) — installer (recommended)
  1. Run GuppySetup.exe (the wizard is in French; no administrator rights needed).
  2. Choose the folder (default: %LOCALAPPDATA%\Programs\Guppy), click Install, keep "Run Guppy" ticked.
  3. Shortcuts named "Guppy" are created on the Desktop and in the Start Menu.
  Update: from 1.2.0 on, Guppy updates itself; moving from 1.1.0 is manual (run this GuppySetup.exe, it installs over the old version).
  Uninstall: Settings > Apps > Installed apps > Guppy > Uninstall. Your data is kept.
  Windows SmartScreen may show a warning while the installer is not digitally signed ("More info" > "Run anyway"); see docs/SIGNING.md.

Windows (64-bit) — no installation
  Unzip Guppy-win-x64.zip into any folder and run Guppy.exe.

Language: English or French, asked at first launch; change it in Settings > Language (stored in settings.json).
Data: %APPDATA%\Guppy (bookmarks, history, downloads list, settings, tabs; HTTP passwords are never saved). Delete this folder to start from scratch.
New: Ctrl+F find, Ctrl+Shift+B bookmarks bar, Ctrl+J downloads, Ctrl+N new window, Ctrl+Shift+PageUp/PageDown move a tab; import/export bookmarks on guppy://bookmarks.
Updates: checked automatically (Settings > Updates to turn off); see docs/UPDATES.md.
Shortcuts and test checklist: TEST_GUIDE.md at the project root. macOS and Linux: see README.md (npm run dist:mac / dist:linux).
