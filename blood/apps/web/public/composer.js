// Composer DOM bridge: the blood-web runtime owns the composer tree, this script adds the
// browser-only affordances it cannot express: caret sync into #composer-caret, clipboard
// files / large-paste-as-attachment into #composer-file-input, drag-and-drop onto [data-composer],
// the attach-button file picker trigger, caret restore after toolbar clicks and textarea autosize.
(function () {
  if (window.__t3ComposerBridge) return;
  window.__t3ComposerBridge = true;

  var LARGE_PASTE_BYTES = 32768;
  var MAX_HEIGHT = 260;
  var doc = document;

  function byId(id) { return doc.getElementById(id); }
  function textarea() { return byId("composer-input"); }
  function caretInput() { return byId("composer-caret"); }
  function fileInput() { return byId("composer-file-input"); }

  function byteLength(text) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
    return text.length;
  }

  function syncCaret() {
    var ta = textarea();
    var ci = caretInput();
    if (!ta || !ci) return;
    var pos = typeof ta.selectionStart === "number" ? ta.selectionStart : ta.value.length;
    var next = String(pos);
    if (ci.value !== next) ci.value = next;
    ci.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function restoreCaret() {
    var ta = textarea();
    var ci = caretInput();
    if (!ta) return;
    var raw = ci ? parseInt(ci.value, 10) : 0;
    var pos = isNaN(raw) ? ta.value.length : Math.max(0, Math.min(raw, ta.value.length));
    try {
      if (doc.activeElement !== ta) ta.focus({ preventScroll: true });
      ta.setSelectionRange(pos, pos);
    } catch (_e) {}
  }

  function hydratePreviews() {
    var imgs = doc.querySelectorAll("img.composer-attachment-thumb[data-preview]");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var want = img.getAttribute("data-preview");
      if (want && img.getAttribute("src") !== want) img.setAttribute("src", want);
    }
  }

  function autosize() {
    var ta = textarea();
    if (!ta) return;
    ta.style.height = "auto";
    var next = Math.min(ta.scrollHeight || 0, MAX_HEIGHT);
    if (next > 0) ta.style.height = next + "px";
  }

  function attachFiles(files) {
    var input = fileInput();
    if (!input || !files || !files.length) return false;
    try {
      var dt = new DataTransfer();
      for (var i = 0; i < files.length; i++) dt.items.add(files[i]);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    } catch (_e) {
      return false;
    }
  }

  function clipboardFiles(ev) {
    var out = [];
    var cd = ev.clipboardData;
    if (!cd) return out;
    if (cd.files && cd.files.length) {
      for (var i = 0; i < cd.files.length; i++) out.push(cd.files[i]);
      return out;
    }
    if (cd.items) {
      for (var j = 0; j < cd.items.length; j++) {
        var item = cd.items[j];
        if (item.kind === "file") {
          var f = item.getAsFile();
          if (f) out.push(f);
        }
      }
    }
    return out;
  }

  function insertText(text) {
    var ta = textarea();
    if (!ta) return;
    var start = typeof ta.selectionStart === "number" ? ta.selectionStart : ta.value.length;
    var end = typeof ta.selectionEnd === "number" ? ta.selectionEnd : ta.value.length;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    try { ta.setSelectionRange(start + text.length, start + text.length); } catch (_e) {}
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    syncCaret();
    autosize();
  }

  // ── caret sync ──────────────────────────────────────────────────────────────────────────
  doc.addEventListener("input", function (ev) {
    if (ev.target && ev.target.id === "composer-input") {
      syncCaret();
      autosize();
    }
  });
  doc.addEventListener("keyup", function (ev) {
    if (ev.target && ev.target.id === "composer-input") syncCaret();
  });
  doc.addEventListener("click", function (ev) {
    if (ev.target && ev.target.id === "composer-input") syncCaret();
  });
  doc.addEventListener("focusin", function (ev) {
    if (ev.target && ev.target.id === "composer-input") syncCaret();
  });
  doc.addEventListener("selectionchange", function () {
    if (doc.activeElement && doc.activeElement.id === "composer-input") syncCaret();
  });

  // ── paste: files + large text become attachments ────────────────────────────────────────
  doc.addEventListener("paste", function (ev) {
    var target = ev.target;
    if (!target || target.id !== "composer-input") return;
    if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey) return;
    var files = clipboardFiles(ev);
    if (files.length) {
      if (attachFiles(files)) ev.preventDefault();
      return;
    }
    var text = "";
    try { text = ev.clipboardData ? ev.clipboardData.getData("text/plain") : ""; } catch (_e) {}
    if (text && byteLength(text) >= LARGE_PASTE_BYTES) {
      var file = new File([text], "pasted-text.txt", { type: "text/plain" });
      if (attachFiles([file])) ev.preventDefault();
    }
  });

  // ── drag and drop ───────────────────────────────────────────────────────────────────────
  function composerOf(target) {
    return target && target.closest ? target.closest("[data-composer]") : null;
  }
  doc.addEventListener("dragenter", function (ev) {
    var box = composerOf(ev.target);
    if (!box) return;
    ev.preventDefault();
    box.classList.add("composer--dragover");
  });
  doc.addEventListener("dragover", function (ev) {
    var box = composerOf(ev.target);
    if (!box) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    box.classList.add("composer--dragover");
  });
  doc.addEventListener("dragleave", function (ev) {
    var box = composerOf(ev.target);
    if (!box) return;
    var next = ev.relatedTarget;
    if (!next || !box.contains(next)) box.classList.remove("composer--dragover");
  });
  doc.addEventListener("drop", function (ev) {
    var box = composerOf(ev.target);
    if (!box) return;
    ev.preventDefault();
    box.classList.remove("composer--dragover");
    var dt = ev.dataTransfer;
    if (!dt) return;
    var files = [];
    if (dt.files && dt.files.length) {
      for (var i = 0; i < dt.files.length; i++) files.push(dt.files[i]);
    }
    if (files.length) {
      attachFiles(files);
      return;
    }
    var text = "";
    try { text = dt.getData("text/plain"); } catch (_e) {}
    if (text) {
      var ta = textarea();
      if (ta) {
        try { ta.focus({ preventScroll: true }); } catch (_e) {}
        insertText(text);
      }
    }
  });

  // ── attach button + file input reset + refocus ──────────────────────────────────────────
  doc.addEventListener("click", function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var openBtn = target.closest("[data-open-files]");
    if (openBtn) {
      var input = fileInput();
      if (input) {
        input.value = "";
        input.click();
      }
      return;
    }
    var box = composerOf(target);
    if (!box) return;
    var tag = target.tagName ? target.tagName.toLowerCase() : "";
    if (tag === "textarea" || tag === "input") return;
    if (target.closest("[data-composer-popover]")) return;
    window.requestAnimationFrame(function () {
      restoreCaret();
      autosize();
    });
  });
  doc.addEventListener("change", function (ev) {
    if (ev.target && ev.target.id === "composer-file-input") {
      window.requestAnimationFrame(function () { restoreCaret(); autosize(); });
    }
  });

  function refreshDom() {
    hydratePreviews();
    autosize();
  }
  var pendingRefresh = false;
  function scheduleRefresh() {
    if (pendingRefresh) return;
    pendingRefresh = true;
    window.requestAnimationFrame(function () {
      pendingRefresh = false;
      refreshDom();
    });
  }
  if (typeof MutationObserver !== "undefined" && doc.body) {
    var mo = new MutationObserver(scheduleRefresh);
    mo.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-preview"] });
  }
  refreshDom();

  if (doc.documentElement) doc.documentElement.setAttribute("data-composer-bridge", "1");
})();
