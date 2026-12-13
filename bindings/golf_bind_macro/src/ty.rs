/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! The type table: each type a description may use, how it is passed in Python and JavaScript, and
//! how it is converted.

use proc_macro2::Ident;
use proc_macro2::TokenStream;
use quote::format_ident;
use quote::quote;
use syn::GenericArgument;
use syn::PathArguments;
use syn::Type;
use syn::spanned::Spanned;

/// A type of a description's argument or result.
#[derive(Clone)]
pub enum Ty {
    Unit,
    F64,
    Bool,
    Str,
    Usize,
    U32,
    /// `Point3` or `Vector3`.
    P3,
    /// `Point2` or `Vector2`.
    P2,
    Colour,
    Id,
    Bytes,
    /// A JavaScript typed array retained by reference, without copying its elements.
    JsF64Array,
    /// A wrapped class or enumeration, by its binding name. By reference it is a class, by value
    /// an enumeration.
    Class {
        name: Ident,
        by_ref: bool,
    },
    /// A class taken by `&mut`, whose method may change it, such as a run.
    ClassMut(Ident),
    /// `&mut dyn Events`: a callable in Python and a function in JavaScript, called with each
    /// phase's name as it starts. It may be left out.
    Events,
    /// `Selector<api::X>`, by the binding name of `X`: a `Filter`, or in Python also a callable
    /// given each `X` that returns whether it matches.
    Selector(Ident),
    /// Read-only Boolean tools, passed as `Vec<&api::Part>`.
    PartRefs,
    /// `Tolerance`, written without its module: a `Tolerance` or a number of millimetres, given
    /// to the description as `api::Tolerance`. Written with its module it is the class.
    Tolerance,
    Vec(Box<Ty>),
    Opt(Box<Ty>),
    Tuple(Vec<Ty>),
    Array(Box<Ty>, usize),
    Result(Box<Ty>),
}

fn first_generic(segment: &syn::PathSegment) -> syn::Result<&Type> {
    match &segment.arguments {
        PathArguments::AngleBracketed(args) => args
            .args
            .iter()
            .find_map(|a| match a {
                GenericArgument::Type(t) => Some(t),
                _ => None,
            })
            .ok_or_else(|| syn::Error::new(segment.span(), "expected a type argument")),
        _ => Err(syn::Error::new(segment.span(), "expected a type argument")),
    }
}

