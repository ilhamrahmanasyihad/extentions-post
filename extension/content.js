// Content script - hanya mendefinisikan fungsi-fungsi automation.
// startAutomation() dipanggil oleh popup.js via chrome.scripting.executeScript args.
console.log("Auto Poster: Fungsi automation dimuat.");

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Mengubah Data URL (Base64) kembali menjadi objek File
async function dataUrlToFile(dataUrl, fileName, mimeType) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName, { type: mimeType });
}

// Simulasi upload file ke elemen input[type=file] menggunakan DataTransfer API
// Mendukung single file (File) atau array of files ([File, File, ...])
function injectFileToInput(fileInput, files) {
  const dataTransfer = new DataTransfer();
  const fileArray = Array.isArray(files) ? files : [files];
  
  fileArray.forEach(file => {
    dataTransfer.items.add(file);
  });
  
  fileInput.files = dataTransfer.files;
  fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  console.log("File berhasil disuntikkan ke input:", fileArray.length, "file(s) -", fileArray.map(f => f.name).join(', '));
}

// Simulasi drag-and-drop ke elemen dropzone
function simulateDropOnElement(dropzone, file) {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(file);

  const events = ['dragenter', 'dragover', 'drop'];
  events.forEach(eventType => {
    const event = new DragEvent(eventType, {
      bubbles: true,
      cancelable: true,
      dataTransfer: dataTransfer
    });
    dropzone.dispatchEvent(event);
  });
  console.log("File di-drop ke dropzone:", file.name);
}

// Mendeteksi platform berdasarkan hostname
function detectPlatform(host) {
  if (host.includes("instagram.com")) return "Instagram";
  if (host.includes("tiktok.com")) return "TikTok";
  if (host.includes("facebook.com")) return "Facebook";
  if (host.includes("twitter.com") || host.includes("x.com")) return "Twitter/X";
  if (host.includes("youtube.com")) return "YouTube";
  return "Unknown";
}

// Simpan hasil posting ke storage
async function savePostResult(result) {
  return new Promise((resolve) => {
    chrome.storage.local.get(['postResults'], (data) => {
      const results = data.postResults || [];
      results.push(result);
      // Simpan maksimal 100 hasil terakhir
      if (results.length > 100) results.splice(0, results.length - 100);
      chrome.storage.local.set({ postResults: results }, resolve);
    });
  });
}

// Monitor perubahan URL setelah posting (redirect ke URL post)
async function waitForUrlChange(originalUrl, maxWaitMs) {
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    await sleep(2000);
    const currentUrl = window.location.href;
    if (currentUrl !== originalUrl) {
      return currentUrl;
    }
  }
  return window.location.href;
}

async function startAutomation(task) {
  await sleep(2000);
  
  const text = task.text;
  let mediaFiles = []; // Array of File objects
  
  // Multi-file support: konversi semua file dari task.files
  if (task.files && task.files.length > 0) {
    for (const fileData of task.files) {
      try {
        const file = await dataUrlToFile(fileData.dataURL, fileData.name, fileData.mime);
        mediaFiles.push(file);
        console.log("File berhasil dikonversi:", file.name, file.size, "bytes");
      } catch (e) {
        console.error("Gagal memproses file:", fileData.name, e);
      }
    }
    console.log("Total file dikonversi:", mediaFiles.length);
  } 
  // Backward compat: single file (format lama)
  else if (task.fileDataURL) {
    try {
      const file = await dataUrlToFile(task.fileDataURL, task.fileName, task.fileMime);
      mediaFiles.push(file);
      console.log("File berhasil dikonversi:", file.name, file.size, "bytes");
    } catch (e) {
      console.error("Gagal memproses file media:", e);
    }
  }

  const host = window.location.hostname;
  const originalUrl = window.location.href;
  const platform = detectPlatform(host);
  let success = false;
  
  // Untuk backward compat, sediakan juga single file reference
  const mediaFile = mediaFiles.length > 0 ? mediaFiles[0] : null;
  
  console.log("Menjalankan automation untuk:", platform, "dengan", mediaFiles.length, "file(s)");
  
  if (host.includes("instagram.com")) {
    success = await automateInstagram(text, mediaFiles);
  } else if (host.includes("tiktok.com")) {
    success = await automateTikTok(text, mediaFile);
  } else if (host.includes("facebook.com")) {
    success = await automateFacebook(text, mediaFile);
  } else if (host.includes("twitter.com") || host.includes("x.com")) {
    success = await automateTwitter(text, mediaFiles, task.files || []);
  } else if (host.includes("youtube.com")) {
    success = await automateYouTube(text, mediaFile);
  } else {
    console.warn("Domain tidak dikenali:", host);
  }

  // Tunggu URL berubah (tanda posting berhasil di beberapa platform)
  let postUrl = originalUrl;
  if (success) {
    console.log("Auto Poster: Menunggu redirect ke URL post...");
    postUrl = await waitForUrlChange(originalUrl, 15000);
    if (postUrl !== originalUrl) {
      console.log("Auto Poster: URL berubah ke:", postUrl);
    }
  }
  
  // Simpan hasil
  const result = {
    platform: platform,
    success: success,
    caption: text.substring(0, 80) + (text.length > 80 ? '...' : ''),
    postUrl: postUrl,
    originalUrl: originalUrl,
    hasMedia: mediaFiles.length > 0,
    mediaCount: mediaFiles.length,
    mediaName: mediaFiles.length > 0 ? mediaFiles.map(f => f.name).join(', ') : null,
    timestamp: Date.now(),
    date: new Date().toLocaleString('id-ID')
  };
  
  console.log("Auto Poster: Hasil posting:", JSON.stringify(result));
  
  try {
    await savePostResult(result);
    console.log("Auto Poster: Hasil disimpan ke storage.");
  } catch (e) {
    console.error("Auto Poster: Gagal menyimpan hasil:", e);
  }
}

