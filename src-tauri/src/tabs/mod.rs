// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
mod address;
mod build;
mod events;
mod fullscreen;
mod layout;
mod lifecycle;
mod model;
mod session;
mod split_view;
mod status;
mod switch;

pub use address::{display_title, id_of_label, is_error_page, shown_url, start_url, tab_label, tidy_url, WELCOME};
pub use build::create;
pub use events::{emit_update, emit_update_all, navigation_started};
pub use fullscreen::page_covers_window;
#[cfg(feature = "e2e")]
pub use fullscreen::set_html_fullscreen;
pub use layout::{areas, areas_full, exclusive, resized, sync, sync_all, Area, UI_HEIGHT};
#[cfg(feature = "e2e")]
pub use layout::SYNC_PASSES;
pub use lifecycle::{activate, close, close_others, is_fresh_extra, retire, transfer};
pub use model::{Tab, TabList};
pub use session::{open_session, save_session, window_closed};
pub use split_view::{pane_focused, split_close, split_drag, split_info, split_open, split_reset, split_toggle};
pub use status::{apply_zoom, crashed, is_latest_navigation, is_superseded, load_failed, mark_stopped, reconcile, reopen, states, supersede, take_stopped, trust, untrust, update, visited, window_for, window_of_tab};
pub use switch::{close_active, cycle, cycled, move_to, nth, open_internal, shift, toggle_bookmark, toggle_pin};