/// The table's entry for a type written in a description.
pub fn classify(ty: &Type) -> syn::Result<Ty> {
    match ty {
        Type::Reference(r) if r.mutability.is_some() => match &*r.elem {
            Type::TraitObject(t)
                if t.bounds.iter().any(|b| match b {
                    syn::TypeParamBound::Trait(t) => {
                        t.path.segments.last().is_some_and(|s| s.ident == "Events")
                    }
                    _ => false,
                }) =>
            {
                Ok(Ty::Events)
            }
            elem => match classify(elem)? {
                Ty::Class { name, .. } => Ok(Ty::ClassMut(name)),
                _ => Err(syn::Error::new(
                    ty.span(),
                    "only a class or `dyn Events` is taken by `&mut`",
                )),
            },
        },
        Type::Reference(r) => match classify(&r.elem)? {
            Ty::Class { name, .. } => Ok(Ty::Class { name, by_ref: true }),
            _ => Err(syn::Error::new(
                ty.span(),
                "only a class is taken by reference; write other types by value",
            )),
        },
        Type::Tuple(t) if t.elems.is_empty() => Ok(Ty::Unit),
        Type::Tuple(t) => t
            .elems
            .iter()
            .map(classify)
            .collect::<syn::Result<_>>()
            .map(Ty::Tuple),
        Type::Array(a) => {
            let len = match &a.len {
                syn::Expr::Lit(syn::ExprLit {
                    lit: syn::Lit::Int(n),
                    ..
                }) => n.base10_parse()?,
                _ => return Err(syn::Error::new(a.len.span(), "expected a literal length")),
            };
            Ok(Ty::Array(Box::new(classify(&a.elem)?), len))
        }
        Type::Path(p) => {
            let segment = p
                .path
                .segments
                .last()
                .ok_or_else(|| syn::Error::new(ty.span(), "expected a type"))?;
            Ok(match segment.ident.to_string().as_str() {
                "Float64Array" if p.path.segments.first().is_some_and(|s| s.ident == "js_sys") => {
                    Ty::JsF64Array
                }
                "f64" => Ty::F64,
                "bool" => Ty::Bool,
                "String" => Ty::Str,
                "usize" => Ty::Usize,
                "u32" => Ty::U32,
                "Point3" | "Vector3" => Ty::P3,
                "Point2" | "Vector2" => Ty::P2,
                "Colour" => Ty::Colour,
                "EntityId" => Ty::Id,
                "Tolerance" if p.path.segments.len() == 1 => Ty::Tolerance,
                "Vec" => match first_generic(segment)? {
                    Type::Path(inner) if inner.path.is_ident("u8") => Ty::Bytes,
                    inner => match classify(inner)? {
                        ty if ty.is_part_ref() => Ty::PartRefs,
                        Ty::Class { by_ref: true, .. } => {
                            return Err(syn::Error::new(
                                ty.span(),
                                "write a list of classes as `Vec<api::X>`, by value",
                            ));
                        }
                        Ty::Class { name, .. } => {
                            Ty::Vec(Box::new(Ty::Class { name, by_ref: true }))
                        }
                        inner => Ty::Vec(Box::new(inner)),
                    },
                },
                "Option" => Ty::Opt(Box::new(classify(first_generic(segment)?)?)),
                "Result" => Ty::Result(Box::new(classify(first_generic(segment)?)?)),
                "Selector" => match classify(first_generic(segment)?)? {
                    Ty::Class { name, .. } => Ty::Selector(name),
                    _ => {
                        return Err(syn::Error::new(ty.span(), "expected a selector of a class"));
                    }
                },
                // A selection of `X` is the class `XList`.
                "ShapeList" => match classify(first_generic(segment)?)? {
                    Ty::Class { name, .. } => Ty::Class {
                        name: format_ident!("{}List", name),
                        by_ref: false,
                    },
                    _ => {
                        return Err(syn::Error::new(
                            ty.span(),
                            "expected a selection of a class",
                        ));
                    }
                },
                // A class is written with its module, as `api::X`, so a stray name is not taken
                // for one.
                _ if p.path.segments.len() > 1 => Ty::Class {
                    name: segment.ident.clone(),
                    by_ref: false,
                },
                other => {
                    return Err(syn::Error::new(
                        ty.span(),
                        format!(
                            "`{other}` is not in the type table: numbers are `f64`, `usize` or \
                             `u32`, text is `String`, and a class is written with its module, as \
                             `api::X`"
                        ),
                    ));
                }
            })
        }
        _ => Err(syn::Error::new(
            ty.span(),
            "this type is not in the type table",
        )),
    }
}

impl Ty {
    pub fn is_part(&self) -> bool {
        matches!(self, Ty::Class { name, .. } if name == "Part")
    }

    pub fn is_part_ref(&self) -> bool {
        self.is_part() && matches!(self, Ty::Class { by_ref: true, .. })
    }

    /// Whether the argument may be left out without a default: an `Option`, or events.
    pub fn is_option(&self) -> bool {
        matches!(self, Ty::Opt(_) | Ty::Events)
    }