// ====================== INSTAGRAM ======================
// Parameter files: array of File objects (multi-image carousel support)
async function automateInstagram(text, files) {
  console.log("=== Instagram Automation ===");
  
  // Normalize: pastikan files adalah array
  const mediaFiles = Array.isArray(files) ? files : (files ? [files] : []);
  
  if (mediaFiles.length > 0) {
    console.log("Instagram: Upload", mediaFiles.length, "file(s):", mediaFiles.map(f => f.name).join(', '));
    
    // Cari semua hidden file input di halaman
    const fileInputs = document.querySelectorAll('input[type="file"]');
    console.log("Instagram: Menemukan", fileInputs.length, "file input(s)");
    
    if (fileInputs.length > 0) {
      const fileInput = fileInputs[fileInputs.length - 1];
      // Inject semua file sekaligus (Instagram carousel)
      injectFileToInput(fileInput, mediaFiles);
      await sleep(4000); // Tunggu preview dimuat
      
      // ======= STEP 1: Crop → klik "Next" / "Berikutnya" =======
      // Ubah Aspek Rasio (Crop) ke Original jika memungkinkan
      console.log("Instagram: Mengubah aspect ratio ke Original...");
      try {
        const svgLabels = [
          'Select crop', 'select crop', 'Select Crop', 
          'Pilih pangkas', 'pilih pangkas', 'Crop', 'crop',
          'Select aspect ratio', 'Pilih rasio aspek'
        ];
        
        let cropBtn = null;
        for (const label of svgLabels) {
          const svgs = document.querySelectorAll(`svg[aria-label="${label}"]`);
          if (svgs.length > 0) {
            cropBtn = svgs[0].closest('button');
            if (cropBtn) break;
          }
        }
        if (!cropBtn) {
           for (const label of svgLabels) {
               const btn = document.querySelector(`button[aria-label="${label}"]`);
               if (btn) {
                   cropBtn = btn;
                   break;
               }
           }
        }

        if (cropBtn) {
           cropBtn.click();
           await sleep(1000); // Tunggu popup menu rasio muncul
           
           let originalSet = false;
           // Cari div/span yang teksnya "Original" atau "Asli"
           const allEls = document.querySelectorAll('div, span, button');
           for (const el of allEls) {
               // Pilih elemen yang teks pastinya "original" atau "asli", tapi juga tidak membungkus terlalu banyak children (untuk menghindari text gabungan di div parent)
               const txt = el.textContent.trim().toLowerCase();
               if ((txt === 'original' || txt === 'asli') && !el.children.length) {
                   // kita temukan leaf element berteks "original"
                   const clickable = el.closest('div[role="button"], div[role="menuitem"], button') || el;
                   clickable.click();
                   console.log("Instagram: Ratio diset ke Original.");
                   originalSet = true;
                   await sleep(1000); // Tunggu transisi crop selesai
                   break;
               }
           }
           
           // Tutup dropdown jika masih terbuka dan jika belum klik di tempat lain
           const menus = document.querySelectorAll('div[role="menu"]');
           if (menus.length > 0) {
             const svgCrop = document.querySelectorAll(`svg[aria-label="Select crop"]`);
             if (svgCrop.length) {
               const btn = svgCrop[0].closest('button');
               if (btn) { btn.click(); await sleep(500); }
             }
           }
           
           if (!originalSet) {
              console.warn("Instagram: Opsi Original tidak ditemukan.");
           }
        } else {
           console.warn("Instagram: Tombol crop/rasio aspek tidak ditemukan.");
        }
      } catch (e) {
        console.warn("Instagram: Error saat set crop ke Original:", e);
      }

      console.log("Instagram: Mencari tombol Next (Crop step)...");
      let nextBtn = findInstagramButton(['next', 'berikutnya']);
      if (nextBtn) {
        nextBtn.click();
        console.log("Instagram: Klik Next (Crop → Filter)");
        await sleep(3000);
      } else {
        console.warn("Instagram: Tombol Next tidak ditemukan di step Crop.");
      }
      
      // ======= STEP 2: Filter → klik "Next" / "Berikutnya" =======
      console.log("Instagram: Mencari tombol Next (Filter step)...");
      nextBtn = findInstagramButton(['next', 'berikutnya']);
      if (nextBtn) {
        nextBtn.click();
        console.log("Instagram: Klik Next (Filter → Caption)");
        await sleep(3000);
      } else {
        console.warn("Instagram: Tombol Next tidak ditemukan di step Filter.");
      }
      
      // ======= STEP 3: Isi Caption =======
      console.log("Instagram: Mencari area caption...");
      await sleep(2000);
      
      // Cari area caption di dalam dialog (bukan di halaman utama)
      const dialogs = document.querySelectorAll('div[role="dialog"]');
      const searchRoot = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
      
      // Coba berbagai selector caption
      let captionArea = searchRoot.querySelector('div[aria-label="Write a caption..."]')
        || searchRoot.querySelector('div[aria-label="Tulis keterangan..."]')
        || searchRoot.querySelector('div[aria-label="Write a caption…"]')
        || searchRoot.querySelector('div[aria-label="Tulis keterangan…"]')
        || searchRoot.querySelector('div[aria-label*="caption" i]')
        || searchRoot.querySelector('div[aria-label*="keterangan" i]')
        || searchRoot.querySelector('div[role="textbox"][contenteditable="true"]');
      
      // Fallback: cari semua contenteditable div di dalam dialog
      if (!captionArea) {
        const editables = searchRoot.querySelectorAll('div[contenteditable="true"]');
        console.log("Instagram: Fallback - menemukan", editables.length, "contenteditable div(s)");
        for (const el of editables) {
          if (el.offsetParent !== null && el.offsetWidth > 100) {
            captionArea = el;
            break;
          }
        }
      }
      
      if (captionArea) {
        console.log("Instagram: Caption area ditemukan:", captionArea.tagName, captionArea.getAttribute('aria-label'));
        captionArea.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await sleep(500);
        
        let captionFilled = false;
        
        // ==============================================================
        // METODE UTAMA: CDP (Chrome DevTools Protocol) via chrome.debugger
        // Input.insertText mengirim teks melalui native browser input pipeline,
        // menghasilkan beforeinput/input events yang IDENTIK dengan user mengetik.
        // Ini adalah metode paling reliable karena event benar-benar native.
        // ==============================================================
        for (let attempt = 1; attempt <= 2 && !captionFilled; attempt++) {
          console.log("Instagram: [CDP] Percobaan ke-" + attempt);
          
          // Pre-focus dari content script
          captionArea.click();
          captionArea.focus();
          await sleep(300);
          
          try {
            const cdpResponse = await new Promise((resolve) => {
              chrome.runtime.sendMessage(
                { action: 'insertCaptionCDP', text: text },
                (resp) => {
                  if (chrome.runtime.lastError) {
                    console.warn("Instagram: [CDP] sendMessage error:", chrome.runtime.lastError.message);
                    resolve({ success: false, error: chrome.runtime.lastError.message });
                  } else {
                    resolve(resp || { success: false });
                  }
                }
              );
            });
            
            console.log("Instagram: [CDP] Response:", JSON.stringify(cdpResponse));
            
            if (cdpResponse && cdpResponse.success) {
              await sleep(500);
              const content = captionArea.textContent.trim();
              if (content.length > 0) {
                captionFilled = true;
                console.log("Instagram: ✅ Caption berhasil diisi via CDP! Content:", content.substring(0, 80));
                console.log("Instagram: [CDP] Lexical state:", cdpResponse.lexicalState || 'unknown');
              }
            }
          } catch (e) {
            console.warn("Instagram: [CDP] Error:", e);
          }
          
          if (!captionFilled && attempt < 2) {
            await sleep(1500);
          }
        }
        
        // ==============================================================
        // FALLBACK 1: Insert caption via MAIN world (melalui background.js)
        // execCommand('insertText') di konteks JS yang sama dengan Lexical.
        // ==============================================================
        if (!captionFilled) {
          for (let attempt = 1; attempt <= 3 && !captionFilled; attempt++) {
            console.log("Instagram: [MAIN world] Percobaan ke-" + attempt);
            
            captionArea.click();
            captionArea.focus();
            await sleep(300);
            
            try {
              const response = await new Promise((resolve) => {
                chrome.runtime.sendMessage(
                  { action: 'insertCaption', text: text },
                  (resp) => {
                    if (chrome.runtime.lastError) {
                      console.warn("Instagram: sendMessage error:", chrome.runtime.lastError.message);
                      resolve({ success: false });
                    } else {
                      resolve(resp || { success: false });
                    }
                  }
                );
              });
              
              console.log("Instagram: [MAIN world] Response:", JSON.stringify(response));
              
              if (response && response.success) {
                await sleep(500);
                const content = captionArea.textContent.trim();
                if (content.length > 0) {
                  captionFilled = true;
                  console.log("Instagram: Caption berhasil diisi via MAIN world! Content:", content.substring(0, 80));
                }
              }
            } catch (e) {
              console.warn("Instagram: [MAIN world] Error:", e);
            }
            
            if (!captionFilled) {
              await sleep(1000);
            }
          }
        }
        
        // ==============================================================
        // FALLBACK 2: execCommand dari ISOLATED world (dengan retry)
        // ==============================================================
        if (!captionFilled) {
          for (let attempt = 1; attempt <= 3 && !captionFilled; attempt++) {
            console.log("Instagram: [ISOLATED execCommand] Percobaan ke-" + attempt);
            
            captionArea.click();
            await sleep(200);
            captionArea.focus();
            await sleep(200);
            
            // Set caret position
            const sel = window.getSelection();
            sel.removeAllRanges();
            const range = document.createRange();
            const p = captionArea.querySelector('p');
            if (p) {
              const br = p.querySelector('br');
              if (br) {
                range.setStartBefore(br);
                range.setEndBefore(br);
              } else if (p.childNodes.length > 0) {
                range.selectNodeContents(p);
              } else {
                range.setStart(p, 0);
                range.collapse(true);
              }
            } else {
              range.selectNodeContents(captionArea);
              range.collapse(true);
            }
            sel.addRange(range);
            await sleep(100);
            
            const result = document.execCommand('insertText', false, text);
            console.log("Instagram: [ISOLATED] execCommand result:", result);
            await sleep(500);
            
            if (captionArea.textContent.trim().length > 0) {
              captionFilled = true;
              console.log("Instagram: Caption diisi via ISOLATED world execCommand!");
            } else {
              await sleep(500);
            }
          }
        }
        
        // ==============================================================
        // FALLBACK 3: Clipboard paste simulation
        // ==============================================================
        if (!captionFilled) {
          console.log("Instagram: [Paste] Mencoba clipboard paste...");
          captionArea.click();
          captionArea.focus();
          await sleep(300);
          
          try {
            const dt = new DataTransfer();
            dt.setData('text/plain', text);
            captionArea.dispatchEvent(new ClipboardEvent('paste', {
              clipboardData: dt,
              bubbles: true,
              cancelable: true,
              composed: true
            }));
            await sleep(500);
            
            if (captionArea.textContent.trim().length > 0) {
              captionFilled = true;
              console.log("Instagram: Caption diisi via clipboard paste!");
            }
          } catch (e) {
            console.warn("Instagram: Paste fallback gagal:", e);
          }
        }
        
        // ==============================================================
        // FALLBACK 4: Direct DOM manipulation (terakhir)
        // ==============================================================
        if (!captionFilled) {
          console.log("Instagram: [DOM] Mencoba direct DOM manipulation...");
          try {
            const pEl = captionArea.querySelector('p');
            if (pEl) {
              pEl.innerHTML = '<span data-lexical-text="true">' + 
                text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + 
                '</span>';
            } else {
              captionArea.textContent = text;
            }
            
            // Trigger events agar React/Lexical mendeteksi perubahan
            captionArea.dispatchEvent(new Event('input', { bubbles: true }));
            captionArea.dispatchEvent(new Event('change', { bubbles: true }));
            await sleep(500);
            
            console.log("Instagram: Caption di-set via DOM manipulation (mungkin tidak tersimpan di Lexical state).");
          } catch (e) {
            console.warn("Instagram: DOM manipulation gagal:", e);
          }
        }
        
        console.log("Instagram: === HASIL CAPTION ===");
        console.log("Instagram: captionFilled:", captionFilled);
        console.log("Instagram: DOM content:", captionArea.textContent.substring(0, 100));
        
        // PENTING: Blur caption area untuk memaksa Lexical commit state
        // Lexical kadang hanya commit state saat editor kehilangan focus (blur).
        // Tanpa ini, teks bisa muncul di DOM tapi tidak tersimpan di Lexical state.
        try {
          captionArea.blur();
          console.log("Instagram: Caption area di-blur untuk force Lexical commit.");
        } catch(e) {}
        
        await sleep(2000);
        
        // ======= STEP 4: Klik "Share" / "Bagikan" =======
        const shareBtn = findInstagramButton(['share', 'bagikan']);
        if (shareBtn) {
          shareBtn.click();
          console.log("Instagram: Klik Share - posting sedang diproses!");
          return true;
        } else {
          console.log("Instagram: Tombol Share tidak ditemukan. Silakan klik manual.");
          return false;
        }
      } else {
        console.warn("Instagram: Area caption tidak ditemukan setelah navigasi step.");
        return false;
      }
    } else {
      console.warn("Instagram: Tidak ada file input ditemukan. Pastikan modal 'Create new post' sudah terbuka.");
      return false;
    }
  }

  // ======= Jika tidak ada file (komentar biasa) =======
  await sleep(1000);
  const commentBox = document.querySelector('textarea[placeholder*="comment" i], textarea[placeholder*="komentar" i], textarea[aria-label*="comment" i]');
  if (commentBox) {
    commentBox.click();
    commentBox.focus();
    await sleep(500);
    setNativeValue(commentBox, text);
    commentBox.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(500);
    
    const postBtn = document.querySelector('button[type="submit"]') || 
      Array.from(document.querySelectorAll('div[role="button"]')).find(el => {
        const t = el.textContent.trim().toLowerCase();
        return t === 'post' || t === 'kirim';
      });
    if (postBtn) {
      postBtn.click();
      console.log("Instagram: Komentar terkirim!");
      return true;
    }
    return false;
  }
  
  console.warn("Instagram: Tidak menemukan area komentar atau caption.");
  return false;
}

