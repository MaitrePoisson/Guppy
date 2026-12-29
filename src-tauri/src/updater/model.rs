// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::failure::Failure;
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Idle,
    Checking,
    Available,
    Downloading,
    Ready,
    Installing,
    Error,
    Disabled,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct UpdateState {
    pub status: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
    #[serde(rename = "checkedAt", skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<u64>,
}

impl UpdateState {
    pub(crate) fn of(status: Status) -> Self {
        Self { status, progress: None, version: None, error: None, kind: None, checked_at: None }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Available(Option<String>),
    NotAvailable,
    Progress(f64),
    Downloaded(Option<String>),
}

pub trait Feed {
    fn start_check(&mut self, run: u64);
    fn download(&mut self, run: u64);
    fn cancel(&mut self);
    fn install(&mut self) -> Result<(), Failure>;
}
