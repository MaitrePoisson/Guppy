Guppy - a minimalist web browser (Tauri, WebView2)

Windows (64-bit) - installer (recommended)
  1. Run GuppySetup.exe (the wizard is in French; no administrator rights needed).
  2. Choose the folder (default: %LOCALAPPDATA%\Guppy), click Install, keep "Run Guppy" ticked.
  3. Shortcuts named "Guppy" are created on the Desktop and in the Start Menu.
  Update: Guppy updates itself; an installed 1.2.0 is replaced in place by this installer, which keeps your data.
  Uninstall: Settings > Apps > Installed apps > Guppy > Uninstall. Your data is kept, unless you tick "Delete the application data".
  Windows SmartScreen may show a warning while the installer is not digitally signed ("More info" > "Run anyway"); see docs/SIGNING.md.

Windows (64-bit) - no installation
  Unzip Guppy-win-x64.zip into any folder and run Guppy.exe. Requires the Microsoft Edge WebView2 Runtime (included in Windows 11 and up-to-date Windows 10). Data stays in %APPDATA%\org.guppy.browser, like the installed version.

Language: English or French, asked at first launch; change it in Settings > Language (stored in settings.json).
Data: %APPDATA%\org.guppy.browser (bookmarks, history, downloads list, settings, tabs; HTTP passwords are never saved). Delete this folder to start from scratch.
Updates: checked automatically (Settings > Updates to turn off); see docs/UPDATES.md.
Shortcuts and test checklist: TEST_GUIDE.md at the project root.
License: source-available, non-commercial, copyright Maître Poisson (see the LICENSE file installed with Guppy). Browsing with Guppy is allowed to everyone, at work included; commercial use needs written permission.