// Helper: Mencari button/div[role=button] di Instagram berdasarkan teks
// PENTING: Pencarian dilakukan di dalam dialog "Create new post" terlebih dahulu,
// agar tidak salah mengklik elemen "Share" yang ada di halaman utama.
function findInstagramButton(textOptions) {
  // Cari dialog Create Post terlebih dahulu
  const dialogs = document.querySelectorAll('div[role="dialog"]');
  
  // Gunakan dialog terakhir (biasanya modal paling atas/terbaru)
  // Jika tidak ada dialog, fallback ke seluruh document
  const searchRoot = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
  
  console.log("findInstagramButton: Mencari", textOptions, "dalam", dialogs.length, "dialog(s)");
  
  // 1. Cari di <button> elements dalam dialog
  const buttons = searchRoot.querySelectorAll('button');
  for (const btn of buttons) {
    const btnText = btn.textContent.trim().toLowerCase();
    if (textOptions.some(opt => btnText === opt)) {
      console.log("findInstagramButton: Ditemukan <button>:", btn.textContent.trim());
      return btn;
    }
  }
  
  // 2. Cari di div[role="button"] dalam dialog
  const divButtons = searchRoot.querySelectorAll('div[role="button"]');
  for (const btn of divButtons) {
    // Pastikan hanya memilih elemen yang teksnya persis cocok (bukan child yg panjang)
    const directText = getDirectText(btn).trim().toLowerCase();
    const fullText = btn.textContent.trim().toLowerCase();
    
    if (textOptions.some(opt => directText === opt || fullText === opt)) {
      console.log("findInstagramButton: Ditemukan div[role=button]:", btn.textContent.trim());
      return btn;
    }
  }
  
  // 3. Cari <a> dan semua [role="button"] dalam dialog
  const allClickables = searchRoot.querySelectorAll('[role="button"], a');
  for (const el of allClickables) {
    const elText = el.textContent.trim().toLowerCase();
    if (textOptions.some(opt => elText === opt)) {
      console.log("findInstagramButton: Ditemukan clickable:", el.tagName, el.textContent.trim());
      return el;
    }
  }
  
  console.warn("findInstagramButton: Tidak ditemukan untuk", textOptions);
  return null;
}

