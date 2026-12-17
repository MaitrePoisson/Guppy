# Migrating from Electron to Tauri

## User data

On first launch, Guppy copies `bookmarks.json`, `history.json`, `settings.json`, `downloads.json` and `session.json` from the old Electron folder (`%APPDATA%\Guppy`) to the application data folder (`%APPDATA%\org.guppy.browser`). A file already present in the new folder is never overwritten.

File formats are unchanged: old bookmarks (no type, no folders) and old history entries (no title) are normalized when read. `settings.json` gains `discardAfterMinutes` (0 = never, 1440 at most, 30 by default).

## What is not migrated

- Cookies and site storage (`localStorage`, `IndexedDB`): they belong to the web engine and cannot be converted, so you have to sign in to sites again.

The `GUPPY_USER_DATA` environment variable replaces the data folder (tests, isolated profiles); no migration happens then.
