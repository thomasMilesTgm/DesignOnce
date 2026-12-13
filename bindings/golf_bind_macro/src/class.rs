/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! `#[class]`: a description's `impl` block, read and written out as Python and JavaScript.

use proc_macro2::Ident;
use proc_macro2::Span;
use proc_macro2::TokenStream;
use proc_macro2::TokenTree;
use quote::ToTokens;
use quote::format_ident;
use quote::quote;
use quote::quote_spanned;
use syn::Attribute;
use syn::Expr;
use syn::FnArg;
use syn::ImplItem;
use syn::ItemImpl;
use syn::Pat;
use syn::ReturnType;
use syn::Type;
use syn::meta::ParseNestedMeta;
use syn::spanned::Spanned;

use crate::stub;
use crate::ty::Ty;
use crate::ty::classify;

/// The options of `#[class(...)]`.
#[derive(Default)]
pub struct ClassArgs {
    /// The API type the class wraps.
    pub wraps: Option<Type>,
    /// Python `==` and JavaScript `equals`, by the API type's `==`.
    pub eq: bool,
    /// Python `hash`, by the API type's `Hash`.
    pub hash: bool,
    /// The items, for a selection class: Python `len` and `[]`, and in JavaScript a constructor,
    /// `push`, `length`, `get` and `to_array`.
    pub sequence: Option<Sequence>,
    /// The selection class that holds several of this class, used where a list of them is taken.
    pub selection: Option<Ident>,
    /// Whether JavaScript gets a list class `XList` of this class, used where a list of them is
    /// taken or given.
    pub list: bool,
    /// Whether the class changes: its methods may take `&mut self`, and it is not copied.
    pub mutable: bool,
    /// Python values must remain on their creating thread.
    pub unsendable: bool,
    /// Lists retain snapshots and return editable forks.
    pub snapshot: bool,
    /// Whether only Python has the class. Its methods are all Python-only.
    pub python_only: bool,
}

pub struct Sequence {
    /// The API type of the items.
    pub api: Type,
    /// The binding name of the items' class.
    pub name: Ident,
}

impl ClassArgs {
    fn parse(args: TokenStream) -> syn::Result<Self> {
        let mut out = ClassArgs::default();
        let parser = syn::meta::parser(|meta| {
            if meta.path.is_ident("wraps") {
                out.wraps = Some(meta.value()?.parse()?);
            } else if meta.path.is_ident("eq") {
                out.eq = true;
            } else if meta.path.is_ident("hash") {
                out.hash = true;
            } else if meta.path.is_ident("list") {
                out.list = true;
            } else if meta.path.is_ident("snapshot") {
                out.snapshot = true;
            } else if meta.path.is_ident("unsendable") {
                out.unsendable = true;
            } else if meta.path.is_ident("mutable") {
                out.mutable = true;
            } else if meta.path.is_ident("python_only") {
                out.python_only = true;
            } else if meta.path.is_ident("selection") {
                out.selection = Some(meta.value()?.parse()?);
            } else if meta.path.is_ident("sequence") {
                meta.parse_nested_meta(|item| {
                    if item.path.is_ident("item") {
                        let api: Type = item.value()?.parse()?;
                        let name = match classify(&api)? {
                            Ty::Class { name, .. } => name,
                            _ => return Err(item.error("expected the items' class, as `api::X`")),
                        };
                        out.sequence = Some(Sequence { api, name });
                        Ok(())
                    } else {
                        Err(item.error("expected `item = <API type>`"))
                    }
                })?;
            } else {
                return Err(meta.error("unknown class option"));
            }
            Ok(())
        });
        let span = args.span();
        syn::parse::Parser::parse2(parser, args)?;
        if out.hash && !out.eq {
            return Err(syn::Error::new(span, "`hash` needs `eq`"));
        }
        Ok(out)
    }
}

/// How a method is offered.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Method,
    /// Python `__init__`, JavaScript `new`.
    Constructor,
    /// A named value of the class: Python class attribute, JavaScript static property.
    Constant,
    /// Python `__repr__` only.
    Repr,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Receiver {
    None,
    Ref,
    Mut,
}

pub struct Arg {
    pub name: Ident,
    pub desc: Type,
    pub ty: Ty,
    pub default: Option<Expr>,
}

pub struct Method {
    pub docs: Vec<Attribute>,
    pub name: Ident,
    pub receiver: Receiver,
    pub args: Vec<Arg>,
    pub ret_desc: TokenStream,
    /// The result, without its `Result`.
    pub ret: Ty,
    pub fallible: bool,
    pub edit: bool,
    pub kind: Kind,
    /// Python's method for the operator.
    pub operator: Option<&'static str>,
    pub python_only: bool,
    pub js_only: bool,
    pub body: syn::Block,
}

/// What a Python named edit says about its receiver, after the description's own doc comment.
const PYTHON_EDIT_NOTE: [&str; 2] = [
    "Changes this part and returns nothing. To keep the original, call `fork()` first and select",
    "from the fork.",
];

/// The same for a named edit that also returns a value.
const PYTHON_EDIT_RETURNING_NOTE: [&str; 1] =
    ["Changes this part. To keep the original, call `fork()` first and select from the fork."];