// Helper: Mengambil teks langsung dari sebuah elemen (tanpa teks dari child elements)
function getDirectText(element) {
  let text = '';
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent;
    }
  }
  return text;
}

// ====================== TIKTOK ======================
async function automateTikTok(text, file) {
  console.log("=== TikTok Automation ===");
  
  if (file) {
    // TikTok hanya mendukung video. Jika file adalah gambar, lewati.
    if (file.type && file.type.startsWith('image/')) {
      console.warn("TikTok: File berupa gambar ("+file.type+"). TikTok hanya mendukung video. Dilewati.");
      return;
    }
    
    const fileInputs = document.querySelectorAll('input[type="file"]');
    console.log("TikTok: Menemukan", fileInputs.length, "file input(s)");
    
    if (fileInputs.length > 0) {
      injectFileToInput(fileInputs[0], file);
      await sleep(5000); // Tunggu video mulai diproses
    }
  }

  // Caption akan diisi nanti tepat sebelum tombol Post ditekan
  // untuk mencegah TikTok me-reset caption dengan nama file video

  // ======= Disable "Content check lite" =======
  await sleep(2000);
  try {
    console.log("TikTok: Mencari toggle Content check lite...");
    let toggleDisabled = false;

    // Scroll ke bawah agar elemen terlihat
    window.scrollTo(0, document.body.scrollHeight);
    await sleep(1500);
    
    // PENDEKATAN VISUAL: Cari teks "Content check lite", dapatkan posisinya,
    // lalu klik elemen yang ada di sebelah kanan teks tersebut (toggle)
    
    // Step 1: Temukan elemen yang mengandung teks "Content check lite"
    let textElement = null;
    const allEls = document.querySelectorAll('*');
    
    for (const el of allEls) {
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const txt = child.textContent.trim().toLowerCase();
          if (txt === 'content check lite' || txt.startsWith('content check lite')) {
            textElement = el;
            break;
          }
        }
      }
      if (textElement) break;
    }
    
    if (!textElement) {
      // Fallback: cari dengan textContent includes
      for (const el of allEls) {
        if (el.children.length < 3 && el.textContent.trim().toLowerCase().startsWith('content check lite')) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0 && rect.height < 50) {
            textElement = el;
            break;
          }
        }
      }
    }
    
    if (textElement) {
      console.log("TikTok: Teks 'Content check lite' ditemukan:", textElement.tagName, textElement.className);
      const textRect = textElement.getBoundingClientRect();
      console.log("TikTok: Posisi teks - x:", textRect.x, "y:", textRect.y, "w:", textRect.width, "h:", textRect.height);
      
      // Step 2: Gunakan document.elementFromPoint untuk menemukan toggle
      // Toggle biasanya 20-80px ke kanan dari akhir teks
      const clickY = textRect.top + textRect.height / 2;
      let toggleElement = null;
      
      // Scan dari kanan teks sampai 150px ke kanan untuk menemukan toggle
      for (let offsetX = 20; offsetX <= 150; offsetX += 10) {
        const clickX = textRect.right + offsetX;
        const el = document.elementFromPoint(clickX, clickY);
        
        if (el && el !== textElement && !textElement.contains(el)) {
          // Pastikan ini bukan elemen teks biasa
          const tag = el.tagName.toLowerCase();
          if (tag !== 'p' && tag !== 'span' && tag !== 'h1' && tag !== 'h2' && tag !== 'h3') {
            toggleElement = el;
            console.log("TikTok: Element di posisi +" + offsetX + "px:", el.tagName, (el.className || '').toString().substring(0, 60));
            break;
          }
        }
      }
      
      if (toggleElement) {
        console.log("TikTok: Mengklik toggle element:", toggleElement.tagName);
        
        // Simulasi klik seperti user asli menggunakan PointerEvent
        const rect = toggleElement.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        
        const eventOptions = {
          bubbles: true,
          cancelable: true,
          clientX: cx,
          clientY: cy,
          pointerId: 1,
          pointerType: 'mouse',
          view: window
        };
        
        // PointerEvent sequence (seperti klik user asli)
        toggleElement.dispatchEvent(new PointerEvent('pointerdown', eventOptions));
        toggleElement.dispatchEvent(new MouseEvent('mousedown', eventOptions));
        await sleep(100);
        toggleElement.dispatchEvent(new PointerEvent('pointerup', eventOptions));
        toggleElement.dispatchEvent(new MouseEvent('mouseup', eventOptions));
        toggleElement.dispatchEvent(new PointerEvent('click', eventOptions));
        toggleElement.dispatchEvent(new MouseEvent('click', eventOptions));
        
        toggleDisabled = true;
        console.log("TikTok: Toggle diklik via PointerEvent!");
        await sleep(1500);
        
        // Coba juga klik parent 1 dan 2 level
        if (toggleElement.parentElement) {
          toggleElement.parentElement.click();
          await sleep(300);
          if (toggleElement.parentElement.parentElement) {
            toggleElement.parentElement.parentElement.click();
          }
        }
      } else {
        console.warn("TikTok: Tidak menemukan toggle element di sebelah kanan teks.");
      }
    } else {
      console.warn("TikTok: Teks 'Content check lite' tidak ditemukan.");
    }
    
    if (!toggleDisabled) {
      console.log("TikTok: Akan mengandalkan handler popup konfirmasi...");
    }
  } catch (e) {
    console.warn("TikTok: Error saat disable Content check lite:", e);
  }

  // ======= Klik tombol "Post" dengan polling =======
  console.log("TikTok: Mencari tombol Post...");
  const maxRetries = 40;
  const retryInterval = 3000;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const allButtons = document.querySelectorAll('button');
    let postBtn = null;
    
    for (const btn of allButtons) {
      const btnText = btn.textContent.trim().toLowerCase();
      if (btnText === 'post' || btnText === 'posting' || btnText === 'publish') {
        postBtn = btn;
        break;
      }
    }
    
    if (!postBtn) {
      postBtn = document.querySelector('button[data-e2e="post-button"]');
    }
    
    if (postBtn && !postBtn.disabled) {
      // ==== ISI CAPTION TEPAT SEBELUM POST ====
      // TikTok sering menimpa caption dengan nama file video saat upload selesai.
      // Jadi kita isi ulang teks tepat sebelum klik Post.
      const editableAreas = document.querySelectorAll('div[contenteditable="true"], .public-DraftEditor-content, div[data-contents="true"]');
      if (editableAreas.length > 0) {
        const target = editableAreas[0];
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await sleep(500);
        target.click();
        target.focus();
        await sleep(500);
        
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, text);
        
        // Fallback paste untuk DraftJS (sering digunakan TikTok)
        if (target.textContent.trim() !== text.trim()) {
          const dt = new DataTransfer();
          dt.setData('text/plain', text);
          target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        }
        
        // Trigger React/DraftJS events
        target.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true }));
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        console.log("TikTok: Teks diisi (Final check sebelum post).");
        await sleep(1000);
      }
      
      console.log("TikTok: Tombol Post diklik! (percobaan ke-" + attempt + ")");
      postBtn.click();
      
      // ======= Handle popup konfirmasi dengan retry =======
      await handleTikTokConfirmationPopup();
      return true;
    }
    
    if (attempt < maxRetries) {
      console.log("TikTok: Menunggu video siap... (" + attempt + "/" + maxRetries + ")");
      await sleep(retryInterval);
    }
  }
  
  console.warn("TikTok: Timeout - video tidak siap dalam 2 menit.");
  return false;
}

