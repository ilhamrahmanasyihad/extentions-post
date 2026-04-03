// Background service worker
console.log("Auto Poster background service worker aktif.");

// =====================================================================
// CDP Helper Functions
// =====================================================================

function cdpAttach(target) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach(target, '1.3', () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  });
}

function cdpSend(target, method, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand(target, method, params, (result) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(result);
    });
  });
}

function cdpDetach(target) {
  return new Promise((resolve) => {
    chrome.debugger.detach(target, () => resolve());
  });
}

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// =====================================================================
// Expression: Cari caption area & kembalikan koordinat untuk mouse click
// =====================================================================
const GET_CAPTION_COORDS_EXPR = `(function() {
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

  if (!area) return { found: false };

  const rect = area.getBoundingClientRect();
  return {
    found: true,
    x: Math.round(rect.x + rect.width / 2),
    y: Math.round(rect.y + rect.height / 2),
    tag: area.tagName,
    label: area.getAttribute('aria-label')
  };
})()`;

// =====================================================================
// Expression: Verifikasi caption terisi (cek DOM + Lexical state)
// =====================================================================
const VERIFY_CAPTION_EXPR = `(function() {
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

  if (!area) return { verified: false, content: '', lexicalState: 'no_area' };

  const content = area.textContent.trim();

  // Cek Lexical editor state
  let lexicalState = 'not_found';
  let el = area;
  while (el) {
    for (const key of Object.keys(el)) {
      if (key.startsWith('__lexicalEditor')) {
        try {
          const editor = el[key];
          const state = editor.getEditorState();
          const json = JSON.stringify(state.toJSON());
          lexicalState = json.length > 50 ? 'has_content' : 'empty';
        } catch(e) {
          lexicalState = 'error: ' + e.message;
        }
        break;
      }
    }
    if (lexicalState !== 'not_found') break;
    el = el.parentElement;
  }

  return {
    verified: content.length > 0,
    content: content.substring(0, 120),
    lexicalState: lexicalState
  };
})()`;

