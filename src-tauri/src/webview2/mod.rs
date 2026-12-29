// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
mod attach;
mod audio;
mod auth;
mod cdp;
mod context_menu;
mod downloads;
mod failure;
mod find;
mod focus;
mod fullscreen;
mod history;
mod keys;
mod lockdown;
mod main_thread;
mod permissions;
mod processes;
mod requests;
mod script;

pub use attach::attach;
pub use audio::set_muted;
pub use auth::{challenge_field, watch_auth};
pub use cdp::call;
#[cfg(feature = "e2e")]
pub use cdp::subscriptions;
pub use cdp::{subscribe, unsubscribe};
pub use context_menu::{edit, watch_context_menu, MenuRequest};
pub use downloads::{control_download, watch_downloads};
pub use failure::{forget_tab, note_download_nav};
pub use find::{find_start, find_step, find_stop};
#[cfg(feature = "e2e")]
pub use focus::container;
pub use focus::{has_focus, raise, watch_lost_focus};
pub use fullscreen::watch_fullscreen;
pub use history::{back_past_error, back_to, refresh, run, Op};
#[cfg(test)]
pub use keys::{chord_name, chord_name_in};
pub use keys::watch_accelerators;
#[cfg(feature = "e2e")]
pub use lockdown::lock_down_state;
pub use lockdown::{lock_down, memory_target};
pub use permissions::{permission_name, release_permissions};
pub use processes::{processes, source};
pub use requests::{clear_cache, clear_data, watch_requests, Data};
pub use main_thread::{retry, READY_ATTEMPTS, READY_WAIT};
pub use script::{execute_script, watch_wheel, DENIED_QUERIES, HIDE_TAURI, WHEEL_ZOOM};