    pub fn py_arg(&self) -> syn::Result<TokenStream> {
        Ok(match self {
            Ty::JsF64Array => return Err(unsupported("a Python argument")),
            Ty::F64 => quote!(f64),
            Ty::Bool => quote!(bool),
            Ty::Str | Ty::Id => quote!(::std::string::String),
            Ty::Usize => quote!(i64),
            Ty::U32 => quote!(u32),
            Ty::P3 | Ty::P2 => quote!(::std::vec::Vec<f64>),
            Ty::Colour => quote!(::std::vec::Vec<::core::option::Option<f64>>),
            Ty::Bytes => quote!(&[u8]),
            Ty::PartRefs => quote!(crate::__py::PartTools<'_>),
            Ty::Tolerance => quote!(crate::__py::ToleranceArg),
            Ty::Class { name, by_ref: true } => quote!(&crate::py::#name),
            Ty::Class {
                name,
                by_ref: false,
            } => quote!(crate::py::#name),
            Ty::ClassMut(name) => quote!(&mut crate::py::#name),
            Ty::Events => quote!(::core::option::Option<::pyo3::Py<::pyo3::PyAny>>),
            Ty::Selector(_) => quote!(crate::__py::FilterOrFunction),
            Ty::Vec(inner) => match &**inner {
                Ty::Bytes => quote!(::std::vec::Vec<::std::vec::Vec<u8>>),
                Ty::Class { name, .. } => {
                    quote!(<crate::py::#name as crate::__py::HasMany>::Many)
                }
                other => {
                    let inner = other.py_arg()?;
                    quote!(::std::vec::Vec<#inner>)
                }
            },
            Ty::Opt(inner) => {
                let inner = inner.py_arg()?;
                quote!(::core::option::Option<#inner>)
            }
            Ty::Unit | Ty::Tuple(_) | Ty::Array(..) | Ty::Result(_) => {
                return Err(unsupported("a Python argument"));
            }
        })
    }

    /// The description's default `d` as a Python argument, for the method's signature.
    pub fn py_default(&self, d: &syn::Expr) -> syn::Result<TokenStream> {
        Ok(match self {
            Ty::F64 | Ty::Bool | Ty::U32 | Ty::Str => quote!(#d),
            Ty::Usize => quote!((#d) as i64),
            Ty::P3 | Ty::P2 => quote!((#d).to_array().to_vec()),
            Ty::Tolerance => {
                quote!(<crate::__py::ToleranceArg as ::core::convert::From<_>>::from(#d))
            }
            Ty::Class {
                name,
                by_ref: false,
            } => quote!(<crate::py::#name as ::core::convert::From<_>>::from(#d)),
            _ => return Err(unsupported("a default")),
        })
    }

    /// Converts the Python argument `e` to the description's type. May use `?`. `name` is the
    /// method's name, which names the operation in an error.
    pub fn py_from(&self, e: &TokenStream, name: &str) -> TokenStream {
        match self {
            Ty::Usize => quote!(crate::__convert::whole(#name, #e).map_err(crate::__py::error)?),
            Ty::P3 => quote!(crate::__convert::vector3(#name, &#e).map_err(crate::__py::error)?),
            Ty::P2 => quote!(crate::__convert::vector2(#name, &#e).map_err(crate::__py::error)?),
            Ty::Colour => quote!(crate::__py::colour(#name, &#e)?),
            Ty::Id => quote!(crate::__convert::entity_id(#name, &#e).map_err(crate::__py::error)?),
            Ty::Tolerance => quote!(#e.tolerance(#name).map_err(crate::__py::error)?),
            Ty::Bytes => quote!(#e.to_vec()),
            Ty::Class { by_ref: true, .. } => quote!(&#e.0),
            Ty::Class { by_ref: false, .. } => quote!(::core::convert::Into::into(#e)),
            Ty::ClassMut(_) => quote!(&mut #e.0),
            Ty::Events => quote!(&mut crate::__py::Callback(#e)),
            Ty::Selector(item) => quote!(#e.selector::<_, crate::py::#item>(#name)),
            Ty::Vec(inner) => match &**inner {
                Ty::Class { .. } => quote!(#e.into_api()),
                Ty::Id => quote!(
                    #e.iter()
                        .map(|s| crate::__convert::entity_id(#name, s))
                        .collect::<::golf::modelling_api::Result<::std::vec::Vec<_>>>()
                        .map_err(crate::__py::error)?
                ),
                Ty::P3 => quote!(
                    #e.iter()
                        .map(|p| crate::__convert::vector3(#name, p))
                        .collect::<::golf::modelling_api::Result<::std::vec::Vec<_>>>()
                        .map_err(crate::__py::error)?
                ),
                Ty::P2 => quote!(
                    #e.iter()
                        .map(|p| crate::__convert::vector2(#name, p))
                        .collect::<::golf::modelling_api::Result<::std::vec::Vec<_>>>()
                        .map_err(crate::__py::error)?
                ),
                _ => quote!(#e),
            },
            Ty::Opt(inner) => {
                let v = quote!(__v);
                let conv = inner.py_from(&v, name);
                quote!(match #e {
                    ::core::option::Option::Some(__v) => ::core::option::Option::Some(#conv),
                    ::core::option::Option::None => ::core::option::Option::None,
                })
            }
            _ => quote!(#e),
        }
    }

    pub fn py_ret(&self) -> syn::Result<TokenStream> {
        Ok(match self {
            Ty::JsF64Array => return Err(unsupported("a Python result")),
            Ty::Unit => quote!(()),
            Ty::F64 => quote!(f64),
            Ty::Bool => quote!(bool),
            Ty::Str | Ty::Id => quote!(::std::string::String),
            Ty::Usize => quote!(usize),
            Ty::U32 => quote!(u32),
            Ty::P3 => quote!((f64, f64, f64)),
            Ty::P2 => quote!((f64, f64)),
            Ty::Colour => quote!(crate::__py::ColourTuple),
            Ty::Bytes => quote!(::std::borrow::Cow<'static, [u8]>),
            Ty::Class { name, .. } => quote!(crate::py::#name),
            Ty::Vec(inner) => {
                let inner = inner.py_ret()?;
                quote!(::std::vec::Vec<#inner>)
            }
            Ty::Opt(inner) => {
                let inner = inner.py_ret()?;
                quote!(::core::option::Option<#inner>)
            }
            Ty::Tuple(items) => {
                let items = items
                    .iter()
                    .map(Ty::py_ret)
                    .collect::<syn::Result<Vec<_>>>()?;
                quote!((#(#items,)*))
            }
            Ty::Array(inner, n) => {
                let inner = inner.py_ret()?;
                quote!([#inner; #n])
            }
            Ty::Result(_) => return Err(unsupported("a nested result")),
            Ty::ClassMut(_) | Ty::Events | Ty::Selector(_) | Ty::PartRefs | Ty::Tolerance => {
                return Err(unsupported("a result"));
            }
        })
    }

    /// Converts the description's result `e` for Python. Never uses `?`.
    pub fn py_into(&self, e: &TokenStream) -> TokenStream {
        match self {
            Ty::P3 => quote!({ let __p = #e; (__p.x, __p.y, __p.z) }),
            Ty::P2 => quote!({ let __p = #e; (__p.x, __p.y) }),
            Ty::Colour => quote!(crate::__py::colour_tuple(#e)),
            Ty::Id => quote!(::std::string::ToString::to_string(&#e)),
            Ty::Bytes => quote!(::std::borrow::Cow::Owned(#e)),
            Ty::Class { name, .. } => {
                quote!(<crate::py::#name as ::core::convert::From<_>>::from(#e))
            }
            Ty::Vec(inner) => {
                let conv = inner.py_into(&quote!(__v));
                quote!(#e.into_iter().map(|__v| #conv).collect::<::std::vec::Vec<_>>())
            }
            Ty::Opt(inner) => {
                let conv = inner.py_into(&quote!(__v));
                quote!(#e.map(|__v| #conv))
            }
            Ty::Tuple(items) => {
                let names = (0..items.len())
                    .map(|i| format_ident!("__t{}", i))
                    .collect::<Vec<_>>();
                let convs = items
                    .iter()
                    .zip(&names)
                    .map(|(t, n)| t.py_into(&quote!(#n)))
                    .collect::<Vec<_>>();
                quote!({ let (#(#names,)*) = #e; (#(#convs,)*) })
            }
            Ty::Array(inner, _) => {
                let conv = inner.py_into(&quote!(__v));
                quote!(#e.map(|__v| #conv))
            }
            _ => quote!(#e),
        }
    }

    pub fn js_arg(&self) -> syn::Result<TokenStream> {
        Ok(match self {
            Ty::JsF64Array => quote!(::js_sys::Float64Array),
            Ty::F64 | Ty::Usize => quote!(f64),
            Ty::Bool => quote!(bool),
            Ty::Str | Ty::Id => quote!(::std::string::String),
            Ty::U32 => quote!(u32),
            Ty::P3 | Ty::P2 | Ty::Colour => quote!(::std::vec::Vec<f64>),
            Ty::PartRefs => quote!(&<crate::js::Part as crate::__js::HasList>::List),
            Ty::Tolerance => quote!(::wasm_bindgen::JsValue),
            Ty::Bytes => quote!(::std::vec::Vec<u8>),
            Ty::Class { name, by_ref: true } => quote!(&crate::js::#name),
            Ty::Class {
                name,
                by_ref: false,
            } => quote!(crate::js::#name),
            Ty::ClassMut(name) => quote!(&mut crate::js::#name),
            Ty::Events => quote!(::core::option::Option<::js_sys::Function>),
            Ty::Selector(_) => quote!(&crate::js::Filter),
            Ty::Vec(inner) => match &**inner {
                Ty::Bytes => quote!(::js_sys::Array),
                Ty::Class { name, .. } => quote!(&<crate::js::#name as crate::__js::HasList>::List),
                Ty::P3 | Ty::P2 => quote!(::std::vec::Vec<f64>),
                Ty::Id | Ty::Str => quote!(::std::vec::Vec<::std::string::String>),
                Ty::F64 => quote!(::std::vec::Vec<f64>),
                _ => return Err(unsupported("a JavaScript list argument")),
            },
            Ty::Opt(inner) => {
                if let Ty::Class { by_ref: true, .. } = **inner {
                    return Ok(quote!(::wasm_bindgen::JsValue));
                }
                let inner = inner.js_arg()?;
                quote!(::core::option::Option<#inner>)
            }
            Ty::Unit | Ty::Tuple(_) | Ty::Array(..) | Ty::Result(_) => {
                return Err(unsupported("a JavaScript argument"));
            }
        })
    }

    /// Converts the JavaScript argument `e`, named `name`, to the description's type. May use `?`.
    pub fn js_from(&self, e: &TokenStream, name: &str) -> TokenStream {
        match self {
            Ty::PartRefs => quote!(#e.0.iter().collect()),
            Ty::Usize => quote!(crate::__convert::count(#name, #e).map_err(crate::__js::error)?),
            Ty::P3 => quote!(crate::__convert::vector3(#name, &#e).map_err(crate::__js::error)?),
            Ty::P2 => quote!(crate::__convert::vector2(#name, &#e).map_err(crate::__js::error)?),
            Ty::Colour => quote!(crate::__convert::colour(#name, &#e).map_err(crate::__js::error)?),
            Ty::Id => quote!(crate::__convert::entity_id(#name, &#e).map_err(crate::__js::error)?),
            Ty::Tolerance => quote!(crate::__js::tolerance(#name, &#e)?),
            Ty::Class { by_ref: true, .. } => quote!(&*#e.0.borrow()),
            Ty::ClassMut(name) if name == "Part" => quote!(#e.0.get_mut()),
            Ty::ClassMut(_) => quote!(&mut #e.0),
            Ty::Events => quote!(&mut crate::__js::Callback(#e)),
            Ty::Selector(_) => quote!(crate::Selector::Filter(#e.0)),
            Ty::Class { by_ref: false, .. } => quote!(::core::convert::Into::into(#e)),
            Ty::Vec(inner) => match &**inner {
                Ty::Bytes => quote!(crate::__js::byte_arrays(#name, #e)?),
                Ty::Class { .. } => quote!(crate::__js::JsItems::items(#e)),
                Ty::P3 => quote!(
                    crate::__convert::points(#name, &#e, 3, crate::__convert::vector3)
                        .map_err(crate::__js::error)?
                ),
                Ty::P2 => quote!(
                    crate::__convert::points(#name, &#e, 2, crate::__convert::vector2)
                        .map_err(crate::__js::error)?
                ),
                Ty::Id => quote!(
                    #e.iter()
                        .map(|s| crate::__convert::entity_id(#name, s))
                        .collect::<::golf::modelling_api::Result<::std::vec::Vec<_>>>()
                        .map_err(crate::__js::error)?
                ),
                _ => quote!(#e),
            },
            Ty::Opt(inner) => {
                let conv = inner.js_from(&quote!(__v), name);
                quote!(match #e {
                    ::core::option::Option::Some(__v) => ::core::option::Option::Some(#conv),
                    ::core::option::Option::None => ::core::option::Option::None,
                })
            }
            _ => quote!(#e),
        }
    }

    pub fn js_ret(&self) -> syn::Result<TokenStream> {
        Ok(match self {
            Ty::JsF64Array => quote!(::js_sys::Float64Array),
            Ty::Unit => quote!(()),
            Ty::F64 => quote!(f64),
            Ty::Bool => quote!(bool),
            Ty::Str | Ty::Id => quote!(::std::string::String),
            Ty::Usize => quote!(usize),
            Ty::U32 => quote!(u32),
            Ty::P3 | Ty::P2 | Ty::Colour => quote!(::std::vec::Vec<f64>),
            Ty::Bytes => quote!(::std::vec::Vec<u8>),
            Ty::Class { name, .. } => quote!(crate::js::#name),
            Ty::Vec(inner) => match &**inner {
                Ty::Class { name, .. } => quote!(<crate::js::#name as crate::__js::VecOut>::Out),
                Ty::P3 | Ty::P2 | Ty::F64 | Ty::Usize => quote!(::std::vec::Vec<f64>),
                Ty::Array(item, _) if matches!(**item, Ty::U32) => quote!(::std::vec::Vec<u32>),
                Ty::U32 => quote!(::std::vec::Vec<u32>),
                Ty::Id | Ty::Str => quote!(::std::vec::Vec<::std::string::String>),
                _ => return Err(unsupported("a JavaScript list result")),
            },
            Ty::Opt(inner) => {
                let inner = inner.js_ret()?;
                quote!(::core::option::Option<#inner>)
            }
            // One flat array of numbers: tuples of points, and arrays of numbers or of arrays of
            // numbers, as `js_into` gives them.
            Ty::Tuple(items) if items.iter().all(|t| matches!(t, Ty::P3 | Ty::P2)) => {
                quote!(::std::vec::Vec<f64>)
            }
            Ty::Array(inner, _) if matches!(&**inner, Ty::F64) => quote!(::std::vec::Vec<f64>),
            Ty::Array(inner, _) if matches!(&**inner, Ty::Array(i, _) if matches!(**i, Ty::F64)) => {
                quote!(::std::vec::Vec<f64>)
            }
            Ty::Tuple(_) | Ty::Array(..) => return Err(unsupported("a JavaScript result")),
            Ty::Result(_) => return Err(unsupported("a nested result")),
            Ty::ClassMut(_) | Ty::Events | Ty::Selector(_) | Ty::PartRefs | Ty::Tolerance => {
                return Err(unsupported("a result"));
            }
        })
    }

    /// Converts the description's result `e` for JavaScript. Never uses `?`.
    pub fn js_into(&self, e: &TokenStream) -> TokenStream {
        match self {
            Ty::P3 => quote!(#e.to_array().to_vec()),
            Ty::P2 => quote!(#e.to_array().to_vec()),
            Ty::Colour => quote!(crate::__js::colour_array(#e)),
            Ty::Id => quote!(::std::string::ToString::to_string(&#e)),
            Ty::Class { name, .. } => {
                quote!(<crate::js::#name as ::core::convert::From<_>>::from(#e))
            }
            Ty::Vec(inner) => match &**inner {
                Ty::Class { name, .. } => {
                    quote!(<crate::js::#name as crate::__js::VecOut>::wrap(#e))
                }
                Ty::P3 | Ty::P2 => {
                    quote!(#e.iter().flat_map(|__p| __p.to_array()).collect::<::std::vec::Vec<f64>>())
                }
                Ty::Usize => {
                    quote!(#e.iter().map(|&__n| __n as f64).collect::<::std::vec::Vec<f64>>())
                }
                Ty::Array(..) => {
                    quote!(#e.iter().flatten().copied().collect::<::std::vec::Vec<_>>())
                }
                Ty::Id => quote!(
                    #e.iter().map(::std::string::ToString::to_string).collect::<::std::vec::Vec<_>>()
                ),
                _ => quote!(#e),
            },
            Ty::Opt(inner) => {
                let conv = inner.js_into(&quote!(__v));
                quote!(#e.map(|__v| #conv))
            }
            Ty::Tuple(items) => {
                let names = (0..items.len())
                    .map(|i| format_ident!("__t{}", i))
                    .collect::<Vec<_>>();
                let convs = items
                    .iter()
                    .zip(&names)
                    .map(|(t, n)| t.js_into(&quote!(#n)))
                    .collect::<Vec<_>>();
                quote!({
                    let (#(#names,)*) = #e;
                    [#(#convs),*].concat()
                })
            }
            Ty::Array(inner, _) => match &**inner {
                Ty::Array(..) => {
                    quote!(#e.iter().flatten().copied().collect::<::std::vec::Vec<f64>>())
                }
                _ => quote!(#e.to_vec()),
            },
            _ => quote!(#e),
        }
    }

    pub fn py_stub_arg(&self) -> String {
        match self {
            Ty::Vec(inner) => match &**inner {
                Ty::Class { name, .. } => format!("{name} | Sequence[{name}]"),
                other => format!("Sequence[{}]", other.py_stub_arg()),
            },
            Ty::P3 | Ty::P2 => "Sequence[float]".into(),
            Ty::Events => "Callable[[str], object] | None".into(),
            Ty::Selector(item) => format!("Filter | Callable[[{item}], object]"),
            Ty::Colour => "Sequence[float | None]".into(),
            Ty::Tolerance => "float | Tolerance".into(),
            Ty::Opt(inner) => format!("{} | None", inner.py_stub_arg()),
            other => other.py_stub_ret(),
        }
    }

    pub fn py_stub_ret(&self) -> String {
        match self {
            Ty::Unit => "None".into(),
            Ty::F64 => "float".into(),
            Ty::JsF64Array => "list[float]".into(),
            Ty::Bool => "bool".into(),
            Ty::Str | Ty::Id => "str".into(),
            Ty::Usize | Ty::U32 => "int".into(),
            Ty::P3 => "tuple[float, float, float]".into(),
            Ty::P2 => "tuple[float, float]".into(),
            Ty::Colour => "tuple[float, float, float, float | None]".into(),
            Ty::Bytes => "bytes".into(),
            Ty::Class { name, .. } | Ty::ClassMut(name) => name.to_string(),
            Ty::PartRefs => "Part | Sequence[Part]".into(),
            Ty::Tolerance => "float | Tolerance".into(),
            Ty::Events | Ty::Selector(_) => "None".into(),
            Ty::Vec(inner) => format!("list[{}]", inner.py_stub_ret()),
            Ty::Opt(inner) => format!("{} | None", inner.py_stub_ret()),
            Ty::Tuple(items) => format!(
                "tuple[{}]",
                items
                    .iter()
                    .map(Ty::py_stub_ret)
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
            Ty::Array(inner, _) => format!("list[{}]", inner.py_stub_ret()),
            Ty::Result(inner) => inner.py_stub_ret(),
        }
    }
}

fn unsupported(what: &str) -> syn::Error {
    syn::Error::new(
        proc_macro2::Span::call_site(),
        format!("not in the type table as {what}"),
    )
}
