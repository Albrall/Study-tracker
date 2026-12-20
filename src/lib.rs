//! WASM FFI layer.
//!
//! The JavaScript glue (`app.js`) drives everything through these exports:
//! input strings arrive as `(ptr, len)` pairs into memory allocated with
//! [`alloc`], output strings are written to an internal buffer readable
//! via [`out_ptr`]/[`out_len`].

mod model;
mod render;

use model::State;
use std::cell::RefCell;

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::new());
    static OUT: RefCell<Vec<u8>> = RefCell::new(Vec::new());
}

fn set_out(s: &str) {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.clear();
        o.extend_from_slice(s.as_bytes());
    });
}

fn read_str(ptr: *const u8, len: usize) -> String {
    if ptr.is_null() || len == 0 {
        return String::new();
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    String::from_utf8_lossy(bytes).into_owned()
}

// ---------------------------------------------------------------------------
// memory plumbing
// ---------------------------------------------------------------------------

/// Allocate `len` bytes of wasm memory for JS to fill in.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len);
    let ptr = v.as_mut_ptr();
    std::mem::forget(v);
    ptr
}

/// Free a buffer previously returned by [`alloc`].
#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        unsafe {
            drop(Vec::from_raw_parts(ptr, 0, len));
        }
    }
}

/// Pointer to the current output string (UTF-8). Valid until the next
/// output-producing call.
#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

/// Length in bytes of the current output string.
#[no_mangle]
pub extern "C" fn out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

// ---------------------------------------------------------------------------
// state operations
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn set_status(id: u32, status: u32) {
    STATE.with(|s| s.borrow_mut().set_status(id, status));
}

#[no_mangle]
pub extern "C" fn set_note(id: u32, ptr: *const u8, len: usize) {
    let note = read_str(ptr, len);
    STATE.with(|s| s.borrow_mut().set_note(id, note));
}

#[no_mangle]
pub extern "C" fn set_search(ptr: *const u8, len: usize) {
    let q = read_str(ptr, len);
    STATE.with(|s| s.borrow_mut().search = q);
}

/// `-1` = all systems, `0..=2` = Cardiology / Pulmonary / Hematology.
#[no_mangle]
pub extern "C" fn set_filter_system(v: i32) {
    STATE.with(|s| s.borrow_mut().filter_system = if (-1..=2).contains(&v) { v } else { -1 });
}

/// `-1` = all days, `1..=5` = suggested day.
#[no_mangle]
pub extern "C" fn set_filter_day(v: i32) {
    STATE.with(|s| s.borrow_mut().filter_day = if (-1..=5).contains(&v) { v } else { -1 });
}

/// `-1` = all statuses, `0..=2` = لم يبدأ / جاري / مكتمل.
#[no_mangle]
pub extern "C" fn set_filter_status(v: i32) {
    STATE.with(|s| s.borrow_mut().filter_status = if (-1..=2).contains(&v) { v } else { -1 });
}

#[no_mangle]
pub extern "C" fn reset_all() {
    STATE.with(|s| *s.borrow_mut() = State::new());
}

// ---------------------------------------------------------------------------
// outputs
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn render_rows() {
    let html = STATE.with(|s| render::rows(&s.borrow()));
    set_out(&html);
}

#[no_mangle]
pub extern "C" fn render_summary() {
    let html = STATE.with(|s| render::summary(&s.borrow()));
    set_out(&html);
}

#[no_mangle]
pub extern "C" fn stats_json() {
    let j = STATE.with(|s| render::stats_json(&s.borrow()));
    set_out(&j);
}

#[no_mangle]
pub extern "C" fn export_json() {
    let j = STATE.with(|s| render::export_json(&s.borrow()));
    set_out(&j);
}

#[no_mangle]
pub extern "C" fn serialize_state() {
    let s = STATE.with(|st| st.borrow().serialize());
    set_out(&s);
}

#[no_mangle]
pub extern "C" fn deserialize_state(ptr: *const u8, len: usize) {
    let src = read_str(ptr, len);
    let st = State::deserialize(&src);
    STATE.with(|s| *s.borrow_mut() = st);
}

#[cfg(test)]
mod ffi_tests {
    use super::*;

    fn read_out() -> String {
        let len = out_len();
        if len == 0 {
            return String::new();
        }
        let slice = unsafe { std::slice::from_raw_parts(out_ptr(), len) };
        String::from_utf8_lossy(slice).into_owned()
    }

    fn pass_string(s: &str) -> (*mut u8, usize) {
        let bytes = s.as_bytes();
        if bytes.is_empty() {
            return (std::ptr::null_mut(), 0);
        }
        let ptr = alloc(bytes.len());
        unsafe {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        }
        (ptr, bytes.len())
    }

    #[test]
    fn ffi_status_flow() {
        set_status(1, 2);
        set_status(3, 1);
        stats_json();
        assert!(read_out().contains("\"done\":1"));
        assert!(read_out().contains("\"doing\":1"));
        reset_all();
        stats_json();
        assert!(read_out().contains("\"done\":0"));
    }

    #[test]
    fn ffi_strings_roundtrip() {
        let (p, l) = pass_string("mها");
        set_search(p, l);
        dealloc(p, l);
        render_rows();
        assert!(read_out().contains("empty-state"));

        let (p2, l2) = pass_string("COPD");
        set_search(p2, l2);
        dealloc(p2, l2);
        render_rows();
        assert_eq!(read_out().matches("<div class=\"row ").count(), 1);

        // empty string clears the search
        set_search(std::ptr::null(), 0);
        render_rows();
        assert_eq!(read_out().matches("<div class=\"row ").count(), 23);
    }

    #[test]
    fn ffi_serialize_roundtrip() {
        let (p, l) = pass_string("note from js");
        set_note(5, p, l);
        dealloc(p, l);
        set_status(5, 2);
        serialize_state();
        let saved = read_out();
        assert!(saved.starts_with("v3\n"));

        reset_all();
        stats_json();
        assert!(read_out().contains("\"done\":0"));

        let (p2, l2) = pass_string(&saved);
        deserialize_state(p2, l2);
        dealloc(p2, l2);
        stats_json();
        assert!(read_out().contains("\"done\":1"));

        let (p3, l3) = pass_string("note from js");
        render_rows();
        let html = read_out();
        assert!(html.contains("value=\"note from js\""));
        dealloc(p3, l3);
    }

    #[test]
    fn ffi_filters_clamp_out_of_range() {
        set_filter_day(99);
        assert_eq!(model::State::new().filter_day, -1); // clamp target sanity
        // verify via rendering: day 99 would show nothing if not clamped
        render_rows();
        assert_eq!(read_out().matches("<div class=\"row ").count(), 23);
        set_filter_day(-5);
        render_rows();
        assert_eq!(read_out().matches("<div class=\"row ").count(), 23);
        set_filter_day(5);
        render_rows();
        assert_eq!(read_out().matches("<div class=\"row ").count(), 4);
        set_filter_day(-1);
    }
}