// =====================================================================
// Handler utama
// =====================================================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // =================================================================
  // CDP Handler: Native keyboard input via chrome.debugger
  // =================================================================
  if (message.action === 'insertCaptionCDP') {
    const tabId = sender.tab.id;
    const text = message.text;
    const debugTarget = { tabId: tabId };

    console.log("CDP: Menerima permintaan untuk tab", tabId);

    (async () => {
      try {
        // 1. Attach debugger
        await cdpAttach(debugTarget);
        console.log("CDP: Debugger attached");

        // 2. Dapatkan koordinat caption area
        const coordsResult = await cdpSend(debugTarget, 'Runtime.evaluate', {
          expression: GET_CAPTION_COORDS_EXPR,
          returnByValue: true
        });

        const coords = coordsResult?.result?.value;
        if (!coords || !coords.found) {
          throw new Error('Caption area tidak ditemukan');
        }
        console.log("CDP: Caption area ditemukan di", coords.x, coords.y);

        // 3. NATIVE MOUSE CLICK — bukan JS .click()
        // Ini mengaktifkan Lexical focus management secara benar
        await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: coords.x,
          y: coords.y,
          button: 'left',
          clickCount: 1
        });
        await delay(50);
        await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: coords.x,
          y: coords.y,
          button: 'left',
          clickCount: 1
        });
        console.log("CDP: Native mouse click sent");

        // 4. Tunggu Lexical activate focus handlers
        await delay(800);

        // 5. KETIK PER KARAKTER via Input.dispatchKeyEvent
        //    Ini menghasilkan keydown → beforeinput → input → keyup
        //    yang IDENTIK dengan user mengetik di keyboard.
        console.log("CDP: Mulai mengetik", text.length, "karakter...");
        for (let i = 0; i < text.length; i++) {
          const char = text[i];

          if (char === '\n') {
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'rawKeyDown', key: 'Enter', code: 'Enter',
              windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
            });
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'keyUp', key: 'Enter', code: 'Enter',
              windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
            });
          } else {
            // keyDown with text → triggers beforeinput + input
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'keyDown', text: char, key: char, unmodifiedText: char
            });
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'keyUp', key: char
            });
          }

          // Delay setiap 10 karakter agar editor bisa memproses
          if (i > 0 && i % 10 === 0) await delay(30);
        }
        console.log("CDP: Selesai mengetik");

        // 6. Tunggu editor selesai memproses
        await delay(1000);

        // 7. Verifikasi - cek DOM DAN Lexical state
        const verifyResult = await cdpSend(debugTarget, 'Runtime.evaluate', {
          expression: VERIFY_CAPTION_EXPR,
          returnByValue: true
        });
        const verifyData = verifyResult?.result?.value;
        console.log("CDP: Verifikasi:", JSON.stringify(verifyData));

        let success = verifyData?.verified === true;

        // 8. Jika DOM punya content tapi Lexical kosong, coba Input.insertText
        if (success && verifyData?.lexicalState === 'empty') {
          console.log("CDP: DOM terisi tapi Lexical state kosong! Mencoba ulang dgn insertText...");

          // Clear existing DOM content dulu
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'a', code: 'KeyA',
            modifiers: 4, windowsVirtualKeyCode: 65 // Cmd+A (select all)
          });
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4
          });
          await delay(200);

          // Delete selection
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'Backspace', code: 'Backspace',
            windowsVirtualKeyCode: 8
          });
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'Backspace', code: 'Backspace'
          });
          await delay(300);

          // Re-click for fresh focus
          await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
            type: 'mousePressed', x: coords.x, y: coords.y,
            button: 'left', clickCount: 1
          });
          await delay(50);
          await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased', x: coords.x, y: coords.y,
            button: 'left', clickCount: 1
          });
          await delay(500);

          // Try Input.insertText
          await cdpSend(debugTarget, 'Input.insertText', { text: text });
          await delay(1000);

          // Re-verify
          const reVerify = await cdpSend(debugTarget, 'Runtime.evaluate', {
            expression: VERIFY_CAPTION_EXPR,
            returnByValue: true
          });
          const rv = reVerify?.result?.value;
          console.log("CDP: Re-verify setelah insertText:", JSON.stringify(rv));
          success = rv?.verified === true;
        }

        // 9. Detach debugger
        await cdpDetach(debugTarget);
        console.log("CDP: Detached, success:", success);

        sendResponse({
          success: success,
          method: 'CDP',
          content: verifyData?.content || '',
          lexicalState: verifyData?.lexicalState || 'unknown'
        });

      } catch (err) {
        console.error("CDP Error:", err);
        try { await cdpDetach(debugTarget); } catch(e) {}
        sendResponse({ success: false, error: err.message, method: 'CDP' });
      }
    })();

    return true;
  }

  // =================================================================
  // MAIN world insertion (fallback)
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

  // =================================================================
  // Generic CDP Typing: Untuk platform apa saja (Twitter, Facebook, dll)
  // Content script mengirim koordinat element + teks, background mengetik
  // via native keyboard events.
  // =================================================================
  if (message.action === 'cdpTypeText') {
    const tabId = sender.tab.id;
    const { text, x, y, selector, skipClear } = message;
    const debugTarget = { tabId: tabId };

    console.log("CDP Generic: Menerima permintaan typing untuk tab", tabId, "at", x, y);

    (async () => {
      try {
        await cdpAttach(debugTarget);
        console.log("CDP Generic: Debugger attached");

        let clickX = x;
        let clickY = y;

        // Jika koordinat tidak diberikan tapi selector ada, temukan elemennya
        if ((!clickX || !clickY) && selector) {
          const coordsResult = await cdpSend(debugTarget, 'Runtime.evaluate', {
            expression: `(function() {
              const el = document.querySelector('${selector.replace(/'/g, "\\'")}');
              if (!el) return null;
              const rect = el.getBoundingClientRect();
              return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
            })()`,
            returnByValue: true
          });
          const c = coordsResult?.result?.value;
          if (c) { clickX = c.x; clickY = c.y; }
        }

        if (!clickX || !clickY) {
          throw new Error('Koordinat element tidak tersedia');
        }

        // 1. Native mouse click
        await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mousePressed', x: clickX, y: clickY, button: 'left', clickCount: 1
        });
        await delay(50);
        await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: clickX, y: clickY, button: 'left', clickCount: 1
        });
        console.log("CDP Generic: Mouse click at", clickX, clickY);

        await delay(600);

        // 2. (Opsional) Select All + Delete - clear existing content
        // Dilewati jika skipClear=true (misalnya Twitter compose yang masih kosong)
        if (!skipClear) {
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'a', code: 'KeyA',
            modifiers: 4, windowsVirtualKeyCode: 65
          });
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 4
          });
          await delay(100);
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'rawKeyDown', key: 'Backspace', code: 'Backspace',
            windowsVirtualKeyCode: 8
          });
          await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
            type: 'keyUp', key: 'Backspace', code: 'Backspace'
          });
          await delay(300);
        }

        // 3. Re-click untuk fresh cursor position
        await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mousePressed', x: clickX, y: clickY, button: 'left', clickCount: 1
        });
        await delay(50);
        await cdpSend(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: clickX, y: clickY, button: 'left', clickCount: 1
        });
        await delay(400);

        // 4. Ketik per karakter
        console.log("CDP Generic: Mengetik", text.length, "karakter...");
        for (let i = 0; i < text.length; i++) {
          const char = text[i];
          if (char === '\n') {
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'rawKeyDown', key: 'Enter', code: 'Enter',
              windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
            });
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'keyUp', key: 'Enter', code: 'Enter',
              windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
            });
          } else {
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'keyDown', text: char, key: char, unmodifiedText: char
            });
            await cdpSend(debugTarget, 'Input.dispatchKeyEvent', {
              type: 'keyUp', key: char
            });
          }
          if (i > 0 && i % 10 === 0) await delay(30);
        }

        await delay(500);

        // 5. Detach
        await cdpDetach(debugTarget);
        console.log("CDP Generic: Done, detached");

        sendResponse({ success: true, method: 'CDP_generic' });

      } catch (err) {
        console.error("CDP Generic Error:", err);
        try { await cdpDetach(debugTarget); } catch(e) {}
        sendResponse({ success: false, error: err.message });
      }
    })();

    return true;
  }
});
