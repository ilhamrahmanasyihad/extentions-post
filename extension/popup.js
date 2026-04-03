// ==================== TAB NAVIGATION ====================
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    // Deactivate all tabs
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    
    // Activate selected tab
    btn.classList.add('active');
    const tabId = btn.dataset.tab;
    document.getElementById('tab-' + tabId).classList.add('active');
    
    if (tabId === 'results') {
      loadResults();
    }
  });
});

// ==================== SUPPORTED DOMAINS ====================
const SUPPORTED_DOMAINS = [
  'instagram.com',
  'tiktok.com',
  'facebook.com',
  'twitter.com',
  'x.com',
  'youtube.com'
];

// ==================== TAB 1: BUKA TAB ====================
const PLATFORM_CONFIG = {
  instagram: {
    url: 'https://www.instagram.com/',
    needsClickCreate: true
  },
  twitter: {
    url: 'https://x.com/compose/post',
    needsClickCreate: false
  },
  tiktok: {
    url: 'https://www.tiktok.com/tiktokstudio/upload?from=webapp',
    needsClickCreate: false
  }
};

document.getElementById('openTabsBtn').addEventListener('click', async () => {
  const statusEl = document.getElementById('openTabsStatus');
  const openBtn = document.getElementById('openTabsBtn');
  
  openBtn.disabled = true;
  statusEl.textContent = 'Membuka tab...';
  statusEl.className = 'status';

  const platforms = ['instagram', 'twitter', 'tiktok'];
  let totalOpened = 0;

  for (const platform of platforms) {
    const checkbox = document.getElementById('chk-' + platform);
    const countInput = document.getElementById('count-' + platform);
    
    if (!checkbox.checked) continue;
    
    const count = parseInt(countInput.value) || 1;
    const config = PLATFORM_CONFIG[platform];
    
    for (let i = 0; i < count; i++) {
      try {
        const tab = await chrome.tabs.create({ url: config.url, active: false });
        totalOpened++;
        
        // Untuk Instagram: tunggu halaman dimuat lalu klik tombol Create
        if (config.needsClickCreate) {
          // Tunggu halaman instagram dimuat
          await waitForTabLoaded(tab.id);
          await sleep(3000); // Tunggu lebih lama agar React selesai render
          
          try {
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              func: clickInstagramCreate
            });
            console.log('Instagram: Script Create diklik di tab', tab.id);
          } catch (err) {
            console.error('Instagram: Gagal inject script:', err);
          }
        }
        
        statusEl.textContent = `Membuka tab... (${totalOpened} dibuka)`;
      } catch (err) {
        console.error(`Gagal membuka tab ${platform}:`, err);
      }
    }
  }

  openBtn.disabled = false;
  
  if (totalOpened > 0) {
    statusEl.textContent = `✅ ${totalOpened} tab berhasil dibuka!`;
    statusEl.className = 'status success';
  } else {
    statusEl.textContent = 'Tidak ada platform yang dipilih.';
    statusEl.className = 'status warning';
  }
});

// Fungsi yang diinjeksi ke halaman Instagram untuk klik tombol Create
function clickInstagramCreate() {
  // Tunggu dan retry klik tombol Create
  let attempt = 0;
  const maxAttempts = 10;
  
  const tryClick = () => {
    attempt++;
    console.log('Instagram: Mencari tombol Create... (percobaan ' + attempt + ')');
    
    // Cari berdasarkan aria-label
    let createBtn = document.querySelector('a[aria-label="New post"], a[aria-label="Postingan baru"]');
    
    // Cari SVG icon Create (ikon + dalam lingkaran)
    if (!createBtn) {
      const links = document.querySelectorAll('a[href]');
      for (const link of links) {
        // Instagram Create button biasanya ada di sidebar
        if (link.href && link.href.includes('/create')) {
          createBtn = link;
          break;
        }
      }
    }
    
    // Cari berdasarkan teks "Create" atau "Buat"
    if (!createBtn) {
      const allLinks = document.querySelectorAll('a, div[role="button"], span');
      for (const el of allLinks) {
        const text = el.textContent.trim().toLowerCase();
        if (text === 'create' || text === 'buat') {
          createBtn = el;
          break;
        }
      }
    }
    
    // Fallback: Cari SVG dalam nav/sidebar yang berisi ikon Create (plus sign)
    if (!createBtn) {
      const sidebarItems = document.querySelectorAll('nav a, nav div[role="button"]');
      for (const item of sidebarItems) {
        const svg = item.querySelector('svg');
        if (svg) {
          const text = item.textContent.trim().toLowerCase();
          if (text.includes('create') || text.includes('buat') || text === '') {
            // Bisa jadi ikon Create tanpa teks
            const rect = item.getBoundingClientRect();
            // Pastikan elemen visible
            if (rect.width > 0 && rect.height > 0) {
              createBtn = item;
              // Jangan break, lanjut cari yang lebih cocok
            }
          }
        }
      }
    }
    
    if (createBtn) {
      createBtn.click();
      console.log('Instagram: Tombol Create diklik!');
      return;
    }
    
    // Retry
    if (attempt < maxAttempts) {
      setTimeout(tryClick, 2000);
    } else {
      console.warn('Instagram: Tombol Create tidak ditemukan setelah ' + maxAttempts + ' percobaan.');
    }
  };
  
  // Mulai mencoba setelah delay
  setTimeout(tryClick, 2000);
}

