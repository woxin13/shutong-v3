//! Unified error type for 数统 V3.0.
//!
//! Every command returns `Result<T, AppError>`; `AppError` serializes to
//! `{ code, message, detail? }` so the frontend can display `message` directly.

use serde::Serialize;
use std::fmt;

/// Application level error with a stable machine code and a human (Chinese) message.
#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    /// Creates an error with a code and a message.
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_string(), message: message.into(), detail: None }
    }

    /// Attaches an English detail string.
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    pub fn import(message: impl Into<String>) -> Self {
        Self::new("E_IMPORT", message)
    }
    pub fn io(message: impl Into<String>) -> Self {
        Self::new("E_IO", message)
    }
    pub fn state(message: impl Into<String>) -> Self {
        Self::new("E_STATE", message)
    }
    pub fn validation(message: impl Into<String>) -> Self {
        Self::new("E_VALIDATION", message)
    }
    pub fn formula(message: impl Into<String>, pos: usize) -> Self {
        let m: String = message.into();
        Self::new("E_FORMULA", format!("位置 {}：{}", pos, m)).with_detail(format!("pos={}", pos))
    }
    pub fn algo(message: impl Into<String>) -> Self {
        Self::new("E_ALGO", message)
    }
    pub fn cancelled() -> Self {
        Self::new("E_CANCELLED", "已取消")
    }
    pub fn project(message: impl Into<String>) -> Self {
        Self::new("E_PROJECT", message)
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("E_INTERNAL", message)
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::io(format!("读写失败：{}", e))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::new("E_PROJECT", format!("JSON 解析失败：{}", e))
    }
}

impl From<csv::Error> for AppError {
    fn from(e: csv::Error) -> Self {
        AppError::import(format!("CSV 解析失败：{}", e))
    }
}

impl From<anyhow::Error> for AppError {
    fn from(e: anyhow::Error) -> Self {
        AppError::internal(e.to_string())
    }
}
