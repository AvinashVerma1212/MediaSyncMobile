const Capacitor = window.Capacitor;
const Contacts = Capacitor?.Plugins?.Contacts;
const Filesystem = Capacitor?.Plugins?.Filesystem;
const BarcodeScanner = Capacitor?.Plugins?.BarcodeScanner;
const AppPlugin = Capacitor?.Plugins?.App;
const BackgroundTask = Capacitor?.Plugins?.BackgroundTask;

let serverUrl = localStorage.getItem('ms_serverUrl') || '';
let deviceName = localStorage.getItem('ms_deviceName') || '';
let isSyncing = false;

const serverUrlInput = document.getElementById('serverUrlInput');
const deviceNameInput = document.getElementById('deviceNameInput');
const connectionBadge = document.getElementById('connectionBadge');
const connectMsg = document.getElementById('connectMsg');

// Sync Toggle Checkboxes
const chkAutoSync = document.getElementById('chkAutoSync');
const chkSyncContacts = document.getElementById('chkSyncContacts');
const chkSyncMedia = document.getElementById('chkSyncMedia');
const chkSyncDocs = document.getElementById('chkSyncDocs');

function bindToggle(el, storageKey, triggerOnEnable = false) {
    if (!el) return;
    el.checked = localStorage.getItem(storageKey) !== 'false';
    el.addEventListener('change', () => {
        localStorage.setItem(storageKey, el.checked);
        if (triggerOnEnable && el.checked) runFullAutoSync();
    });
}

bindToggle(chkAutoSync, 'ms_autoSync', true);
bindToggle(chkSyncContacts, 'ms_syncContacts', false);
bindToggle(chkSyncMedia, 'ms_syncMedia', false);
bindToggle(chkSyncDocs, 'ms_syncDocs', false);

serverUrlInput.value = serverUrl;
deviceNameInput.value = deviceName;

// Auto-connect and trigger sync when app opens
if (serverUrl && deviceName) {
    verifyConnection(true).then(connected => {
        if (connected && chkAutoSync?.checked) {
            runFullAutoSync();
        }
    });
}

// Auto-sync when app returns to foreground
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && chkAutoSync?.checked) {
        runFullAutoSync();
    }
});

// Request OS background execution window when minimized or locked
if (AppPlugin && BackgroundTask) {
    AppPlugin.addListener('appStateChange', async ({ isActive }) => {
        if (!isActive && chkAutoSync?.checked) {
            const taskId = await BackgroundTask.beforeExit(async () => {
                try {
                    await runFullAutoSync();
                } finally {
                    BackgroundTask.finish({ taskId });
                }
            });
        }
    });
}

// Periodic auto-sync every 5 minutes
setInterval(() => {
    if (chkAutoSync?.checked) runFullAutoSync();
}, 5 * 60 * 1000);

// Navigation Tab Switcher
document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-section').forEach(sec => sec.classList.remove('active'));
        document.getElementById(btn.dataset.target).classList.add('active');
        if (btn.dataset.target === 'tab-laptop') loadLaptopGallery();
    });
});
// 1. Scan QR Code
document.getElementById('btnScanQr').addEventListener('click', async () => {
    try {
        if (!BarcodeScanner) return alert('BarcodeScanner plugin not available.');
        const { camera } = await BarcodeScanner.requestPermissions();
        if (camera !== 'granted') return alert('Camera permission required.');
        const { barcodes } = await BarcodeScanner.scan();
        if (barcodes?.length > 0) {
            serverUrlInput.value = barcodes[0].rawValue.replace(/\/$/, '');
        }
    } catch (err) {
        alert('QR Scan error: ' + err.message);
    }
});

// 2. Connect & Register Device Folder
document.getElementById('btnConnect').addEventListener('click', async () => {
    const ok = await verifyConnection(false);
    if (ok && chkAutoSync?.checked) runFullAutoSync();
});