// Handle popup "Continue to post?" / "Post now" — dengan retry
async function handleTikTokConfirmationPopup() {
  // Tunggu dan retry beberapa kali karena popup mungkin muncul lambat
  for (let i = 0; i < 5; i++) {
    await sleep(2000);
    
    const allButtons = document.querySelectorAll('button');
    for (const btn of allButtons) {
      const btnText = btn.textContent.trim().toLowerCase();
      if (btnText === 'post now' || btnText === 'posting sekarang' || 
          btnText === 'continue' || btnText === 'continue to post' ||
          btnText === 'post anyway') {
        btn.click();
        console.log("TikTok: Popup konfirmasi diklik: '" + btn.textContent.trim() + "'");
        return;
      }
    }
    
    // Juga cek di dalam dialog/modal
    const dialogs = document.querySelectorAll('div[role="dialog"], div[class*="modal"], div[class*="Modal"], div[class*="dialog"], div[class*="Dialog"]');
    for (const dialog of dialogs) {
      const dialogButtons = dialog.querySelectorAll('button');
      for (const btn of dialogButtons) {
        const btnText = btn.textContent.trim().toLowerCase();
        if (btnText.includes('post') || btnText.includes('continue')) {
          // Jangan klik tombol "Cancel" atau "Discard"
          if (!btnText.includes('cancel') && !btnText.includes('discard') && !btnText.includes('batal')) {
            btn.click();
            console.log("TikTok: Dialog button diklik: '" + btn.textContent.trim() + "'");
            return;
          }
        }
      }
    }
    
    console.log("TikTok: Menunggu popup konfirmasi... (retry " + (i+1) + "/5)");
  }
  
  console.log("TikTok: Tidak ada popup konfirmasi setelah 10 detik. Proses mungkin sudah berhasil.");
}

