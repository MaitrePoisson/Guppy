// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::text;
use crate::security;
use serde_json::Value;
use tauri::Webview;
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler, ExecuteScriptCompletedHandler};
use windows_core::{w, HSTRING};


pub fn execute_script(webview: &Webview, script: &str) -> std::sync::mpsc::Receiver<Option<String>> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let script = HSTRING::from(script);
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let answer = sender.clone();
        let done = ExecuteScriptCompletedHandler::create(Box::new(move |error, result| {
            let _ = answer.send(error.ok().map(|_| result));
            Ok(())
        }));
        if core.ExecuteScript(&script, &done).is_err() {
            let _ = sender.send(None);
        }
    });
    receiver
}

pub const DENIED_QUERIES: &str = "(()=>{const query=Permissions.prototype.query;Permissions.prototype.query=function(descriptor){return query.call(this,descriptor).then((status)=>{if(descriptor&&descriptor.name==='clipboard-read')Object.defineProperty(status,'state',{value:'denied'});return status;});};})();";

pub const HIDE_TAURI: &str = "(()=>{if(location.hostname!=='guppy.localhost')delete window.__TAURI__;})();";

pub const WHEEL_ZOOM: &str = "(()=>{const M='guppy-zoom:';const send=(d)=>{if(typeof window.guppyZoom==='function')window.guppyZoom(JSON.stringify({guppyZoom:d}));else if(parent!==window)parent.postMessage(M+d,'*');};let sum=0,sign=0,last=-1e9;const onWheel=(e)=>{if(!e.isTrusted||!e.ctrlKey||!e.deltaY)return;e.preventDefault();const d=e.deltaY<0?1:-1;if(d!==sign||e.timeStamp-last>300){sum=0;sign=d;send(d);}else{sum+=Math.abs(e.deltaY)*(e.deltaMode===1?33:1);if(sum>=90){sum=0;send(d);}}last=e.timeStamp;};const arm=()=>{const how={capture:true,passive:false};removeEventListener('wheel',onWheel,how);addEventListener('wheel',onWheel,how);};arm();addEventListener('load',()=>requestAnimationFrame(()=>requestAnimationFrame(arm)),{once:true});addEventListener('message',(e)=>{if(e.source&&e.source!==window&&e.source.parent===window&&typeof e.data==='string'&&(e.data===M+'1'||e.data===M+'-1'))send(Number(e.data.slice(M.length)));});})();";

pub fn watch_wheel<F>(webview: &Webview, handle: F)
where
    F: Fn(i32) + Send + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = core.CallDevToolsProtocolMethod(w!("Runtime.addBinding"), w!("{\"name\":\"guppyZoom\"}"), &done);
        let enabled = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = core.CallDevToolsProtocolMethod(w!("Runtime.enable"), w!("{}"), &enabled);
        if let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(w!("Runtime.bindingCalled")) {
            let _ = receiver.add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let call = args.and_then(|a| text(|v| a.ParameterObjectAsJson(v))).and_then(|json| serde_json::from_str::<Value>(&json).ok());
                    let called = call.as_ref().filter(|c| c["name"] == "guppyZoom").and_then(|c| c["payload"].as_str());
                    if let Some(dir) = called.and_then(security::wheel_direction) {
                        handle(dir);
                    }
                    Ok(())
                })),
                &mut Default::default(),
            );
        }
    });
}