impl Method {
    /// The doc comment of the Python method: a named edit also says that it changes its receiver.
    pub fn python_docs(&self) -> Vec<Attribute> {
        let mut docs = self.docs.clone();
        if self.edit {
            if docs.iter().any(|a| a.path().is_ident("doc")) {
                docs.push(syn::parse_quote!(#[doc = ""]));
            }
            let note = match self.ret {
                Ty::Unit => PYTHON_EDIT_NOTE.as_slice(),
                _ => PYTHON_EDIT_RETURNING_NOTE.as_slice(),
            };
            docs.extend(
                note.iter()
                    .map(|line| -> Attribute { syn::parse_quote!(#[doc = #line]) }),
            );
        }
        docs
    }

    /// The name of the description's body. A method of one language gets its own, so that a
    /// Python method and a JavaScript method of one name can both be described.
    pub fn body_name(&self) -> Ident {
        let name = &self.name;
        match (self.python_only, self.js_only) {
            (true, _) => format_ident!("python_{}", name),
            (_, true) => format_ident!("js_{}", name),
            _ => name.clone(),
        }
    }
}

/// The `#[bind(...)]` options of a method.
#[derive(Default)]
struct MethodOptions {
    edit: bool,
    kind: Option<Kind>,
    operator: Option<&'static str>,
    python_only: bool,
    js_only: bool,
}

/// Python's method for an operator.
fn dunder(operator: &str) -> Option<&'static str> {
    Some(match operator {
        "+" => "__add__",
        "-" => "__sub__",
        "&" => "__and__",
        "*" => "__mul__",
        "r*" => "__rmul__",
        _ => return None,
    })
}

/// Reads each `#[bind(...)]` option with `each`, and removes the attributes.
fn take_bind_options(
    attrs: &mut Vec<Attribute>,
    mut each: impl FnMut(ParseNestedMeta) -> syn::Result<()>,
) -> syn::Result<()> {
    let mut result = Ok(());
    attrs.retain(|attr| {
        if !attr.path().is_ident("bind") {
            return true;
        }
        if result.is_ok() {
            result = attr.parse_nested_meta(&mut each);
        }
        false
    });
    result
}

fn parse_method_options(attrs: &mut Vec<Attribute>) -> syn::Result<MethodOptions> {
    let mut out = MethodOptions::default();
    take_bind_options(attrs, |meta| {
        let kind = [
            ("constructor", Kind::Constructor),
            ("constant", Kind::Constant),
            ("repr", Kind::Repr),
        ]
        .into_iter()
        .find_map(|(name, kind)| meta.path.is_ident(name).then_some(kind));
        if let Some(kind) = kind {
            if out.kind.is_some() {
                return Err(
                    meta.error("a method is at most one of `constructor`, `constant` and `repr`")
                );
            }
            out.kind = Some(kind);
        } else if meta.path.is_ident("edit") {
            out.edit = true;
        } else if meta.path.is_ident("python_only") {
            out.python_only = true;
        } else if meta.path.is_ident("js_only") {
            out.js_only = true;
        } else if meta.path.is_ident("operator") {
            let lit: syn::LitStr = meta.value()?.parse()?;
            out.operator = Some(dunder(&lit.value()).ok_or_else(|| {
                syn::Error::new(
                    lit.span(),
                    format!("no Python operator for `{}`", lit.value()),
                )
            })?);
        } else {
            return Err(meta.error("unknown method option"));
        }
        if out.js_only && (out.python_only || out.kind == Some(Kind::Repr)) {
            return Err(meta.error("a `js_only` method cannot be `python_only` or `repr`"));
        }
        Ok(())
    })?;
    Ok(out)
}

/// An argument's `#[bind(default = ...)]`, removed from its attributes.
fn parse_default(attrs: &mut Vec<Attribute>) -> syn::Result<Option<Expr>> {
    let mut out = None;
    take_bind_options(attrs, |meta| {
        if meta.path.is_ident("default") {
            out = Some(meta.value()?.parse()?);
            Ok(())
        } else {
            Err(meta.error("expected `default = <value>`"))
        }
    })?;
    Ok(out)
}

pub fn docs(attrs: &[Attribute]) -> Vec<Attribute> {
    attrs
        .iter()
        .filter(|a| a.path().is_ident("doc"))
        .cloned()
        .collect()
}

/// Reads a description's function: its options, arguments, result and body.
pub fn read_method(f: &mut syn::ImplItemFn) -> syn::Result<Method> {
    let options = parse_method_options(&mut f.attrs)?;
    let mut receiver = Receiver::None;
    let mut args = Vec::new();
    for input in f.sig.inputs.iter_mut() {
        match input {
            FnArg::Receiver(r) => {
                receiver = match &r.kind {
                    syn::ReceiverKind::Reference(_, _, None) => Receiver::Ref,
                    syn::ReceiverKind::Reference(_, _, Some(_)) => Receiver::Mut,
                    _ => {
                        return Err(syn::Error::new(
                            r.span(),
                            "a description takes `&self` or `&mut self`",
                        ));
                    }
                };
            }
            FnArg::Typed(t) => {
                let name = match &*t.pat {
                    Pat::Ident(p) => p.ident.clone(),
                    other => return Err(syn::Error::new(other.span(), "expected a name")),
                };
                let default = parse_default(&mut t.attrs)?;
                let ty = classify(&t.ty)?;
                if default.is_some() && ty.is_option() {
                    // JavaScript would read an `undefined` passed on purpose as the default.
                    return Err(syn::Error::new(
                        t.ty.span(),
                        "an `Option` argument already defaults to `None`; give a default to a \
                         plain type instead",
                    ));
                }
                args.push(Arg {
                    name,
                    ty,
                    desc: (*t.ty).clone(),
                    default,
                });
            }
        }
    }
    // Python allows a default only where every later argument has one or is an `Option`.
    if let Some(later) = args
        .iter()
        .skip_while(|a| a.default.is_none())
        .find(|a| a.default.is_none() && !a.ty.is_option())
    {
        return Err(syn::Error::new(
            later.name.span(),
            "an argument after one with a default needs a default too",
        ));
    }
    let (ret_desc, full) = match &f.sig.output {
        ReturnType::Default => (quote!(()), Ty::Unit),
        ReturnType::Type(_, t) => (t.to_token_stream(), classify(t)?),
    };
    let (ret, fallible) = match full {
        Ty::Result(inner) => (*inner, true),
        other => (other, false),
    };
    let kind = options.kind.unwrap_or(Kind::Method);
    let wrong = match (kind, receiver, args.len()) {
        (Kind::Repr, Receiver::Ref, 0) | (Kind::Constant, Receiver::None, 0) => None,
        (Kind::Repr, ..) => Some("a `repr` takes `&self` and nothing else"),
        (Kind::Constant, ..) => Some("a constant takes no `self` and no arguments"),
        (Kind::Constructor, Receiver::None, _) => None,
        (Kind::Constructor, ..) => Some("a constructor takes no `self`"),
        (Kind::Method, ..) => None,
    }
    .or_else(|| {
        let operand = matches!(receiver, Receiver::Ref | Receiver::Mut) && args.len() == 1;
        (options.operator.is_some() && !operand)
            .then_some("an operator's method takes `&self` and one argument")
    });
    if let Some(message) = wrong {
        return Err(syn::Error::new(f.sig.span(), message));
    }
    let is_repr = kind == Kind::Repr;
    Ok(Method {
        docs: f
            .attrs
            .iter()
            .filter(|attr| attr.path().is_ident("doc") || attr.path().is_ident("allow"))
            .cloned()
            .collect(),
        name: f.sig.ident.clone(),
        receiver,
        args,
        ret_desc,
        ret,
        fallible,
        edit: options.edit,
        kind,
        operator: options.operator,
        python_only: options.python_only || is_repr,
        js_only: options.js_only,
        body: f.block.clone(),
    })
}

/// Checks that each class an argument takes by value is an enumeration, with an error at the
/// argument where it is not.
pub fn enumeration_checks(m: &Method) -> TokenStream {
    fn by_value(t: &Ty) -> Option<&Ident> {
        match t {
            Ty::Class {
                name,
                by_ref: false,
            } => Some(name),
            Ty::Opt(inner) => by_value(inner),
            _ => None,
        }
    }
    m.args
        .iter()
        .filter_map(|a| Some((by_value(&a.ty)?, a.desc.span())))
        .map(|(name, span)| {
            quote_spanned! {span=>
                #[cfg(feature = "python")]
                const _: fn() = crate::__convert::enumeration::<crate::py::#name>;
                #[cfg(feature = "js")]
                const _: fn() = crate::__convert::enumeration::<crate::js::#name>;
            }
        })
        .collect()
}

/// The body with `self` as `this` and `Self` as the wrapped type.
pub fn rewrite_self(tokens: TokenStream, api: &TokenStream) -> TokenStream {
    tokens
        .into_iter()
        .flat_map(|tree| -> Vec<TokenTree> {
            match tree {
                // The same span as the `this` argument, which macro hygiene needs to match the two.
                TokenTree::Ident(i) if i == "self" => {
                    vec![TokenTree::Ident(Ident::new("this", Span::call_site()))]
                }
                TokenTree::Ident(i) if i == "Self" => api.clone().into_iter().collect(),
                TokenTree::Group(g) => {
                    let mut group =
                        proc_macro2::Group::new(g.delimiter(), rewrite_self(g.stream(), api));
                    group.set_span(g.span());
                    vec![TokenTree::Group(group)]
                }
                other => vec![other],
            }
        })
        .collect()
}

/// Whether converting the arguments can fail, which it can in both languages alike.
fn args_fallible(args: &[Arg]) -> bool {
    fn fallible(t: &Ty) -> bool {
        match t {
            Ty::Usize | Ty::P3 | Ty::P2 | Ty::Colour | Ty::Id | Ty::Tolerance => true,
            Ty::Opt(inner) if matches!(**inner, Ty::Class { by_ref: true, .. }) => true,
            Ty::Vec(inner) if matches!(**inner, Ty::Bytes) => true,
            Ty::Vec(inner) | Ty::Opt(inner) => fallible(inner),
            _ => false,
        }
    }
    args.iter().any(|a| fallible(&a.ty))
}

pub fn body_fn(m: &Method, api: &TokenStream) -> TokenStream {
    let name = m.body_name();
    // A body of one language may use what only that language's build has.
    let features = match (m.python_only, m.js_only) {
        (true, _) => quote!(#[cfg(feature = "python")]),
        (_, true) => quote!(#[cfg(feature = "js")]),
        _ => quote!(),
    };
    let this = match m.receiver {
        Receiver::None => quote!(),
        Receiver::Ref => quote!(this: &#api,),
        Receiver::Mut => quote!(this: &mut #api,),
    };
    let args = m.args.iter().map(|a| {
        let (n, t) = (&a.name, &a.desc);
        quote!(#n: #t)
    });
    let ret = &m.ret_desc;
    let body = rewrite_self(m.body.to_token_stream(), api);
    let allows = m.docs.iter().filter(|attr| attr.path().is_ident("allow"));
    quote! {
        #features
        #(#allows)*
        pub(super) fn #name(#this #(#args),*) -> #ret #body
    }
}

/// Python's `signature`, where an argument is optional: its default, or `None` for an `Option`.
fn py_signature(m: &Method) -> syn::Result<TokenStream> {
    let optional = optional_args(m);
    if !optional.iter().any(|&o| o) {
        return Ok(quote!());
    }
    let parts = m
        .args
        .iter()
        .zip(&optional)
        .map(|(a, &o)| {
            let n = &a.name;
            Ok(match (o, &a.default) {
                (true, Some(d)) => {
                    let d =
                        a.ty.py_default(d)
                            .map_err(|e| syn::Error::new(d.span(), e))?;
                    quote!(#n = #d)
                }
                (true, None) => quote!(#n = None),
                (false, _) => quote!(#n),
            })
        })
        .collect::<syn::Result<Vec<_>>>()?;
    Ok(quote!(#[pyo3(signature = (#(#parts),*))]))
}

/// Whether each argument is taken as optional: it has a default or is an `Option`, and so does
/// every later one, as Python allows a default only there.
pub fn optional_args(m: &Method) -> Vec<bool> {
    let mut optional = vec![false; m.args.len()];
    let mut all_later = true;
    for (i, a) in m.args.iter().enumerate().rev() {
        let this = a.default.is_some() || a.ty.is_option();
        all_later &= this;
        optional[i] = all_later;
    }
    optional
}

fn conversions(m: &Method, lang: &Language, edit_receiver: bool) -> Vec<TokenStream> {
    let operation = m.name.to_string();
    m.args
        .iter()
        .map(|a| {
            let n = &a.name;
            let desc = &a.desc;
            if lang.records && matches!(a.ty, Ty::PartRefs) {
                let receiver = if edit_receiver {
                    quote!(Some(&slf))
                } else {
                    quote!(None)
                };
                return quote! {
                    let #n = #n.operands(#receiver)?;
                    let #n: #desc = #n.iter().map(crate::__py::PartOperand::part).collect();
                };
            }
            if edit_receiver && a.ty.is_part_ref() {
                return quote! {
                    let #n = crate::__py::PartOperand::read(#n, Some(&slf))?;
                    let #n = #n.part();
                };
            }
            if !lang.records && optional_borrow(&a.ty).is_some() {
                return quote! {
                    let #n = #n.map(|value| value.0.borrow());
                    let #n: #desc = #n.as_deref();
                };
            }
            match &a.default {
                Some(d) if lang.defaults_as_options => {
                    let conv = (lang.from)(&a.ty, &quote!(__d), &operation);
                    quote!(let #n: #desc = match #n {
                        ::core::option::Option::Some(__d) => #conv,
                        ::core::option::Option::None => #d,
                    };)
                }
                _ => {
                    let conv = (lang.from)(&a.ty, &quote!(#n), &operation);
                    quote!(let #n: #desc = #conv;)
                }
            }
        })
        .collect()
}

/// One language's types and conversions, as the type table gives them.
struct Language {
    arg: fn(&Ty) -> syn::Result<TokenStream>,
    from: fn(&Ty, &TokenStream, &str) -> TokenStream,
    ret: fn(&Ty) -> syn::Result<TokenStream>,
    into: fn(&Ty, &TokenStream) -> TokenStream,
    /// The result type of a wrapper that can fail, given the type it gives.
    result: fn(&TokenStream) -> TokenStream,
    /// The function that converts an API error.
    error: TokenStream,
    /// Whether an argument with a default is taken as an `Option`, rather than given its default
    /// in the signature.
    defaults_as_options: bool,
    /// Whether calls that make a part or sketch are recorded in `crate::__operations`.
    records: bool,
}

fn python_language() -> Language {
    Language {
        arg: Ty::py_arg,
        from: Ty::py_from,
        ret: Ty::py_ret,
        into: Ty::py_into,
        result: |ret| quote!(::pyo3::PyResult<#ret>),
        error: quote!(crate::__py::error),
        defaults_as_options: false,
        records: true,
    }
}

fn javascript_language() -> Language {
    Language {
        arg: Ty::js_arg,
        from: Ty::js_from,
        ret: Ty::js_ret,
        into: Ty::js_into,
        result: |ret| quote!(::core::result::Result<#ret, ::wasm_bindgen::JsValue>),
        error: quote!(crate::__js::error),
        defaults_as_options: true,
        records: false,
    }
}

/// What a wrapper in either language is made of: its receiver and arguments, its result type,
/// and its body, which converts the arguments, calls the description and converts its result.
struct Wrapper {
    receiver: TokenStream,
    args: Vec<TokenStream>,
    ret_ty: TokenStream,
    body: TokenStream,
}

fn wrapper(m: &Method, bodies: &Ident, lang: &Language, snapshot: bool) -> syn::Result<Wrapper> {
    let edit_receiver = lang.records && m.edit;
    let args = m
        .args
        .iter()
        .map(|a| {
            let n = &a.name;
            let t = match &a.ty {
                // A Boolean may take its own receiver as the read-only tool.
                ty if edit_receiver && ty.is_part_ref() => {
                    quote!(::pyo3::Bound<'_, crate::py::Part>)
                }
                _ => (lang.arg)(&a.ty).map_err(|e| syn::Error::new(a.desc.span(), e))?,
            };
            if !lang.records
                && let Some(class) = optional_borrow(&a.ty)
            {
                let ty = class.to_string();
                return Ok(quote!(#[wasm_bindgen(unchecked_optional_param_type = #ty)] #n: #t));
            }
            if !lang.records && matches!(a.ty, Ty::Tolerance) {
                return Ok(match a.default {
                    Some(_) => quote!(
                        #[wasm_bindgen(unchecked_optional_param_type = "number | Tolerance")]
                        #n: ::core::option::Option<#t>
                    ),
                    None => quote!(
                        #[wasm_bindgen(unchecked_param_type = "number | Tolerance")] #n: #t
                    ),
                });
            }
            Ok(match (lang.defaults_as_options, &a.default) {
                (true, Some(_)) => quote!(#n: ::core::option::Option<#t>),
                _ => quote!(#n: #t),
            })
        })
        .collect::<syn::Result<Vec<_>>>()?;
    let convs = conversions(m, lang, edit_receiver);
    let names = m.args.iter().map(|a| &a.name);
    let name = m.body_name();
    let instance = if edit_receiver {
        quote!(receiver.0)
    } else {
        quote!(self.0)
    };
    let (this, receiver) = match m.receiver {
        Receiver::None => (quote!(), quote!()),
        Receiver::Mut if edit_receiver => (
            quote!(&mut #instance,),
            quote!(slf: ::pyo3::Bound<'_, Self>,),
        ),
        Receiver::Ref if edit_receiver => {
            (quote!(&#instance,), quote!(slf: ::pyo3::Bound<'_, Self>,))
        }
        Receiver::Ref if !lang.records && snapshot => (quote!(&self.0.borrow(),), quote!(&self,)),
        Receiver::Mut if !lang.records && snapshot => {
            (quote!(self.0.get_mut(),), quote!(&mut self,))
        }
        Receiver::Ref => (quote!(&self.0,), quote!(&self,)),
        Receiver::Mut => (quote!(&mut self.0,), quote!(&mut self,)),
    };
    let call = quote!(#bodies::#name(#this #(#names),*));
    let call = match lang.records && (m.edit || edited_argument(m).is_some() || makes_shape(&m.ret))
    {
        true => recorded(m, bodies, &instance, call, snapshot),
        false => call,
    };
    let ret = (lang.ret)(&m.ret).map_err(|e| syn::Error::new(m.ret_desc.span(), e))?;
    let into = (lang.into)(&m.ret, &quote!(__out));
    if edit_receiver {
        let public_name = &m.name;
        return Ok(Wrapper {
            receiver,
            args,
            ret_ty: (lang.result)(&ret),
            body: quote! {
                #(#convs)*
                let mut receiver = slf.try_borrow_mut().map_err(|_| crate::__py::error(
                    crate::api::ModelError::new(crate::api::ErrorKind::InvalidArgument,
                        stringify!(#public_name), "a part cannot be edited while it is being read")
                ))?;
                let __out = #call.map_err(crate::__py::error)?;
                ::core::result::Result::Ok(#into)
            },
        });
    }
    let error = &lang.error;
    let (ret_ty, result) = match (m.fallible || args_fallible(&m.args), m.fallible) {
        (true, true) => (
            (lang.result)(&ret),
            quote!(let __out = #call.map_err(#error)?; ::core::result::Result::Ok(#into)),
        ),
        (true, false) => (
            (lang.result)(&ret),
            quote!(let __out = #call; ::core::result::Result::Ok(#into)),
        ),
        _ => (ret, quote!(let __out = #call; #into)),
    };
    Ok(Wrapper {
        receiver,
        args,
        ret_ty,
        body: quote!(#(#convs)* #result),
    })
}

/// Whether a method's result is a part or a sketch, or a list of them: what the operation list
/// records.
fn makes_shape(ty: &Ty) -> bool {
    match ty {
        Ty::Class {
            name,
            by_ref: false,
        } => ty.is_part() || name == "Sketch",
        Ty::Vec(inner) => makes_shape(inner),
        _ => false,
    }
}

/// Whether an argument is a part, or parts.
fn holds_part(ty: &Ty) -> bool {
    match ty {
        Ty::PartRefs => true,
        Ty::Class { .. } => ty.is_part(),
        Ty::Vec(inner) | Ty::Opt(inner) => holds_part(inner),
        _ => false,
    }
}

fn edited_argument(m: &Method) -> Option<&Ident> {
    m.args
        .iter()
        .find_map(|a| matches!(&a.ty, Ty::ClassMut(name) if name == "Part").then_some(&a.name))
}

/// `call`, recorded with its arguments, time and outcome while `crate::__operations` records. It
/// gives what `call` gives.
fn recorded(
    m: &Method,
    bodies: &Ident,
    instance: &TokenStream,
    call: TokenStream,
    snapshot: bool,
) -> TokenStream {
    let bodies = bodies.to_string();
    let owner = bodies
        .strip_prefix("__bodies_fn_")
        .map(|_| String::new())
        .or_else(|| bodies.strip_prefix("__bodies_").map(str::to_owned))
        .unwrap_or_default();
    let name = m.name.to_string();
    let args = m.args.iter().map(|a| {
        let label = a.name.to_string();
        let value = summary(&a.ty, &{
            let n = &a.name;
            quote!(#n)
        });
        quote!((#label, #value))
    });
    let edit_part = if m.edit {
        Some(quote!(&#instance))
    } else {
        edited_argument(m).map(|n| quote!(&*#n))
    };
    let finish = match (edit_part, m.fallible) {
        (Some(part), _) => quote!(if __op.is_some() {
            crate::__operations::finish(
                __op,
                __r.as_ref().map(|_| crate::__operations::Shape::summary(#part))
                    .map_err(|e| e.to_string()),
                __r.as_ref().ok().map(|_| #part),
            )
        }),
        (None, true) => quote!(if __op.is_some() {
            crate::__operations::finish(
                __op,
                __r.as_ref()
                    .map(crate::__operations::Shape::summary)
                    .map_err(|e| e.to_string()),
                __r.as_ref().ok().and_then(crate::__operations::Shape::part),
            )
        }),
        (None, false) => quote!(if __op.is_some() {
            crate::__operations::finish(
                __op,
                ::core::result::Result::Ok(crate::__operations::Shape::summary(&__r)),
                crate::__operations::Shape::part(&__r),
            )
        }),
    };
    let receiver = match (m.receiver, snapshot) {
        (Receiver::Ref | Receiver::Mut, true) => {
            Some(quote!(crate::__operations::Shape::parts(&#instance)))
        }
        _ => None,
    };
    let inputs = receiver
        .into_iter()
        .chain(m.args.iter().filter(|a| holds_part(&a.ty)).map(|a| {
            let n = &a.name;
            quote!(crate::__operations::Shape::parts(&#n))
        }))
        .chain(edited_argument(m).map(|n| quote!(::std::vec![&*#n])))
        .collect::<Vec<_>>();
    quote!({
        let __op = crate::__operations::begin(
            #owner,
            #name,
            || ::std::vec![#(#args),*],
            || {
                let mut __parts = ::std::vec::Vec::new();
                #(__parts.extend(#inputs);)*
                __parts
            },
        );
        let __r = #call;
        #finish;
        __r
    })
}

/// A short text of an argument's value, by its type: numbers and text as they are, a class by
/// its name, a list of classes by its length.
fn summary(ty: &Ty, v: &TokenStream) -> TokenStream {
    match ty {
        Ty::F64 | Ty::Usize | Ty::U32 | Ty::Bool => quote!(::std::format!("{}", #v)),
        Ty::Str => quote!(::std::format!("{:?}", #v)),
        Ty::P3 => quote!(::std::format!("({}, {}, {})", #v.x, #v.y, #v.z)),
        Ty::P2 => quote!(::std::format!("({}, {})", #v.x, #v.y)),
        Ty::Class { name, .. } | Ty::ClassMut(name) => {
            let name = name.to_string();
            quote!(::std::string::String::from(#name))
        }
        Ty::Selector(_) => quote!(::std::string::String::from("filter")),
        Ty::PartRefs => quote!(::std::format!("{} × Part", #v.len())),
        Ty::Vec(inner) => match inner.as_ref() {
            Ty::F64 | Ty::Usize | Ty::U32 | Ty::Bool => {
                quote!(::std::format!("{:?}", #v))
            }
            Ty::Class { name, .. } => {
                let name = name.to_string();
                quote!(::std::format!("{} × {}", #v.len(), #name))
            }
            _ => quote!(::std::format!("{} items", #v.len())),
        },
        Ty::Opt(inner) => {
            let some = summary(inner, &quote!(__v));
            quote!(match &#v {
                ::core::option::Option::Some(__v) => #some,
                ::core::option::Option::None => ::std::string::String::from("none"),
            })
        }
        Ty::Bytes => quote!(::std::format!("{} bytes", #v.len())),
        Ty::Tolerance => quote!(match #v {
            ::golf::modelling_api::Tolerance::Default => ::std::string::String::from("default"),
            ::golf::modelling_api::Tolerance::Given(__t) => ::std::format!("{}", __t.get()),
        }),
        Ty::Unit
        | Ty::JsF64Array
        | Ty::Colour
        | Ty::Id
        | Ty::Events
        | Ty::Tuple(_)
        | Ty::Array(..)
        | Ty::Result(_) => {
            quote!(::std::string::String::from("…"))
        }
    }
}

/// The Python method, or with `free` the module-level function, that calls the description.
pub fn py_method(
    m: &Method,
    bodies: &Ident,
    free: bool,
    snapshot: bool,
) -> syn::Result<TokenStream> {
    let docs = m.python_docs();
    let Wrapper {
        receiver,
        args,
        ret_ty,
        body,
    } = wrapper(m, bodies, &python_language(), snapshot)?;
    let name = &m.name;
    let attrs = match (m.kind, m.receiver) {
        _ if free => {
            let python_name = name.to_string();
            quote!(#[::pyo3::pyfunction] #[pyo3(name = #python_name)])
        }
        (Kind::Constructor, _) => quote!(#[new]),
        (Kind::Constant, _) => {
            let python_name = name.to_string();
            quote!(#[classattr] #[pyo3(name = #python_name)])
        }
        (Kind::Repr, _) => quote!(),
        (Kind::Method, Receiver::None) => quote!(#[staticmethod]),
        (Kind::Method, _) => quote!(),
    };
    let signature = py_signature(m)?;
    let fn_name = match m.kind {
        _ if free => format_ident!("py_{}", name),
        Kind::Constant => format_ident!("__constant_{}", name),
        Kind::Repr => format_ident!("__repr__"),
        _ => name.clone(),
    };
    let vis = free.then(|| quote!(pub));
    let operator = match m.operator {
        Some(dunder) => {
            let dunder = Ident::new(dunder, m.name.span());
            let names = m.args.iter().map(|a| &a.name);
            quote!(fn #dunder(#receiver #(#args),*) -> #ret_ty {
                Self::#fn_name(self, #(#names),*)
            })
        }
        None => quote!(),
    };
    Ok(quote! {
        #(#docs)*
        #attrs
        #signature
        #vis fn #fn_name(#receiver #(#args),*) -> #ret_ty {
            #body
        }
        #operator
    })
}

fn optional_borrow(ty: &Ty) -> Option<&Ident> {
    if let Ty::Opt(inner) = ty
        && let Ty::Class { name, by_ref: true } = &**inner
    {
        Some(name)
    } else {
        None
    }
}

/// The JavaScript method, or with `free` the module-level function, that calls the description.
pub fn js_method(
    m: &Method,
    bodies: &Ident,
    free: bool,
    snapshot: bool,
) -> syn::Result<TokenStream> {
    let docs = &m.docs;
    let Wrapper {
        receiver,
        args,
        ret_ty,
        body,
    } = wrapper(m, bodies, &javascript_language(), snapshot)?;
    let name = &m.name;
    // Borrow both JS wrappers immutably at the Wasm boundary so a Part can be its own tool.
    let (receiver, body) = match (&m.receiver, m.args.as_slice()) {
        (Receiver::Mut, [tool]) if m.edit && snapshot && tool.ty.is_part_ref() => {
            let other = &tool.name;
            let body = m.body_name();
            let into = match m.ret {
                Ty::Unit => quote!(),
                _ => {
                    let into = m.ret.js_into(&quote!(__out));
                    quote!(.map(|__out| #into))
                }
            };
            (
                quote!(&self,),
                quote! {
                    self.with_tool(#other, stringify!(#name), #bodies::#body)
                        #into
                        .map_err(crate::__js::error)
                },
            )
        }
        _ => (receiver, body),
    };
    // wasm-bindgen borrows an exported class when a callback takes &Class.
    // Invoke that callback synchronously so the argument lives through the Rust call.
    let mut body = body;
    for arg in m.args.iter().rev() {
        let Some(class) = optional_borrow(&arg.ty) else {
            continue;
        };
        let n = &arg.name;
        // `mut` for an edit, whose body borrows the receiver mutably.
        body = quote! {
            #[allow(unused_mut)]
            let mut apply = |#n: Option<&crate::js::#class>| -> #ret_ty { #body };
            if #n.is_null() || #n.is_undefined() {
                return apply(None);
            }
            let mut apply = Some(apply);
            let mut result = None;
            {
                let mut receive = |value: &crate::js::#class| {
                    #[allow(unused_mut)]
                    let Some(mut call) = apply.take() else {
                        return;
                    };
                    result = Some(call(Some(value)));
                };
                let callback = ::wasm_bindgen::closure::ScopedClosure::<dyn FnMut(&crate::js::#class)>::borrow_mut_aborting(&mut receive);
                let function: &::js_sys::Function = ::wasm_bindgen::JsCast::unchecked_ref(callback.as_js_value());
                function.call1(&::wasm_bindgen::JsValue::UNDEFINED, &#n)?;
            }
            result.ok_or_else(|| ::wasm_bindgen::JsValue::from_str("missing borrowed argument"))?
        };
    }
    let (attrs, fn_name) = match m.kind {
        _ if free => (
            quote!(#[::wasm_bindgen::prelude::wasm_bindgen(js_name = #name)]),
            format_ident!("js_{}", name),
        ),
        Kind::Constructor => (quote!(#[wasm_bindgen(constructor)]), name.clone()),
        Kind::Constant => (
            quote!(#[wasm_bindgen(getter = #name)]),
            format_ident!("__constant_{}", name),
        ),
        _ => (quote!(), name.clone()),
    };
    Ok(quote! {
        #(#docs)*
        #attrs
        pub fn #fn_name(#receiver #(#args),*) -> #ret_ty {
            #[allow(unused_imports)]
            use ::std::borrow::Borrow as _;
            #body
        }
    })
}

pub fn expand(args: TokenStream, item: TokenStream) -> syn::Result<TokenStream> {
    let options = ClassArgs::parse(args)?;
    let mut block: ItemImpl = syn::parse2(item)?;
    let api = options
        .wraps
        .clone()
        .ok_or_else(|| syn::Error::new(block.span(), "expected `wraps = <API type>`"))?
        .to_token_stream();
    let name = match &*block.self_ty {
        Type::Path(p) => p
            .path
            .get_ident()
            .cloned()
            .ok_or_else(|| syn::Error::new(p.span(), "expected the class's name"))?,
        other => return Err(syn::Error::new(other.span(), "expected the class's name")),
    };
    let docs = docs(&block.attrs);
    let methods = block
        .items
        .iter_mut()
        .map(|item| match item {
            ImplItem::Fn(f) => {
                let mut m = read_method(f)?;
                if options.python_only {
                    if m.js_only {
                        return Err(syn::Error::new(
                            f.sig.span(),
                            "a Python-only class has no `js_only` method",
                        ));
                    }
                    m.python_only = true;
                }
                Ok(m)
            }
            other => Err(syn::Error::new(
                other.span(),
                "a description holds only functions",
            )),
        })
        .collect::<syn::Result<Vec<_>>>()?;
    let bodies = format_ident!("__bodies_{}", name);
    let body_fns = methods.iter().map(|m| body_fn(m, &api));
    let checks = methods.iter().map(enumeration_checks);
    let py = python(&name, &api, &options, &methods, &bodies, &docs)?;
    let (js, body_features) = match options.python_only {
        true => (quote!(), quote!(feature = "python")),
        false => (
            javascript(&name, &api, &options, &methods, &bodies, &docs)?,
            quote!(any(feature = "python", feature = "js")),
        ),
    };
    let stub = stub::class(&name, &options, &methods, &docs);
    let stub_name = format_ident!("__PY_STUB_{}", name);
    let python_only_name = format_ident!("__PYTHON_ONLY_{}", name);
    let python_only = options.python_only;
    Ok(quote! {
        #[cfg(#body_features)]
        #[allow(non_snake_case, dead_code)]
        mod #bodies {
            use super::*;
            #(#body_fns)*
        }

        #(#checks)*

        #[allow(non_upper_case_globals)]
        pub const #stub_name: &str = #stub;

        #[allow(non_upper_case_globals)]
        pub const #python_only_name: bool = #python_only;

        #py
        #js
    })
}

fn python(
    name: &Ident,
    api: &TokenStream,
    options: &ClassArgs,
    methods: &[Method],
    bodies: &Ident,
    docs: &[Attribute],
) -> syn::Result<TokenStream> {
    let py_name = format_ident!("Py{}", name);
    let many = format_ident!("Py{}Many", name);
    let python_name = name.to_string();
    let py_methods = methods
        .iter()
        .filter(|m| !m.js_only)
        .map(|m| py_method(m, bodies, false, options.snapshot))
        .collect::<syn::Result<Vec<_>>>()?;
    let frozen = (!methods.iter().any(|m| m.edit)).then(|| quote!(frozen,));
    let sequence_flag = options.sequence.as_ref().map(|_| quote!(sequence,));
    let eq = options.eq.then(|| {
        quote! {
            fn __eq__(&self, other: &Self) -> bool {
                self.0 == other.0
            }
        }
    });
    let hash = options.hash.then(|| {
        quote! {
            fn __hash__(&self) -> u64 {
                use ::std::hash::Hash as _;
                use ::std::hash::Hasher as _;
                let mut hasher = ::std::hash::DefaultHasher::new();
                self.0.hash(&mut hasher);
                hasher.finish()
            }
        }
    });
    let sequence = options.sequence.as_ref().map(|item| {
        let item_name = &item.name;
        quote! {
            fn __len__(&self) -> usize {
                self.0.len()
            }

            fn __iter__<'py>(
                slf: ::pyo3::PyRef<'py, Self>,
            ) -> ::pyo3::PyResult<::pyo3::Bound<'py, ::pyo3::types::PyIterator>> {
                use ::pyo3::types::PyAnyMethods as _;
                let items = slf
                    .0
                    .iter()
                    .cloned()
                    .map(<crate::py::#item_name as ::core::convert::From<_>>::from);
                ::pyo3::types::PyList::new(slf.py(), items)?.try_iter()
            }

            fn __reversed__<'py>(
                slf: ::pyo3::PyRef<'py, Self>,
            ) -> ::pyo3::PyResult<::pyo3::Bound<'py, ::pyo3::types::PyIterator>> {
                use ::pyo3::types::PyAnyMethods as _;
                let items = slf
                    .0
                    .iter()
                    .rev()
                    .cloned()
                    .map(<crate::py::#item_name as ::core::convert::From<_>>::from);
                ::pyo3::types::PyList::new(slf.py(), items)?.try_iter()
            }

            fn __contains__(&self, value: &::pyo3::Bound<'_, ::pyo3::PyAny>) -> bool {
                self.0.iter().any(|s| Self::is(s, value))
            }

            /// How many items are `value`.
            fn count(&self, value: &::pyo3::Bound<'_, ::pyo3::PyAny>) -> usize {
                self.0.iter().filter(|s| Self::is(s, value)).count()
            }

            /// The index of the first item that is `value`, from `start` to before `stop`, which
            /// count from the end where negative, as for a list.
            #[pyo3(signature = (value, start = 0, stop = None))]
            fn index(
                &self,
                value: &::pyo3::Bound<'_, ::pyo3::PyAny>,
                start: isize,
                stop: ::core::option::Option<isize>,
            ) -> ::pyo3::PyResult<usize> {
                let n = self.0.len() as isize;
                let bound = |i: isize| (if i < 0 { i + n } else { i }).clamp(0, n) as usize;
                let (start, stop) = (bound(start), bound(stop.unwrap_or(n)));
                self.0
                    .iter()
                    .enumerate()
                    .take(stop)
                    .skip(start)
                    .find(|(_, s)| Self::is(s, value))
                    .map(|(i, _)| i)
                    .ok_or_else(|| ::pyo3::exceptions::PyValueError::new_err("the value is not in the selection"))
            }

            /// One item for an index, or a list of the same class for a slice.
            fn __getitem__<'py>(
                &self,
                index: &::pyo3::Bound<'py, ::pyo3::PyAny>,
            ) -> ::pyo3::PyResult<::pyo3::Bound<'py, ::pyo3::PyAny>> {
                use ::pyo3::types::PyAnyMethods as _;
                use ::pyo3::types::PySliceMethods as _;
                use ::pyo3::IntoPyObject as _;
                let py = index.py();
                if let ::core::result::Result::Ok(slice) = index.cast::<::pyo3::types::PySlice>() {
                    let found = slice.indices(self.0.len() as isize)?;
                    let picked = (0..found.slicelength)
                        .map(|k| found.start + k as isize * found.step)
                        .filter_map(|i| usize::try_from(i).ok().and_then(|i| self.0.get(i)))
                        .cloned()
                        .collect::<::std::vec::Vec<_>>();
                    let list = #py_name(::core::convert::From::from(picked));
                    return ::core::result::Result::Ok(list.into_pyobject(py)?.into_any());
                }
                let index: isize = index.extract()?;
                let n = self.0.len() as isize;
                let i = if index < 0 { index + n } else { index };
                let item = usize::try_from(i)
                    .ok()
                    .and_then(|i| self.0.get(i))
                    .cloned()
                    .map(<crate::py::#item_name as ::core::convert::From<_>>::from)
                    .ok_or_else(|| ::pyo3::exceptions::PyIndexError::new_err("index out of range"))?;
                ::core::result::Result::Ok(item.into_pyobject(py)?.into_any())
            }
        }
    });
    let sequence_helper = options.sequence.as_ref().map(|item| {
        let (item_name, item_api) = (&item.name, &item.api);
        quote! {
            #[cfg(feature = "python")]
            impl #py_name {
                /// Whether `value` is this item, as Python's `==` compares them.
                fn is(item: &#item_api, value: &::pyo3::Bound<'_, ::pyo3::PyAny>) -> bool {
                    use ::pyo3::types::PyAnyMethods as _;
                    value
                        .cast::<crate::py::#item_name>()
                        .is_ok_and(|v| v.get().0 == *item)
                }
            }
        }
    });
    let (class_attrs, copies) = match options.mutable || options.snapshot {
        true => (quote!(), quote!()),
        false => {
            let selection = options
                .selection
                .as_ref()
                .map(|s| quote!(Selection(crate::py::#s),));
            let selection_arm = options
                .selection
                .as_ref()
                .map(|_| quote!(#many::Selection(s) => s.0.into_vec(),));
            (
                quote!(#frozen from_py_object,),
                quote! {
                    #[cfg(feature = "python")]
                    impl ::core::convert::From<#py_name> for #api {
                        fn from(v: #py_name) -> Self {
                            v.0
                        }
                    }

                    /// One, a list, or a selection of the class.
                    #[cfg(feature = "python")]
                    #[derive(::pyo3::FromPyObject)]
                    pub enum #many {
                        One(#py_name),
                        #selection
                        Many(::std::vec::Vec<#py_name>),
                    }

                    #[cfg(feature = "python")]
                    impl #many {
                        pub fn into_api(self) -> ::std::vec::Vec<#api> {
                            match self {
                                #many::One(v) => ::std::vec![v.0],
                                #many::Many(all) => all.into_iter().map(|v| v.0).collect(),
                                #selection_arm
                            }
                        }
                    }

                    #[cfg(feature = "python")]
                    impl crate::__py::HasMany for #py_name {
                        type Many = #many;
                    }
                },
            )
        }
    };
    let unsendable = options.unsendable.then(|| quote!(unsendable,));
    let derive_clone = (!options.mutable && !options.snapshot).then(|| quote!(#[derive(Clone)]));
    Ok(quote! {
        #(#docs)*
        #[cfg(feature = "python")]
        #[::pyo3::pyclass(#unsendable #class_attrs #sequence_flag name = #python_name, module = "golf_py")]
        #derive_clone
        pub struct #py_name(pub(crate) #api);

        #[cfg(feature = "python")]
        impl ::core::convert::From<#api> for #py_name {
            fn from(v: #api) -> Self {
                #py_name(v)
            }
        }

        #copies

        #sequence_helper

        #[cfg(feature = "python")]
        #[::pyo3::pymethods]
        #[allow(non_snake_case, clippy::all)]
        impl #py_name {
            #(#py_methods)*
            #eq
            #hash
            #sequence
        }

    })
}

/// The methods of a JavaScript class of several `item`s, whose value has `Default`, `push`, `len`,
/// `get` and `iter` as `Vec` does: a constructor, `push`, `length`, `get` and `to_array`.
fn js_list_methods(class: &Ident, item: &TokenStream) -> TokenStream {
    quote! {
        #[wasm_bindgen(constructor)]
        pub fn new() -> #class {
            #class(::core::default::Default::default())
        }

        /// Adds a copy of `item`, which stays usable.
        pub fn push(&mut self, item: &#item) {
            self.0.push(item.clone().into());
        }

        #[wasm_bindgen(getter)]
        pub fn length(&self) -> usize {
            self.0.len()
        }

        pub fn get(&self, index: usize) -> ::core::option::Option<#item> {
            self.0.get(index).cloned().map(<#item as ::core::convert::From<_>>::from)
        }

        pub fn to_array(&self) -> ::std::vec::Vec<#item> {
            self.0.iter().cloned().map(<#item as ::core::convert::From<_>>::from).collect()
        }
    }
}

fn javascript(
    name: &Ident,
    api: &TokenStream,
    options: &ClassArgs,
    methods: &[Method],
    bodies: &Ident,
    docs: &[Attribute],
) -> syn::Result<TokenStream> {
    let js_name = format_ident!("Js{}", name);
    let (storage, unwrap) = if options.snapshot {
        (quote!(::std::cell::RefCell<#api>), quote!(v.0.into_inner()))
    } else {
        (quote!(#api), quote!(v.0))
    };
    let js_methods = methods
        .iter()
        .filter(|m| !m.python_only)
        .map(|m| js_method(m, bodies, false, options.snapshot))
        .collect::<syn::Result<Vec<_>>>()?;
    let eq = options.eq.then(|| {
        quote! {
            /// Whether the two are the same, however they were found.
            pub fn equals(&self, other: &#js_name) -> bool {
                self.0 == other.0
            }
        }
    });
    let sequence = options.sequence.as_ref().map(|item| {
        let item_name = &item.name;
        js_list_methods(&js_name, &quote!(crate::js::#item_name))
    });
    let items_impl = options.sequence.as_ref().map(|item| {
        let item = &item.api;
        quote! {
            #[cfg(feature = "js")]
            impl crate::__js::JsItems for #js_name {
                type Api = #item;
                fn items(&self) -> ::std::vec::Vec<#item> {
                    self.0.to_vec()
                }
            }
        }
    });
    let list_name = format_ident!("Js{}List", name);
    let list_js_name = format_ident!("{}List", name);
    let list_methods = js_list_methods(&list_name, &quote!(#js_name));
    let (list, vec_out) = match (options.list, &options.selection) {
        (true, _) if options.snapshot => (
            quote! {
                #[cfg(feature = "js")]
                #[::wasm_bindgen::prelude::wasm_bindgen(js_name = #list_js_name)]
                #[derive(Default)]
                pub struct #list_name(pub(crate) Vec<#api>);

                #[cfg(feature = "js")]
                #[::wasm_bindgen::prelude::wasm_bindgen(js_class = #list_js_name)]
                impl #list_name {
                    #[wasm_bindgen(constructor)]
                    pub fn new() -> Self { Self::default() }

                    /// Keeps this version of the part.
                    pub fn push(&mut self, part: &#js_name) {
                        self.0.push(part.0.borrow().snapshot());
                    }

                    #[wasm_bindgen(getter)]
                    pub fn length(&self) -> usize { self.0.len() }

                    /// A new editable fork of the part at this position.
                    pub fn get(&self, index: usize) -> Result<Option<#js_name>, ::wasm_bindgen::JsValue> {
                        self.0.get(index).map(|p| p.fork().map(Into::into)).transpose().map_err(crate::__js::error)
                    }

                    /// A new editable fork of each part.
                    pub fn to_array(&self) -> Result<Vec<#js_name>, ::wasm_bindgen::JsValue> {
                        self.0.iter().map(|p| p.fork().map(Into::into)).collect::<crate::api::Result<_>>().map_err(crate::__js::error)
                    }
                }

                #[cfg(feature = "js")]
                impl crate::__js::HasList for #js_name { type List = #list_name; }
            },
            quote! {
                type Out = Vec<#js_name>;
                fn wrap(items: Vec<#api>) -> Self::Out {
                    items.into_iter().map(Into::into).collect()
                }
            },
        ),
        (true, _) => (
            quote! {
                /// A list of the class, filled by `push`, which leaves each value usable.
                #[cfg(feature = "js")]
                #[::wasm_bindgen::prelude::wasm_bindgen(js_name = #list_js_name)]
                #[derive(Clone, Default)]
                pub struct #list_name(pub(crate) ::std::vec::Vec<#api>);

                #[cfg(feature = "js")]
                #[::wasm_bindgen::prelude::wasm_bindgen(js_class = #list_js_name)]
                impl #list_name {
                    #list_methods
                }

                #[cfg(feature = "js")]
                impl crate::__js::JsItems for #list_name {
                    type Api = #api;
                    fn items(&self) -> ::std::vec::Vec<#api> {
                        self.0.clone()
                    }
                }

                #[cfg(feature = "js")]
                impl crate::__js::HasList for #js_name {
                    type List = #list_name;
                }
            },
            quote! {
                type Out = #list_name;
                fn wrap(items: ::std::vec::Vec<#api>) -> #list_name {
                    #list_name(items)
                }
            },
        ),
        (false, Some(selection)) => (
            quote! {
                #[cfg(feature = "js")]
                impl crate::__js::HasList for #js_name {
                    type List = crate::js::#selection;
                }
            },
            quote! {
                type Out = crate::js::#selection;
                fn wrap(items: ::std::vec::Vec<#api>) -> crate::js::#selection {
                    crate::js::#selection(items.into_iter().collect())
                }
            },
        ),
        (false, None) => (
            quote!(),
            quote! {
                type Out = ::std::vec::Vec<#js_name>;
                fn wrap(items: ::std::vec::Vec<#api>) -> ::std::vec::Vec<#js_name> {
                    items.into_iter().map(#js_name).collect()
                }
            },
        ),
    };
    let derive_clone = (!options.mutable && !options.snapshot).then(|| quote!(#[derive(Clone)]));
    let vec_out = (!options.mutable).then(|| {
        quote! {
            #[cfg(feature = "js")]
            impl crate::__js::VecOut for #js_name {
                type Api = #api;
                #vec_out
            }
        }
    });
    Ok(quote! {
        #(#docs)*
        #[cfg(feature = "js")]
        #[::wasm_bindgen::prelude::wasm_bindgen(js_name = #name)]
        #derive_clone
        pub struct #js_name(pub(crate) #storage);

        #[cfg(feature = "js")]
        impl ::core::convert::From<#api> for #js_name {
            fn from(v: #api) -> Self {
                #js_name(v.into())
            }
        }

        #[cfg(feature = "js")]
        impl ::core::convert::From<#js_name> for #api {
            fn from(v: #js_name) -> Self {
                #unwrap
            }
        }

        #[cfg(feature = "js")]
        #[::wasm_bindgen::prelude::wasm_bindgen(js_class = #name)]
        #[allow(non_snake_case, clippy::all)]
        impl #js_name {
            #(#js_methods)*
            #eq
            #sequence
        }

        #items_impl
        #list
        #vec_out
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The error `#[class(args)]` gives on `item`.
    fn error(args: TokenStream, item: TokenStream) -> Option<String> {
        expand(args, item).err().map(|e| e.to_string())
    }

    #[test]
    fn hash_needs_eq() {
        assert_eq!(
            error(quote!(wraps = api::Face, hash), quote!(impl Face {})),
            Some("`hash` needs `eq`".to_owned())
        );
    }

    #[test]
    fn a_default_comes_after_every_required_argument() {
        let item = quote! {
            impl Part {
                fn hole(&self, #[bind(default = 1.0)] radius: f64, depth: f64) -> api::Part {
                    self.hole(radius, depth)
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Part), item),
            Some("an argument after one with a default needs a default too".to_owned())
        );
    }

    #[test]
    fn an_option_has_no_default() {
        let item = quote! {
            impl Part {
                fn hole(&self, #[bind(default = Some(1.0))] depth: Option<f64>) -> api::Part {
                    self.hole(depth)
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Part), item),
            Some(
                "an `Option` argument already defaults to `None`; give a default to a plain type \
                 instead"
                    .to_owned()
            )
        );
    }

    #[test]
    fn a_name_outside_the_table_is_not_taken_for_a_class() {
        let item = quote! {
            impl Part {
                fn wait(&self, time: Duration) -> api::Part {
                    self.wait(time)
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Part), item),
            Some(
                "`Duration` is not in the type table: numbers are `f64`, `usize` or `u32`, text \
                 is `String`, and a class is written with its module, as `api::X`"
                    .to_owned()
            )
        );
    }

    #[test]
    fn a_method_has_one_kind() {
        let item = quote! {
            impl Axis {
                #[bind(constructor, constant)]
                fn origin(&self) -> Point3 {
                    self.origin()
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Axis), item),
            Some("a method is at most one of `constructor`, `constant` and `repr`".to_owned())
        );
    }

    #[test]
    fn a_method_is_in_at_least_one_language() {
        let item = quote! {
            impl Axis {
                #[bind(python_only, js_only)]
                fn origin(&self) -> Point3 {
                    self.origin()
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Axis), item),
            Some("a `js_only` method cannot be `python_only` or `repr`".to_owned())
        );
    }

    #[test]
    fn a_python_only_class_has_no_js_only_method() {
        let item = quote! {
            impl Renderer {
                #[bind(js_only)]
                fn cpu() -> api::Renderer {
                    api::Renderer::cpu()
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Renderer, python_only), item),
            Some("a Python-only class has no `js_only` method".to_owned())
        );
    }

    #[test]
    fn a_class_can_store_snapshots_and_return_editable_forks() {
        let out = expand(
            quote!(wraps = api::Part, list, snapshot),
            quote!(impl Solid {}),
        )
        .expect("a class with snapshot storage")
        .to_string();
        assert!(out.contains("RefCell"), "{out}");
        assert!(out.contains("js_name = SolidList"), "{out}");
        assert!(out.contains(". fork ()"), "{out}");
    }

    #[test]
    fn a_python_only_class_has_no_javascript_wrapper() {
        let item = quote! {
            impl Renderer {
                fn cpu() -> api::Renderer {
                    api::Renderer::cpu()
                }
            }
        };
        let out = expand(quote!(wraps = api::Renderer, python_only), item)
            .expect("a Python-only class")
            .to_string();
        assert!(!out.contains("wasm_bindgen"), "{out}");
        assert!(out.contains("fn python_cpu"), "{out}");
        assert!(
            out.contains("pub const __PYTHON_ONLY_Renderer : bool = true"),
            "{out}"
        );
    }

    #[test]
    fn methods_of_one_name_in_each_language_have_their_own_bodies() {
        let item = quote! {
            impl Session {
                #[bind(python_only)]
                fn check(&self, preview: bool) -> String {
                    self.check(preview)
                }

                #[bind(js_only)]
                fn check(&self) -> String {
                    self.check(false)
                }
            }
        };
        let out = expand(quote!(wraps = api::Session), item)
            .expect("one method of each language")
            .to_string();
        let python = "# [cfg (feature = \"python\")] pub (super) fn python_check";
        let js = "# [cfg (feature = \"js\")] pub (super) fn js_check";
        assert!(out.contains(python), "{out}");
        assert!(out.contains(js), "{out}");
    }

    #[test]
    fn a_kind_of_method_needs_its_receiver_and_arguments() {
        let repr = quote! {
            impl Axis {
                #[bind(repr)]
                fn repr(&self, at: f64) -> String {
                    self.repr(at)
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Axis), repr),
            Some("a `repr` takes `&self` and nothing else".to_owned())
        );
        let operator = quote! {
            impl Part {
                #[bind(operator = "+")]
                fn fuse(a: &api::Part, b: &api::Part) -> api::Part {
                    a.fuse(b)
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Part), operator),
            Some("an operator's method takes `&self` and one argument".to_owned())
        );
    }

    #[test]
    fn a_result_javascript_cannot_give_is_refused() {
        let item = quote! {
            impl Part {
                fn named_volume(&self) -> (f64, String) {
                    (self.volume(), self.name())
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Part), item),
            Some("not in the type table as a JavaScript result".to_owned())
        );
    }

    #[test]
    fn an_operator_python_has_no_method_for_is_refused() {
        let item = quote! {
            impl Part {
                #[bind(operator = "/")]
                fn cut(&self, other: &api::Part) -> api::Part {
                    self.cut(other)
                }
            }
        };
        assert_eq!(
            error(quote!(wraps = api::Part), item),
            Some("no Python operator for `/`".to_owned())
        );
    }
}