// Helper: tunggu tab selesai loading
function waitForTabLoaded(tabId) {
  return new Promise((resolve) => {
    const check = () => {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError) {
          resolve();
          return;
        }
        if (tab.status === 'complete') {
          resolve();
        } else {
          setTimeout(check, 500);
        }
      });
    };
    check();
  });
}

// ==================== MULTI-FILE MANAGEMENT ====================
let selectedFiles = []; // Array of File objects

document.getElementById('mediaInput').addEventListener('change', (e) => {
  const newFiles = Array.from(e.target.files);
  
  // Tambahkan file baru ke daftar (hindari duplikat berdasarkan nama+size)
  for (const file of newFiles) {
    const exists = selectedFiles.some(f => f.name === file.name && f.size === file.size);
    if (!exists) {
      selectedFiles.push(file);
    }
  }
  
  renderFilePreview();
});

function renderFilePreview() {
  const container = document.getElementById('filePreview');
  container.innerHTML = '';
  
  if (selectedFiles.length === 0) return;
  
  selectedFiles.forEach((file, index) => {
    const isImage = file.type.startsWith('image/');
    const icon = isImage ? '🖼️' : '🎬';
    const sizeMB = (file.size / 1024 / 1024).toFixed(1);
    
    const item = document.createElement('div');
    item.className = 'file-preview-item';
    item.innerHTML = `
      <span class="file-icon">${icon}</span>
      <div class="file-info">
        <div class="file-name">${file.name}</div>
        <div class="file-size">${sizeMB} MB</div>
      </div>
      <button class="file-remove" data-index="${index}" title="Hapus">✕</button>
    `;
    container.appendChild(item);
  });
  
  // Event listener untuk tombol hapus
  container.querySelectorAll('.file-remove').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.target.dataset.index);
      selectedFiles.splice(idx, 1);
      renderFilePreview();
    });
  });
}