// ====================== FACEBOOK ======================
async function automateFacebook(text, file) {
  console.log("=== Facebook Automation ===");
  
  if (file) {
    const fileInputs = document.querySelectorAll('input[type="file"]');
    console.log("Facebook: Menemukan", fileInputs.length, "file input(s)");
    
    if (fileInputs.length > 0) {
      // Facebook seringkali menyembunyikan banyak file input. Coba yang pertama.
      injectFileToInput(fileInputs[0], file);
      await sleep(3000);
    }
  }
  
  // Cari textbox (post/komentar)
  await sleep(1000);
  const textBoxes = document.querySelectorAll('div[role="textbox"][contenteditable="true"]');
  console.log("Facebook: Menemukan", textBoxes.length, "textbox(es)");
  
  if (textBoxes.length > 0) {
    const target = textBoxes[0];
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await sleep(500);
    target.click();
    target.focus();
    await sleep(500);
    
    document.execCommand('selectAll', false, null);
    document.execCommand('insertText', false, text);
    
    // Fallback paste untuk DraftJS / Lexical
    if (target.textContent.trim() !== text.trim()) {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('text/plain', text);
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dataTransfer, bubbles: true, cancelable: true }));
    }
    
    target.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true }));
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    console.log("Facebook: Teks diisi.");
    // Belum ada logika klik tombol Post untuk Facebook di kode sebelumnya, kembalikan true untuk teks terisi
    return true; 
  }
  return false;
}