async function verifyConnection(silent = false) {
    const url = serverUrlInput.value.trim().replace(/\/$/, '');
    const dev = deviceNameInput.value.trim();

    if (!url || !dev) {
        if (!silent) connectMsg.innerHTML = '<span class="text-danger">Enter Server URL and Device Name.</span>';
        return false;
    }

    try {
        const res = await fetch(`${url}/api/sync/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceName: dev })
        });

        if (!res.ok) throw new Error('Server rejected registration.');
        const data = await res.json();

        serverUrl = url;
        deviceName = data.deviceName;
        localStorage.setItem('ms_serverUrl', serverUrl);
        localStorage.setItem('ms_deviceName', deviceName);

        connectionBadge.className = 'badge bg-success';
        connectionBadge.textContent = `Connected: ${deviceName}`;
        if (!silent) connectMsg.innerHTML = `<span class="text-success">✅ ${data.message}</span>`;
        return true;
    } catch (err) {
        connectionBadge.className = 'badge bg-danger';
        connectionBadge.textContent = 'Offline';
        if (!silent) connectMsg.innerHTML = `<span class="text-danger">❌ Connection failed: ${err.message}</span>`;
        return false;
    }
}
document.getElementById('btnStartSync').addEventListener('click', runFullAutoSync);

async function runFullAutoSync() {
    if (isSyncing || !serverUrl || !deviceName) return;

    const syncContactsOn = chkSyncContacts ? chkSyncContacts.checked : true;
    const syncMediaOn = chkSyncMedia ? chkSyncMedia.checked : true;
    const syncDocsOn = chkSyncDocs ? chkSyncDocs.checked : true;

    if (!syncContactsOn && !syncMediaOn && !syncDocsOn) {
        alert('Enable at least one item (Contacts, Photos/Videos, or Documents) to sync.');
        return;
    }

    isSyncing = true;

    const progressBox = document.getElementById('syncProgressBox');
    const progressBar = document.getElementById('syncProgressBar');
    const statusText = document.getElementById('syncStatusText');
    const logBox = document.getElementById('syncLog');

    progressBox.classList.remove('d-none');
    progressBar.style.width = '5%';
    progressBar.textContent = '5%';
    logBox.innerHTML = '';

    const log = (msg) => {
        console.log('[MediaSync]', msg);
        logBox.innerHTML += `<div>${msg}</div>`;
        logBox.scrollTop = logBox.scrollHeight;
    };

    try {
        // STEP 1: CONTACTS
        if (syncContactsOn) {
            if (!Contacts) {
                log('⚠️ Contacts plugin not available.');
            } else {
                statusText.textContent = 'Syncing contacts...';
                try {
                    const perm = await Contacts.requestPermissions();
                    if (perm.contacts === 'granted') {
                        const cRes = await Contacts.getContacts({
                            projection: { name: true, phones: true, emails: true, organization: true }
                        });
                        const list = cRes.contacts || [];
                        await fetch(`${serverUrl}/api/sync/data/${encodeURIComponent(deviceName)}/contacts`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ syncedAt: new Date().toISOString(), totalCount: list.length, contacts: list })
                        });
                        log(`📇 Synced ${list.length} contacts.`);
                    } else {
                        log('⚠️ Contacts permission not granted.');
                    }
                } catch (cErr) {
                    log(`⚠️ Contacts error: ${cErr.message}`);
                }
            }
        } else {
            log('⏭️ Contacts sync disabled.');
        }

        // STEP 2: PHOTOS & VIDEOS (Recursive Filesystem Scan of DCIM, Pictures, Movies)
        if (syncMediaOn) {
            if (!Filesystem) {
                log('⚠️ Filesystem plugin not available.');
            } else {
                try {
                    statusText.textContent = 'Checking laptop media list...';
                    const existingRes = await fetch(`${serverUrl}/api/sync/files/${encodeURIComponent(deviceName)}`);
                    const existingData = await existingRes.json();
                    const existingNames = new Set((existingData.files || []).map(f => f.fileName));

                    statusText.textContent = 'Scanning DCIM, Pictures & Movies...';
                    const allMediaFiles = await scanAllDeviceMedia();
                    const toUpload = allMediaFiles.filter(f => !existingNames.has(f.name));
                    log(`🖼️ Gallery: ${allMediaFiles.length} total, ${toUpload.length} new.`);

                    for (let i = 0; i < toUpload.length; i++) {
                        const fileItem = toUpload[i];
                        const pct = Math.round(((i + 1) / toUpload.length) * 100);
                        statusText.textContent = `Uploading Media (${i + 1}/${toUpload.length}): ${fileItem.name}`;

                        try {
                            const webPath = Capacitor.convertFileSrc(fileItem.uri);
                            const blob = await (await fetch(webPath)).blob();

                            const fd = new FormData();
                            fd.append('file', blob, fileItem.name);
                            if (fileItem.mtime) {
                                fd.append('lastModifiedUnixMs', fileItem.mtime.toString());
                            }

                            const upRes = await fetch(`${serverUrl}/api/sync/upload/${encodeURIComponent(deviceName)}`, {
                                method: 'POST',
                                body: fd
                            });

                            if (upRes.ok) log(`✅ Media: ${fileItem.name}`);
                        } catch (mErr) {
                            log(`❌ Media error (${fileItem.name}): ${mErr.message}`);
                        }

                        progressBar.style.width = `${pct}%`;
                        progressBar.textContent = `${pct}%`;
                    }
                } catch (mediaErr) {
                    log(`❌ Gallery scan error: ${mediaErr.message}`);
                }
            }
        } else {
            log('⏭️ Media sync disabled.');
        }

        // STEP 3: DOCUMENTS & DOWNLOADS
        if (syncDocsOn) {
            await syncDeviceDocuments(statusText, log);
        } else {
            log('⏭️ Documents sync disabled.');
        }

        statusText.textContent = `Sync finished (${new Date().toLocaleTimeString()})`;
        progressBar.style.width = '100%';
        progressBar.textContent = '100%';
    } finally {
        isSyncing = false;
    }
}

async function scanAllDeviceMedia() {
    const mediaExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.mp4', '.mov', '.mkv', '.avi', '.3gp'];
    const mediaRoots = ['DCIM', 'Pictures', 'Movies'];
    let allMediaFiles = [];

    for (const rootFolder of mediaRoots) {
        const found = await scanFolderRecursive(rootFolder, mediaExts);
        allMediaFiles = allMediaFiles.concat(found);
    }
    return allMediaFiles;
}

async function scanFolderRecursive(folderPath, allowedExts, depth = 0) {
    if (depth > 3) return [];
    let results = [];
    try {
        const dirRes = await Filesystem.readdir({
            path: folderPath,
            directory: 'EXTERNAL_STORAGE'
        });

        for (const entry of (dirRes.files || [])) {
            if (entry.name.startsWith('.')) continue;

            if (entry.type === 'directory') {
                const subFiles = await scanFolderRecursive(`${folderPath}/${entry.name}`, allowedExts, depth + 1);
                results = results.concat(subFiles);
            } else if (entry.type === 'file') {
                const lower = entry.name.toLowerCase();
                if (allowedExts.some(ext => lower.endsWith(ext))) {
                    results.push({
                        name: entry.name,
                        uri: entry.uri,
                        path: `${folderPath}/${entry.name}`,
                        mtime: entry.mtime
                    });
                }
            }
        }
    } catch {
        // Folder doesn't exist or isn't accessible
    }
    return results;
}
async function syncDeviceDocuments(statusText, log) {
    if (!Filesystem) return;
    const foldersToScan = ['Documents', 'Download'];
    let uploadedDocs = 0;

    for (const folder of foldersToScan) {
        try {
            statusText.textContent = `Scanning ${folder} folder...`;
            const dirResult = await Filesystem.readdir({
                path: folder,
                directory: 'EXTERNAL_STORAGE'
            });

            for (const entry of (dirResult.files || [])) {
                if (entry.type === 'file' && !entry.name.startsWith('.')) {
                    try {
                        const webPath = Capacitor.convertFileSrc(entry.uri);
                        const blob = await (await fetch(webPath)).blob();

                        const fd = new FormData();
                        fd.append('file', blob, entry.name);

                        const res = await fetch(`${serverUrl}/api/sync/documents/${encodeURIComponent(deviceName)}`, {
                            method: 'POST',
                            body: fd
                        });
                        if (res.ok) uploadedDocs++;
                    } catch { /* Skip locked system files */ }
                }
            }
        } catch {
            // Folder inaccessible or empty
        }
    }
    if (uploadedDocs > 0) log(`📄 Synced ${uploadedDocs} files from Documents/Downloads.`);
}

// Free Up Space: Delete phone media already verified on laptop
const btnFreeUpSpace = document.getElementById('btnFreeUpSpace');
if (btnFreeUpSpace) {
    btnFreeUpSpace.addEventListener('click', async () => {
        if (!serverUrl || !deviceName || !Filesystem) {
            alert('Connect to laptop first and ensure Filesystem plugin is synced.');
            return;
        }

        const logBox = document.getElementById('syncLog');
        const log = (msg) => {
            logBox.innerHTML += `<div>${msg}</div>`;
            logBox.scrollTop = logBox.scrollHeight;
        };

        try {
            const res = await fetch(`${serverUrl}/api/sync/files/${encodeURIComponent(deviceName)}`);
            if (!res.ok) throw new Error('Could not reach laptop to verify backups.');
            const data = await res.json();
            const laptopFiles = new Map((data.files || []).map(f => [f.fileName, f.sizeBytes]));

            const allLocal = await scanAllDeviceMedia();
            const safeToDelete = allLocal.filter(m => laptopFiles.has(m.name));

            if (safeToDelete.length === 0) {
                alert('No backed-up items found on your phone to clean up.');
                return;
            }

            if (!confirm(`Found ${safeToDelete.length} photos/videos safely backed up on your laptop. Delete them from your phone to free up space?`)) {
                return;
            }

            let deletedCount = 0;
            for (const fileItem of safeToDelete) {
                try {
                    await Filesystem.deleteFile({
                        path: fileItem.path,
                        directory: 'EXTERNAL_STORAGE'
                    });
                    deletedCount++;
                } catch { /* Skip protected/read-only media URIs */ }
            }

            log(`🧹 Freed up space: Removed ${deletedCount} verified items from phone.`);
            alert(`Cleanup complete! Removed ${deletedCount} backed-up items.`);
        } catch (err) {
            log(`❌ Cleanup error: ${err.message}`);
        }
    });
}

// Browse Allocated Laptop Directory
document.getElementById('btnRefreshLaptop').addEventListener('click', loadLaptopGallery);

async function loadLaptopGallery() {
    if (!serverUrl || !deviceName) return;
    document.getElementById('lblFolderName').textContent = deviceName;
    const grid = document.getElementById('laptopGalleryGrid');
    grid.innerHTML = '<div class="col-12 text-center text-muted py-4">Loading laptop files...</div>';

    try {
        const res = await fetch(`${serverUrl}/api/sync/files/${encodeURIComponent(deviceName)}`);
        const data = await res.json();

        if (!data.files || data.files.length === 0) {
            grid.innerHTML = '<div class="col-12 text-center text-muted py-4">Folder is empty.</div>';
            return;
        }

        grid.innerHTML = data.files.map(f => {
            const fullMediaUrl = `${serverUrl}${f.url}`;
            return `
                <div class="col-4">
                    <a href="${fullMediaUrl}" target="_blank" class="text-decoration-none">
                        ${f.isVideo
                            ? `<div class="bg-dark text-white d-flex align-items-center justify-content-center media-thumb">▶️ Video</div>`
                            : `<img src="${fullMediaUrl}" class="media-thumb" loading="lazy" />`
                        }
                        <small class="d-block text-truncate text-dark mt-1" style="font-size: 11px;">${f.fileName}</small>
                    </a>
                </div>
            `;
        }).join('');
    } catch (err) {
        grid.innerHTML = `<div class="col-12 text-danger">Failed to load files: ${err.message}</div>`;
    }
}
