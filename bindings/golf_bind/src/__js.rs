/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! What the generated JavaScript wrappers call: errors, colours and lists.

use wasm_bindgen::JsValue;

use crate::api;

/// A class whose lists are taken as the list class `List`.
pub trait HasList {
    type List;
}

/// A list class: its values.
pub trait JsItems {
    type Api;
    fn items(&self) -> Vec<Self::Api>;
}

/// How several of a class are given: its list class where it has one, otherwise an array.
pub trait VecOut {
    type Api;
    type Out;
    fn wrap(items: Vec<Self::Api>) -> Self::Out;
}

/// The tolerance `value` gives: a `Tolerance`, a number of millimetres, which must be finite and
/// above zero, or the default where it is `undefined`. Any other value is an error.
pub fn tolerance(operation: &'static str, value: &JsValue) -> Result<api::Tolerance, JsValue> {
    if value.is_undefined() {
        return Ok(api::Tolerance::Default);
    }
    if let Some(mm) = value.as_f64() {
        return crate::__convert::tolerance(operation, mm).map_err(error);
    }
    // wasm-bindgen checks the class of an argument a closure borrows, and throws before the
    // closure runs where it is not a `Tolerance`; that is the only error the call can give, and it
    // is reported as an invalid argument. The closure runs during the call, so the borrow ends
    // with it.
    let mut found = None;
    let refused = {
        let mut receive = |tolerance: &crate::js::Tolerance| found = Some(tolerance.0);
        let callback = wasm_bindgen::closure::ScopedClosure::<
            dyn FnMut(&crate::js::Tolerance),
        >::borrow_mut_aborting(&mut receive);
        let function: &js_sys::Function =
            wasm_bindgen::JsCast::unchecked_ref(callback.as_js_value());
        function.call1(&JsValue::UNDEFINED, value).is_err()
    };
    match (refused, found) {
        (false, Some(tolerance)) => Ok(tolerance),
        _ => Err(error(crate::__convert::invalid(
            operation,
            "a tolerance is a number of millimetres or a Tolerance",
        ))),
    }
}

/// The error as a JavaScript `Error` named `GolfError`, with `kind`, `operation` and `entities`,
/// and for kind `Opened` also `part` and `sheets`.
pub fn error(e: api::ModelError) -> JsValue {
    let err = js_sys::Error::new(&e.to_string());
    err.set_name("GolfError");
    let entities = e
        .entities
        .iter()
        .map(|id| JsValue::from(id.to_string()))
        .collect::<js_sys::Array>();
    // Setting properties on a new `Error` does not fail.
    let _ = js_sys::Reflect::set(&err, &"kind".into(), &format!("{:?}", e.kind).into());
    let _ = js_sys::Reflect::set(&err, &"operation".into(), &e.operation.into());
    let _ = js_sys::Reflect::set(&err, &"entities".into(), &entities);
    if let Some(opened) = e.opened {
        let (part, sheets) = api::Opened::take(opened);
        let sheets = sheets
            .into_iter()
            .map(|sheet| JsValue::from(crate::js::Sheet::from(sheet)))
            .collect::<js_sys::Array>();
        let _ = js_sys::Reflect::set(&err, &"part".into(), &crate::js::Part::from(part).into());
        let _ = js_sys::Reflect::set(&err, &"sheets".into(), &sheets);
    }
    err.into()
}

/// A colour as red, green, blue and, where one was given, opacity.
pub fn colour_array(c: api::Colour) -> Vec<f64> {
    [c.red, c.green, c.blue]
        .into_iter()
        .chain(c.alpha)
        .map(f64::from)
        .collect()
}

/// A JavaScript function given each phase's name as it starts, or nothing.
pub struct Callback(pub Option<js_sys::Function>);

impl golf_session::Events for Callback {
    fn progress(&mut self, phase: golf_live_protocol::Phase) {
        if let Some(f) = &self.0 {
            // A throw in the function does not stop the work.
            let _ = f.call1(&JsValue::NULL, &JsValue::from_str(phase.name()));
        }
    }
}

/// Copies a list of byte arrays, rejecting values that are not Uint8Array instances.
pub fn byte_arrays(
    operation: &'static str,
    arrays: js_sys::Array,
) -> Result<Vec<Vec<u8>>, JsValue> {
    use wasm_bindgen::JsCast;
    arrays
        .iter()
        .map(|value| {
            value
                .dyn_into::<js_sys::Uint8Array>()
                .map(|bytes| bytes.to_vec())
                .map_err(|_| {
                    error(crate::__convert::invalid(
                        operation,
                        "mesh bytes must be Uint8Array values",
                    ))
                })
        })
        .collect()
}