// ==================== TAB 2: POSTING KONTEN ====================
document.getElementById('postBtn').addEventListener('click', async () => {
  const text = document.getElementById('textInput').value.trim();
  const statusEl = document.getElementById('statusMessage');
  const postBtn = document.getElementById('postBtn');

  if (!text) {
    statusEl.textContent = 'Harap isi teks caption!';
    statusEl.className = 'status error';
    return;
  }

  postBtn.disabled = true;
  statusEl.textContent = 'Memproses data...';
  statusEl.className = 'status';

  chrome.storage.local.set({ lastText: text });

  const taskData = {
    text: text,
    // Multi-file: array of {dataURL, name, mime}
    files: [],
    // Backward compat: single file fields (file pertama)
    fileDataURL: null,
    fileName: null,
    fileMime: null,
    timestamp: Date.now()
  };
  
  if (selectedFiles.length > 0) {
    // Validasi ukuran per file
    for (const file of selectedFiles) {
      if (file.size > 50 * 1024 * 1024) {
        statusEl.textContent = `File "${file.name}" terlalu besar! Maksimal 50MB per file.`;
        statusEl.className = 'status error';
        postBtn.disabled = false;
        return;
      }
    }
    
    const totalSize = selectedFiles.reduce((sum, f) => sum + f.size, 0);
    statusEl.textContent = `Membaca ${selectedFiles.length} file (${(totalSize / 1024 / 1024).toFixed(1)}MB)...`;
    
    try {
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        statusEl.textContent = `Membaca file ${i + 1}/${selectedFiles.length}: ${file.name}...`;
        const dataUrl = await readFileAsDataURL(file);
        taskData.files.push({
          dataURL: dataUrl,
          name: file.name,
          mime: file.type
        });
      }
      
      // Backward compat: set field single file (file pertama)
      if (taskData.files.length > 0) {
        taskData.fileDataURL = taskData.files[0].dataURL;
        taskData.fileName = taskData.files[0].name;
        taskData.fileMime = taskData.files[0].mime;
      }
    } catch (e) {
      statusEl.textContent = 'Gagal membaca file: ' + e.message;
      statusEl.className = 'status error';
      postBtn.disabled = false;
      return;
    }
  }

  statusEl.textContent = 'Mencari tab sosmed...';
  
  try {
    const tabs = await chrome.tabs.query({});
    const matchedTabs = tabs.filter(tab => {
      if (!tab.url) return false;
      return SUPPORTED_DOMAINS.some(domain => tab.url.includes(domain));
    });

    if (matchedTabs.length === 0) {
      statusEl.textContent = 'Tidak ada tab sosial media yang terbuka.';
      statusEl.className = 'status error';
      postBtn.disabled = false;
      return;
    }

    statusEl.textContent = `Menyuntikkan ke ${matchedTabs.length} tab (${selectedFiles.length} file)...`;
    let successCount = 0;

    for (const tab of matchedTabs) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js']
        });

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (data) => {
            if (typeof startAutomation === 'function') {
              startAutomation(data);
            } else {
              console.error("Auto Poster: startAutomation tidak tersedia.");
            }
          },
          args: [taskData]
        });

        successCount++;
      } catch (err) {
        console.error(`Gagal inject ke tab ${tab.id}:`, err);
      }
    }

    if (successCount > 0) {
      statusEl.textContent = `✅ Proses dipicu pada ${successCount} tab!`;
      statusEl.className = 'status success';
    } else {
      statusEl.textContent = 'Gagal menyuntikkan ke semua tab.';
      statusEl.className = 'status error';
    }
  } catch (err) {
    statusEl.textContent = 'Error: ' + err.message;
    statusEl.className = 'status error';
  }

  postBtn.disabled = false;
});

// ==================== TAB 3: HASIL POSTING ====================
function loadResults() {
  const container = document.getElementById('resultsContainer');
  container.innerHTML = '<div class="status text-muted">Memuat data...</div>';
  
  chrome.storage.local.get(['postResults'], (data) => {
    const results = data.postResults || [];
    
    if (results.length === 0) {
      container.innerHTML = '<div class="status text-muted">Belum ada hasil posting.</div>';
      return;
    }
    
    container.innerHTML = '';
    // Tampilkan yang paling baru di atas
    const sorted = [...results].reverse();
    
    sorted.forEach(item => {
      const isSuccess = item.success;
      const statusIcon = isSuccess ? '✅' : '❌';
      const statusClass = isSuccess ? 'success' : 'failed';
      
      const card = document.createElement('div');
      card.className = `result-card ${statusClass}`;
      
      let linkHtml = '';
      if (item.postUrl && isSuccess) {
        linkHtml = `<a href="${item.postUrl}" target="_blank" class="result-link">Cek Postingan ↗</a>`;
      }
      
      card.innerHTML = `
        <div class="result-header">
          <span class="result-platform">${statusIcon} ${item.platform}</span>
          <span class="result-date">${item.date}</span>
        </div>
        <div class="result-caption">"${item.caption}"</div>
        ${linkHtml}
      `;
      
      container.appendChild(card);
    });
  });
}

document.getElementById('refreshResultsBtn').addEventListener('click', loadResults);

document.getElementById('clearResultsBtn').addEventListener('click', () => {
  if (confirm('Yakin ingin menghapus semua data history?')) {
    chrome.storage.local.set({ postResults: [] }, () => {
      loadResults();
    });
  }
});

// ==================== HELPERS ====================
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error('Gagal membaca file'));
    reader.readAsDataURL(file);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['lastText'], (result) => {
    if (result.lastText) document.getElementById('textInput').value = result.lastText;
  });
  
  // Jika sedang aktif di tab results, load data
  const isResultsActive = document.querySelector('.tab-btn[data-tab="results"]').classList.contains('active');
  if (isResultsActive) {
    loadResults();
  }
});