// ====================== TWITTER / X ======================
// Parameter files: array of File objects (multi-image support, max 4 di Twitter)
async function automateTwitter(text, files) {
  console.log("=== Twitter/X Automation ===");
  
  // Normalize: pastikan files adalah array
  const mediaFiles = Array.isArray(files) ? files : (files ? [files] : []);
  
  // Twitter compose bisa dalam dialog/modal (x.com/compose/post)
  // atau inline di halaman. Prioritaskan dialog.
  const dialog = document.querySelector('div[role="dialog"]');
  const searchRoot = dialog || document;
  console.log("Twitter/X: Compose dalam", dialog ? "DIALOG/MODAL" : "halaman biasa");
  
  if (mediaFiles.length > 0) {
    console.log("Twitter/X: Upload", mediaFiles.length, "file(s):", mediaFiles.map(f => f.name).join(', '));
    
    // Cari file input — prioritas di dalam dialog, fallback seluruh halaman
    let fileInputs = searchRoot.querySelectorAll('input[type="file"]');
    if (fileInputs.length === 0) {
      fileInputs = document.querySelectorAll('input[type="file"]');
    }
    console.log("Twitter/X: Menemukan", fileInputs.length, "file input(s)");
    
    if (fileInputs.length > 0) {
      // Inject semua file sekaligus (Twitter multi-image)
      injectFileToInput(fileInputs[0], mediaFiles);
      // Tunggu lebih lama jika banyak file
      await sleep(3000 + (mediaFiles.length * 1000));
    }
  }

  // Cari textbox — prioritas di dalam dialog
  let textBox = searchRoot.querySelector('div[data-testid="tweetTextarea_0"]')
    || searchRoot.querySelector('div[contenteditable="true"][role="textbox"]');
  
  // Fallback: cari di seluruh halaman
  if (!textBox) {
    textBox = document.querySelector('div[data-testid="tweetTextarea_0"]')
      || document.querySelector('div[contenteditable="true"][role="textbox"]');
  }
  
  if (!textBox) {
    console.warn("Twitter/X: Textbox tidak ditemukan.");
    return false;
  }
  
  console.log("Twitter/X: Textbox ditemukan:", textBox.getAttribute('data-testid') || textBox.getAttribute('role'));
  textBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  await sleep(500);

  // ============================================================
  // METODE UTAMA: CDP (Chrome DevTools Protocol)
  // Native keyboard input — identik dengan user mengetik
  // ============================================================
  let textFilled = false;
  
  console.log("Twitter/X: [CDP] Mencoba typing via CDP...");
  try {
    const rect = textBox.getBoundingClientRect();
    const centerX = Math.round(rect.x + rect.width / 2);
    const centerY = Math.round(rect.y + rect.height / 2);
    console.log("Twitter/X: [CDP] Koordinat textbox:", centerX, centerY);
    
    const cdpResponse = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { action: 'cdpTypeText', text: text, x: centerX, y: centerY, skipClear: true },
        (resp) => {
          if (chrome.runtime.lastError) {
            console.warn("Twitter/X: [CDP] error:", chrome.runtime.lastError.message);
            resolve({ success: false });
          } else {
            resolve(resp || { success: false });
          }
        }
      );
    });
    
    console.log("Twitter/X: [CDP] Response:", JSON.stringify(cdpResponse));
    
    if (cdpResponse && cdpResponse.success) {
      textFilled = true;
      console.log("Twitter/X: ✅ CDP berhasil mengetik teks!");
      await sleep(1000);
    }
  } catch (e) {
    console.warn("Twitter/X: [CDP] Error:", e);
  }

  // ============================================================
  // FALLBACK: execCommand + paste (jika CDP gagal)
  // ============================================================
  if (!textFilled) {
    console.log("Twitter/X: [Fallback] Mencoba execCommand...");
    textBox.click();
    textBox.focus();
    await sleep(500);
    
    document.execCommand('selectAll', false, null);
    document.execCommand('insertText', false, text);
    
    if (textBox.textContent.trim().length === 0) {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('text/plain', text);
      textBox.dispatchEvent(new ClipboardEvent('paste', { 
        clipboardData: dataTransfer, bubbles: true, cancelable: true 
      }));
    }
    
    textBox.dispatchEvent(new Event('input', { bubbles: true }));
    
    if (textBox.textContent.trim().length > 0) {
      textFilled = true;
      console.log("Twitter/X: Teks diisi via fallback.");
    } else {
      // Jika DOM masih kosong tapi execCommand berhasil, tetap anggap berhasil
      textFilled = true;
      console.log("Twitter/X: execCommand dijalankan, lanjut ke Post.");
    }
  }

  // ============================================================
  // Klik tombol Post — cari di dalam dialog dulu
  // ============================================================
  if (textFilled) {
    await sleep(1000);
    
    const maxRetries = 40;
    const retryInterval = 3000;
    
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      // Cari tombol Post di dalam dialog dulu, lalu fallback ke halaman
      const btnSearchRoot = document.querySelector('div[role="dialog"]') || document;
      
      let postBtn = btnSearchRoot.querySelector('button[data-testid="tweetButton"]')
        || btnSearchRoot.querySelector('button[data-testid="tweetButtonInline"]');
      
      // Fallback: cari di seluruh halaman
      if (!postBtn) {
        postBtn = document.querySelector('button[data-testid="tweetButton"]')
          || document.querySelector('button[data-testid="tweetButtonInline"]');
      }
      
      // Fallback: cari button bertuliskan "Post"
      if (!postBtn) {
        const allButtons = btnSearchRoot.querySelectorAll('button');
        for (const btn of allButtons) {
          const btnText = btn.textContent.trim().toLowerCase();
          if (btnText === 'post' || btnText === 'reply' || btnText === 'tweet') {
            postBtn = btn;
            break;
          }
        }
      }
      
      if (postBtn && !postBtn.disabled) {
        postBtn.click();
        console.log("Twitter/X: Tombol Post diklik! (percobaan ke-" + attempt + ")");
        return true;
      }
      
      if (attempt < maxRetries) {
        console.log("Twitter/X: Menunggu media selesai upload... (" + attempt + "/" + maxRetries + ")");
        await sleep(retryInterval);
      }
    }
    
    console.warn("Twitter/X: Timeout - media tidak selesai upload dalam 2 menit.");
    return false;
  }
  return false;
}

