// Background service worker for Firefox
console.log("Auto Poster background service worker aktif (Firefox Version).");

// =====================================================================
// Handler utama
// =====================================================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // =================================================================
  // MAIN world insertion (fallback from Chrome, now primary in FF)
  // =================================================================
  if (message.action === 'insertCaption') {
    const tabId = sender.tab.id;
    const text = message.text;

    console.log("Background: insertCaption MAIN world untuk tab", tabId);

    chrome.scripting.executeScript({
      target: { tabId: tabId },
      world: 'MAIN',
      func: (captionText) => {
        const dialogs = document.querySelectorAll('div[role="dialog"]');
        const dialog = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;

        let area = dialog.querySelector('div[aria-label="Write a caption..."]')
          || dialog.querySelector('div[aria-label="Tulis keterangan..."]')
          || dialog.querySelector('div[aria-label="Write a caption…"]')
          || dialog.querySelector('div[aria-label="Tulis keterangan…"]')
          || dialog.querySelector('div[aria-label*="caption" i]')
          || dialog.querySelector('div[aria-label*="keterangan" i]')
          || dialog.querySelector('div[role="textbox"][contenteditable="true"]');

        if (!area) {
          const editables = dialog.querySelectorAll('div[contenteditable="true"]');
          for (const el of editables) {
            if (el.offsetParent !== null && el.offsetWidth > 100) {
              area = el;
              break;
            }
          }
        }

        if (!area) return false;

        area.click();
        area.focus();

        const sel = window.getSelection();
        sel.removeAllRanges();
        const range = document.createRange();
        const p = area.querySelector('p');
        if (p) {
          const br = p.querySelector('br');
          if (br) { range.setStartBefore(br); range.setEndBefore(br); }
          else if (p.childNodes.length > 0) { range.selectNodeContents(p); }
          else { range.setStart(p, 0); range.collapse(true); }
        } else {
          range.selectNodeContents(area);
          range.collapse(true);
        }
        sel.addRange(range);

        const result = document.execCommand('insertText', false, captionText);
        return result && area.textContent.trim().length > 0;
      },
      args: [text]
    }).then((results) => {
      const success = results && results[0] && results[0].result;
      sendResponse({ success: success });
    }).catch((err) => {
      sendResponse({ success: false, error: err.message });
    });

    return true;
  }
});

// Buka popup.html di tab baru saat ikon ekstensi diklik (Khusus Firefox)
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") });
});
