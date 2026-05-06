#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(target_os = "windows")]
pub mod windows;

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub mod unsupported;

#[cfg(target_os = "macos")]
pub use macos as current;
#[cfg(target_os = "windows")]
pub use windows as current;
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub use unsupported as current;