// ====================== YOUTUBE ======================
async function automateYouTube(text, file) {
  console.log("=== YouTube Automation ===");
  
  if (file) {
    // YouTube Studio upload
    const fileInputs = document.querySelectorAll('input[type="file"]');
    console.log("YouTube: Menemukan", fileInputs.length, "file input(s)");
    
    if (fileInputs.length > 0) {
      injectFileToInput(fileInputs[0], file);
      await sleep(4000);
    }
    
    // Cari area description di YouTube Studio
    const descAreas = document.querySelectorAll('div[contenteditable="true"]');
    if (descAreas.length > 0) {
      // Biasanya textarea kedua adalah description
      const target = descAreas.length > 1 ? descAreas[1] : descAreas[0];
      target.focus();
      await sleep(500);
      document.execCommand('insertText', false, text);
      console.log("YouTube: Description diisi.");
      return true;
    }
    return false;
  }
  
  // Skenario komentar YouTube biasa
  window.scrollBy(0, 500);
  await sleep(2000);
  
  const commentPlaceholder = document.getElementById('simplebox-placeholder');
  if (commentPlaceholder) {
    commentPlaceholder.click();
    await sleep(1500);
  }
  
  const realInput = document.getElementById('contenteditable-root');
  if (realInput) {
    realInput.focus();
    await sleep(300);
    document.execCommand('insertText', false, text);
    await sleep(500);
    
    const submitBtn = document.querySelector('#submit-button');
    if (submitBtn) {
      submitBtn.click();
      console.log("YouTube: Komentar terkirim!");
      return true;
    }
  }
  return false;
}

// ====================== HELPER ======================
function setNativeValue(element, value) {
  try {
    const valueSetter = Object.getOwnPropertyDescriptor(element, 'value')?.set;
    const prototype = Object.getPrototypeOf(element);
    const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    
    if (valueSetter && valueSetter !== prototypeValueSetter) {
      prototypeValueSetter.call(element, value);
    } else if (valueSetter) {
      valueSetter.call(element, value);
    } else {
      element.value = value;
    }
  } catch (e) {
    element.value = value;
  }
}
