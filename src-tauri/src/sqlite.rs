// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use std::ffi::{c_char, c_int, c_void, CString};
use std::path::Path;
use std::ptr::null_mut;

const OK: c_int = 0;
const ROW: c_int = 100;
const DONE: c_int = 101;
const READ_WRITE: c_int = 2;
#[cfg(test)]
const CREATE: c_int = 4;

#[link(name = "winsqlite3")]
unsafe extern "system" {
    fn sqlite3_open_v2(filename: *const c_char, db: *mut *mut c_void, flags: c_int, vfs: *const c_char) -> c_int;
    fn sqlite3_prepare_v2(db: *mut c_void, sql: *const c_char, bytes: c_int, statement: *mut *mut c_void, tail: *mut *const c_char) -> c_int;
    fn sqlite3_step(statement: *mut c_void) -> c_int;
    fn sqlite3_column_text(statement: *mut c_void, column: c_int) -> *const u8;
    fn sqlite3_column_blob(statement: *mut c_void, column: c_int) -> *const u8;
    fn sqlite3_column_bytes(statement: *mut c_void, column: c_int) -> c_int;
    fn sqlite3_column_int64(statement: *mut c_void, column: c_int) -> i64;
    fn sqlite3_finalize(statement: *mut c_void) -> c_int;
    fn sqlite3_close(db: *mut c_void) -> c_int;
}

pub struct Database(*mut c_void);

pub struct Row(*mut c_void);

impl Row {
    pub fn text(&self, column: i32) -> String {
        unsafe {
            let start = sqlite3_column_text(self.0, column);
            if start.is_null() {
                return String::new();
            }
            let length = sqlite3_column_bytes(self.0, column).max(0) as usize;
            String::from_utf8_lossy(std::slice::from_raw_parts(start, length)).into_owned()
        }
    }

    pub fn bytes(&self, column: i32) -> Vec<u8> {
        unsafe {
            let start = sqlite3_column_blob(self.0, column);
            if start.is_null() {
                return Vec::new();
            }
            let length = sqlite3_column_bytes(self.0, column).max(0) as usize;
            std::slice::from_raw_parts(start, length).to_vec()
        }
    }

    pub fn number(&self, column: i32) -> i64 {
        unsafe { sqlite3_column_int64(self.0, column) }
    }
}

impl Database {
    pub fn open(path: &Path) -> Option<Database> {
        Self::with_flags(path, READ_WRITE)
    }

    #[cfg(test)]
    pub fn create(path: &Path) -> Option<Database> {
        Self::with_flags(path, READ_WRITE | CREATE)
    }

    fn with_flags(path: &Path, flags: c_int) -> Option<Database> {
        let name = CString::new(path.to_str()?).ok()?;
        let mut db = null_mut();
        let status = unsafe { sqlite3_open_v2(name.as_ptr(), &mut db, flags, std::ptr::null()) };
        let database = Database(db);
        (status == OK).then_some(database)
    }

    pub fn each(&self, sql: &str, mut visit: impl FnMut(&Row)) -> Option<()> {
        let sql = CString::new(sql).ok()?;
        let mut statement = null_mut();
        if unsafe { sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut statement, null_mut()) } != OK {
            return None;
        }
        let row = Row(statement);
        let status = loop {
            let status = unsafe { sqlite3_step(statement) };
            if status != ROW {
                break status;
            }
            visit(&row);
        };
        unsafe { sqlite3_finalize(statement) };
        (status == DONE).then_some(())
    }
}

impl Drop for Database {
    fn drop(&mut self) {
        unsafe { sqlite3_close(self.0) };
    }
}
