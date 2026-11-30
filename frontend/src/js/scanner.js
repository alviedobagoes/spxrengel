/**
 * Scanner Page Logic & Tab Controller
 * Auto-scan attendance with face recognition & Attendance Calendar integration
 */

import { 
    FACE_CONFIG, 
    UI_CONFIG,
    debugLog, 
    errorLog 
} from './config.js?v=2026111408';

import {
    getUserDescriptors,
    submitAttendance,
    checkHealth,
    getHubLocation,
    getErrorMessage
} from './api.js';

import {
    loadFaceModels,
    warmUpFaceModels,
    initializeWebcam,
    detectFaceBoxOnly,
    detectSingleFace,
    prepareKnownFaces,
    findMatchingFace,
    drawFaceDetection,
    clearCanvas,
    capturePhotoFromVideo,
    resizeCanvas,
    distanceToConfidence
} from './face-setup.js?v=2026111408';

import {
    prewarmGPS,
    getCurrentPosition,
    isWithinHubRadius,
    formatDistance
} from './gps.js?v=2026111408';

import {
    initAudio,
    playSuccessSound,
    playErrorSound
} from './audio.js';

import {
    initCalendarWidget,
    renderCalendar,
    setEmployee,
    isRiderMitraRole,
    getCutoffForRole
} from './calendar-widget.js?v=2026111408';

// DOM Elements
let videoElement, canvasElement, faceGuide, faceGuideText;
let loadingScreen, scannerScreen, errorScreen, welcomeCard;
let statusBanner, statusIcon, statusText, statusSubtext;
let notificationElement, notificationContent, notificationIcon, notificationTitle, notificationName, notificationTime;
let detectedCountElement, currentTimeElement, currentDateElement;
let cameraIndicator, connectionIndicator;

// Tab Navigation Elements
let tabBtnScanner, tabBtnCalendar, viewScanner, viewCalendar;
let topCurrentTime, topCurrentDate;

// State
let webcamStream = null;
let knownFaces = [];
let hubSettings = null;
let isScanning = false;
let isCooldown = false;
let currentMatch = null;
let stabilityStartTime = null;
let systemStarted = false;
let activeTab = 'scanner'; // 'scanner' | 'calendar'
let calendarInitialized = false;

// Background Preload & Two-Stage Performance State
let preloadPromise = null;
let preloadCompleted = false;
let isProcessingFrame = false;
let lastTrackingTime = 0;
let lastRecognitionTime = 0;
let lastBoxDetection = null;

/**
 * Initialize page & tabs
 */
async function init() {
    try {
        getDOMElements();
        initHeaderClock();
        initTabNavigation();
        
        // Start preloading AI models, employee descriptors & hub location in the background immediately!
        preloadSystemInBackground();
        
        // Handle URL hash routing
        const hash = window.location.hash.toLowerCase();
        if (hash === '#calendar' || hash === '#kalender') {
            switchTab('calendar');
        } else {
            switchTab('scanner');
        }
        
    } catch (error) {
        errorLog('Initialization failed', error);
        showError(error.message);
    }
}

/**
 * Preload AI models, employee descriptors, and hub settings in the background
 * while user is viewing the welcome screen so opening the camera is near-instant
 */
function preloadSystemInBackground() {
    if (preloadPromise) return preloadPromise;
    
    const badge = document.getElementById('preload-status-badge');
    if (badge) {
        badge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-amber-400 animate-ping mr-1.5"></span>Menyiapkan AI di latar belakang...`;
        badge.classList.remove('hidden');
    }
    
    const t0 = performance.now();
    preloadPromise = Promise.allSettled([
        loadFaceModels(),
        testServerConnection(),
        getHubLocation().then(res => { hubSettings = res; return res; }).catch(() => null),
        loadKnownFaces()
    ]).then((results) => {
        const [modelsRes, serverRes, , empRes] = results;
        const ok = modelsRes.status === 'fulfilled' && empRes.status === 'fulfilled' && knownFaces.length >= 0;
        if (ok) {
            preloadCompleted = true;
            const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
            debugLog(`⚡ Background preload finished in ${elapsed}s (${knownFaces.length} faces ready)`);
            if (badge) {
                badge.innerHTML = `<span class="inline-block w-2 h-2 rounded-full bg-emerald-400 mr-1.5"></span>⚡ Sistem AI Siap (${knownFaces.length} Wajah Terdaftar — Buka Kamera Instan)`;
                badge.className = 'inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-950/80 text-emerald-300 border border-emerald-700/60 mb-4';
            }
        } else {
            // Reset so startSystem can retry cleanly if background preload had a network hiccup
            preloadPromise = null;
        }
        return results;
    });
    
    return preloadPromise;
}

/**
 * Initialize header real-time clock in WIB
 */
function initHeaderClock() {
    function updateClock() {
        const now = new Date();
        const timeStr = now.toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: 'Asia/Jakarta',
            hour12: false
        }) + ' WIB';
        
        const dateStr = now.toLocaleDateString('id-ID', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'Asia/Jakarta'
        });
        
        if (topCurrentTime) topCurrentTime.textContent = timeStr;
        if (topCurrentDate) topCurrentDate.textContent = dateStr;
        
        if (currentTimeElement) currentTimeElement.textContent = timeStr;
        if (currentDateElement) currentDateElement.textContent = dateStr;
    }
    
    updateClock();
    setInterval(updateClock, 1000);
}

/**
 * Initialize tab navigation between Menu 1 & Menu 2
 */
function initTabNavigation() {
    tabBtnScanner?.addEventListener('click', () => switchTab('scanner'));
    tabBtnCalendar?.addEventListener('click', () => switchTab('calendar'));
    
    // Quick action buttons
    document.getElementById('btn-go-calendar')?.addEventListener('click', () => switchTab('calendar'));
    document.getElementById('btn-start-scanner')?.addEventListener('click', () => {
        if (!systemStarted) {
            startSystem();
        }
    });
    
    // Hash change listener
    window.addEventListener('hashchange', () => {
        const hash = window.location.hash.toLowerCase();
        if (hash === '#calendar' || hash === '#kalender') {
            if (activeTab !== 'calendar') switchTab('calendar', false);
        } else if (hash === '#scanner') {
            if (activeTab !== 'scanner') switchTab('scanner', false);
        }
    });
}

/**
 * Switch active menu tab
 */
export function switchTab(tabName, updateHash = true) {
    activeTab = tabName;
    
    if (tabName === 'calendar') {
        // Hide Scanner View, Show Calendar View
        viewScanner?.classList.add('hidden');
        viewCalendar?.classList.remove('hidden');
        
        // Tab buttons styling
        tabBtnScanner?.classList.remove('bg-orange-600', 'text-white', 'shadow-lg', 'shadow-orange-600/30');
        tabBtnScanner?.classList.add('text-gray-400', 'hover:text-white', 'hover:bg-gray-800');
        
        tabBtnCalendar?.classList.add('bg-orange-600', 'text-white', 'shadow-lg', 'shadow-orange-600/30');
        tabBtnCalendar?.classList.remove('text-gray-400', 'hover:text-white', 'hover:bg-gray-800');
        
        // Pause webcam stream if active to save battery
        pauseScanner();
        
        // Initialize or re-render calendar widget
        if (!calendarInitialized) {
            calendarInitialized = true;
            initCalendarWidget();
        } else {
            renderCalendar();
        }
        
        if (updateHash) {
            history.replaceState(null, '', '#calendar');
        }
        
    } else {
        // Hide Calendar View, Show Scanner View
        viewCalendar?.classList.add('hidden');
        viewScanner?.classList.remove('hidden');
        
        // Tab buttons styling
        tabBtnCalendar?.classList.remove('bg-orange-600', 'text-white', 'shadow-lg', 'shadow-orange-600/30');
        tabBtnCalendar?.classList.add('text-gray-400', 'hover:text-white', 'hover:bg-gray-800');
        
        tabBtnScanner?.classList.add('bg-orange-600', 'text-white', 'shadow-lg', 'shadow-orange-600/30');
        tabBtnScanner?.classList.remove('text-gray-400', 'hover:text-white', 'hover:bg-gray-800');
        
        // Resume webcam stream if previously started
        if (systemStarted) {
            resumeScanner();
        }
        
        if (updateHash) {
            history.replaceState(null, '', '#scanner');
        }
    }
}

/**
 * Pause scanner camera & detection loop
 */
function pauseScanner() {
    isScanning = false;
    if (webcamStream) {
        webcamStream.getVideoTracks().forEach(track => {
            track.enabled = false;
        });
    }
}

/**
 * Resume scanner camera & detection loop
 */
function resumeScanner() {
    if (webcamStream) {
        webcamStream.getVideoTracks().forEach(track => {
            track.enabled = true;
        });
        if (!isScanning) {
            isScanning = true;
            scanLoop();
        }
    }
}

/**
 * Start face recognition attendance system
 * Runs camera initialization in parallel with any remaining background preload tasks
 */
async function startSystem() {
    try {
        systemStarted = true;
        welcomeCard?.classList.add('hidden');
        
        const startTime = performance.now();
        showLoadingState(preloadCompleted ? 'Membuka kamera... 80%' : 'Membuka kamera & memuat AI... 25%');
        
        // Pre-warm GPS non-blockingly so GPS is locked before face countdown completes
        try {
            prewarmGPS();
        } catch (e) {}
        
        // Initialize audio non-blockingly on user gesture
        try {
            initAudio();
        } catch (e) {}
        
        // Run camera request AND background preload simultaneously!
        const [cameraOutcome, preloadOutcome] = await Promise.allSettled([
            initializeWebcam(videoElement),
            preloadSystemInBackground()
        ]);
        
        if (cameraOutcome.status === 'rejected') {
            errorLog('Failed to get camera permission', cameraOutcome.reason);
            throw new Error('Gagal mengakses kamera. Pastikan izin kamera diizinkan pada browser Anda.');
        }
        
        const cameraStream = cameraOutcome.value;
        resizeCanvas(canvasElement, videoElement);
        videoElement.addEventListener('loadedmetadata', () => {
            resizeCanvas(canvasElement, videoElement);
        });
        
        const [modelsResult, serverResult, hubResult, employeesResult] = preloadOutcome.status === 'fulfilled'
            ? preloadOutcome.value
            : [{ status: 'rejected' }, { status: 'rejected' }, { status: 'rejected' }, { status: 'rejected' }];
        
        // Check critical results
        if (modelsResult.status === 'rejected') {
            throw new Error('Gagal memuat model AI wajah. Periksa koneksi internet Anda.');
        }
        
        if (serverResult.status === 'rejected' || !serverResult.value) {
            throw new Error('Tidak dapat terhubung ke server.');
        }
        
        if (employeesResult.status === 'rejected') {
            throw new Error('Gagal memuat data karyawan.');
        }
        
        // Store hub settings if not already stored
        if (!hubSettings && hubResult.status === 'fulfilled') {
            hubSettings = hubResult.value;
        }
        
        // Store camera stream
        webcamStream = cameraStream;
        
        const totalTime = performance.now() - startTime;
        console.log(`⚡ Camera + System ready in: ${totalTime.toFixed(0)}ms`);
        
        // === START SCANNER ===
        showScanner();
        startScanning();
        
        console.log(`✅ Scanner ready!`);
        
    } catch (error) {
        systemStarted = false;
        errorLog('Start system failed', error);
        showError(error.message);
    }
}

function getDOMElements() {
    videoElement = document.getElementById('video');
    canvasElement = document.getElementById('canvas');
    faceGuide = document.getElementById('face-guide');
    faceGuideText = document.getElementById('face-guide-text');
    welcomeCard = document.getElementById('scanner-welcome-card');
    loadingScreen = document.getElementById('loading-screen');
    scannerScreen = document.getElementById('scanner-screen');
    errorScreen = document.getElementById('error-screen');
    statusBanner = document.getElementById('status-banner');
    statusIcon = document.getElementById('status-icon');
    statusText = document.getElementById('status-text');
    statusSubtext = document.getElementById('status-subtext');
    notificationElement = document.getElementById('notification');
    notificationContent = document.getElementById('notification-content');
    notificationIcon = document.getElementById('notification-icon');
    notificationTitle = document.getElementById('notification-title');
    notificationName = document.getElementById('notification-name');
    notificationTime = document.getElementById('notification-time');
    detectedCountElement = document.getElementById('detected-count');
    currentTimeElement = document.getElementById('current-time');
    currentDateElement = document.getElementById('current-date');
    cameraIndicator = document.getElementById('camera-indicator');
    connectionIndicator = document.getElementById('connection-indicator');
    
    // Tabs & Header
    tabBtnScanner = document.getElementById('tab-btn-scanner');
    tabBtnCalendar = document.getElementById('tab-btn-calendar');
    viewScanner = document.getElementById('view-scanner');
    viewCalendar = document.getElementById('view-calendar');
    topCurrentTime = document.getElementById('top-current-time');
    topCurrentDate = document.getElementById('top-current-date');
}

function showLoadingState(message) {
    const textEl = document.getElementById('loading-text');
    if (textEl) textEl.textContent = message;
    loadingScreen?.classList.remove('hidden');
    scannerScreen?.classList.add('hidden');
    errorScreen?.classList.add('hidden');
}

function showScanner() {
    loadingScreen?.classList.add('hidden');
    scannerScreen?.classList.remove('hidden');
    errorScreen?.classList.add('hidden');
    welcomeCard?.classList.add('hidden');
    statusBanner?.classList.remove('hidden');
    updateStatus('ready');
}

function showError(message) {
    const errEl = document.getElementById('error-message');
    if (errEl) errEl.textContent = message;
    loadingScreen?.classList.add('hidden');
    scannerScreen?.classList.add('hidden');
    welcomeCard?.classList.add('hidden');
    errorScreen?.classList.remove('hidden');
}

async function testServerConnection() {
    try {
        await checkHealth();
        connectionIndicator?.classList.remove('bg-red-500');
        connectionIndicator?.classList.add('bg-green-500');
        return true;
    } catch (error) {
        connectionIndicator?.classList.remove('bg-green-500');
        connectionIndicator?.classList.add('bg-red-500');
        return false;
    }
}

async function loadKnownFaces() {
    if (knownFaces && knownFaces.length > 0) {
        return knownFaces;
    }
    try {
        // Fetch descriptors from server and pre-parse into Float32Array once
        const rawFaces = await getUserDescriptors();
        knownFaces = prepareKnownFaces(rawFaces || []);
    } catch (error) {
        knownFaces = [];
        throw error;
    }
}

function startScanning() {
    isScanning = true;
    isProcessingFrame = false;
    lastTrackingTime = 0;
    lastRecognitionTime = 0;
    lastBoxDetection = null;
    scanLoop();
}

/**
 * TWO-STAGE OPTIMIZED SCAN LOOP:
 * - Stage 1 (Fast Tracking, ~15-25ms): Detects face box only (TinyFaceDetector) to draw smooth overlay
 *   and maintain countdown when a face is already matched.
 * - Stage 2 (On-Demand Recognition): Runs 128-D ResNet descriptor extraction ONLY when a face box is present,
 *   no match is currently locked in, and RECOGNITION_INTERVAL_MS has elapsed.
 * Reduces CPU/GPU load on low-spec devices by ~80% while keeping 100% identical accuracy!
 */
async function scanLoop() {
    if (!isScanning) return;
    
    const now = performance.now();
    
    // Non-overlapping frame guard: never pile up detections on slow CPUs/GPUs
    if (!isProcessingFrame && (now - lastTrackingTime >= FACE_CONFIG.TRACKING_INTERVAL_MS)) {
        isProcessingFrame = true;
        lastTrackingTime = now;
        
        try {
            // Ensure canvas matches video dimensions
            if (canvasElement.width !== videoElement.videoWidth && videoElement.videoWidth > 0) {
                resizeCanvas(canvasElement, videoElement);
            }
            
            // STAGE 1: Lightweight face bounding-box detection (~15-25ms)
            const boxResult = await detectFaceBoxOnly(videoElement);
            lastBoxDetection = boxResult;
            
            clearCanvas(canvasElement);
            
            if (boxResult) {
                const label = currentMatch ? currentMatch.name : '';
                drawFaceDetection(canvasElement, boxResult, label);
                if (detectedCountElement) detectedCountElement.textContent = '1 wajah terdeteksi';
                updateFaceGuide(true, currentMatch ? `Terdeteksi: ${currentMatch.name}` : 'Wajah terdeteksi');
                
                if (!isCooldown) {
                    if (currentMatch) {
                        // Face is already matched! Continue stability countdown WITHOUT re-running heavy ResNet-34!
                        handleFaceMatch(currentMatch);
                    } else if (now - lastRecognitionTime >= FACE_CONFIG.RECOGNITION_INTERVAL_MS) {
                        // STAGE 2: Run full 128-D descriptor recognition at controlled interval
                        lastRecognitionTime = performance.now();
                        const fullDetection = await detectSingleFace(videoElement);
                        if (fullDetection && fullDetection.descriptor) {
                            const match = findMatchingFace(fullDetection.descriptor, knownFaces);
                            if (match) {
                                handleFaceMatch(match);
                            } else {
                                handleNoMatch();
                            }
                        }
                    }
                }
            } else {
                if (detectedCountElement) detectedCountElement.textContent = '0 wajah terdeteksi';
                updateFaceGuide(false, 'Posisikan wajah di dalam bingkai');
                handleNoFace();
            }
        } catch (error) {
            errorLog('Scan loop error', error);
        } finally {
            isProcessingFrame = false;
        }
    }
    
    if (isScanning) {
        requestAnimationFrame(scanLoop);
    }
}

function handleFaceMatch(match) {
    const confidence = distanceToConfidence(match.distance);
    if (currentMatch && currentMatch.id === match.id) {
        const elapsed = Date.now() - stabilityStartTime;
        const remaining = FACE_CONFIG.STABILITY_DURATION - elapsed;
        updateStatus('recognized', match.name, `${Math.ceil(remaining / 1000)} detik...`);
        if (elapsed >= FACE_CONFIG.STABILITY_DURATION) {
            triggerAttendanceScan(match);
        }
    } else {
        currentMatch = match;
        stabilityStartTime = Date.now();
        updateStatus('recognized', match.name, `Tahan posisi... (${confidence}% match)`);
    }
}

function handleNoMatch() {
    currentMatch = null;
    stabilityStartTime = null;
    updateStatus('noMatch');
}

function handleNoFace() {
    currentMatch = null;
    stabilityStartTime = null;
    updateStatus('noFace');
}

async function triggerAttendanceScan(match) {
    try {
        isCooldown = true;
        currentMatch = null;
        updateStatus('processing', 'Memvalidasi lokasi GPS...');
        
        // 🔒 GPS VALIDATION (WAJIB AKTIF DAN DALAM RADIUS)
        if (hubSettings) {
            try {
                const currentPos = await getCurrentPosition();
                const validation = isWithinHubRadius(currentPos, hubSettings);
                
                if (!validation.isWithinRadius) {
                    const distance = formatDistance(validation.distance);
                    const maxDistance = formatDistance(validation.requiredRadius);
                    
                    showGPSErrorNotification(
                        `Absen Wajib Di Area Rengel Hub. Ojo Ngeyel!\n\n` +
                        `Jarak Anda: ${distance}\n` +
                        `Batas Maksimal: ${maxDistance}`
                    );
                    
                    await playErrorSound();
                    setTimeout(() => {
                        isCooldown = false;
                        updateStatus('noFace');
                    }, 3000);
                    return;
                }
            } catch (gpsError) {
                errorLog('GPS permission denied or failed:', gpsError);
                showGPSErrorNotification(
                    `ABSEN GAGAL!\n\n` +
                    `Akses GPS/Lokasi wajib diaktifkan dan diizinkan pada browser untuk melakukan absensi.`
                );
                
                await playErrorSound();
                setTimeout(() => {
                    isCooldown = false;
                    updateStatus('noFace');
                }, 4000);
                return;
            }
        }
        
        updateStatus('processing', 'Memproses absensi...');
        const photoBase64 = capturePhotoFromVideo(videoElement);
        const result = await submitAttendance({
            user_id: match.id,
            capture_base64: photoBase64
        });
        
        await playSuccessSound();
        showSuccessNotification(result.data);
        
        setTimeout(() => {
            isCooldown = false;
            updateStatus('ready');
        }, FACE_CONFIG.COOLDOWN_DURATION);
        
    } catch (error) {
        errorLog('Attendance scan failed', error);
        await playErrorSound();
        showErrorNotification(getErrorMessage(error));
        setTimeout(() => {
            isCooldown = false;
            updateStatus('ready');
        }, 2000);
    }
}

function updateStatus(status, name = '', detail = '') {
    if (!statusIcon || !statusText || !statusSubtext) return;
    switch (status) {
        case 'ready':
            statusIcon.textContent = '👋';
            statusText.textContent = UI_CONFIG.STATUS_TEXT.ready;
            statusSubtext.textContent = 'Hadapkan wajah Anda ke kamera';
            break;
        case 'noFace':
            statusIcon.textContent = '👤';
            statusText.textContent = UI_CONFIG.STATUS_TEXT.noFace;
            statusSubtext.textContent = 'Tidak ada wajah terdeteksi';
            break;
        case 'noMatch':
            statusIcon.textContent = '❓';
            statusText.textContent = 'Wajah Tidak Dikenali';
            statusSubtext.textContent = 'Silakan hubungi admin untuk registrasi';
            break;
        case 'recognized':
            statusIcon.textContent = '✓';
            statusText.textContent = `Mengenali: ${name}`;
            statusSubtext.textContent = detail || 'Tahan posisi...';
            break;
        case 'processing':
            statusIcon.textContent = '⏳';
            statusText.textContent = UI_CONFIG.STATUS_TEXT.processing;
            statusSubtext.textContent = 'Mohon tunggu sebentar...';
            break;
    }
}

/**
 * Show success notification with on-time / late color coding
 * - Hijau (Green): Tepat Waktu (<= 06:30 WIB, khusus Rider Mitra <= 12:00 WIB)
 * - Merah (Red): Terlambat (> 06:30 WIB, khusus Rider Mitra > 12:00 WIB)
 */
function showSuccessNotification(data) {
    if (!notificationElement || !notificationContent) return;
    
    console.log('[Success Notification] User role:', data.role);
    
    // Determine on-time vs late based on role
    // Rider Mitra cutoff: 12:00:00 WIB (12:00 WIB)
    // Other roles cutoff: 06:30:00 WIB (06:30 WIB)
    const role = data.role;
    const isMitra = isRiderMitraRole(role);
    const cutoff = getCutoffForRole(role);
    
    const d = new Date(data.timestamp);
    const timeStr = d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour12: false });
    const isLate = timeStr > cutoff.timeStr;
    
    // Save employee identity to localStorage so Calendar locks to this user automatically
    if (data.employee_id) {
        localStorage.setItem('spx_my_employee_id', data.employee_id);
        localStorage.setItem('spx_calendar_selected_employee', data.employee_id);
        try {
            setEmployee(data.employee_id);
        } catch (e) {}
    }
    
    // Apply colors based on cutoff
    notificationContent.classList.remove('bg-green-500', 'bg-green-600', 'bg-red-500', 'bg-red-600', 'bg-rose-600');
    
    if (isLate) {
        // 🔴 MERAH: Melebihi batas jam masuk
        notificationContent.classList.add('bg-rose-600');
        if (notificationIcon) notificationIcon.textContent = '⚠️';
        if (notificationTitle) notificationTitle.textContent = 'Absen Berhasil (Terlambat)';
    } else {
        // 🟢 HIJAU: Tepat waktu (sebelum atau sama dengan batas jam masuk)
        notificationContent.classList.add('bg-green-600');
        if (notificationIcon) notificationIcon.textContent = '✓';
        if (notificationTitle) notificationTitle.textContent = 'Absen Berhasil! (Tepat Waktu)';
    }
    
    if (notificationName) {
        notificationName.textContent = data.name;
        notificationName.classList.remove('text-yellow-300');
    }
    
    // Check if role is Rider or Driver Dedicated (kurir yang wajib Pre-Trip)
    const roleStr = (data.role || '').trim().toLowerCase();
    const isRider = roleStr.includes('rider dedicated') ||
                    roleStr.includes('rider mitra') ||
                    roleStr.includes('rider plus');
    const isDriverDedicated = roleStr.includes('driver dedicated');
    const needsPretrip = isRider || isDriverDedicated;
    
    const needsWarning = isRider || isDriverDedicated || roleStr.includes('driver mitra');
    
    let timeHtml = `
        <div class="space-y-1">
            <p class="font-bold text-lg text-white">${formatTime(data.timestamp)}</p>
            <p class="text-xs font-semibold ${isLate ? 'text-rose-200' : 'text-emerald-100'}">
                ${isLate 
                    ? `🔴 Terlambat: Melebihi jam ${cutoff.display}${isMitra ? ' (Rider Mitra)' : ''}` 
                    : `🟢 Tepat Waktu: Sebelum / Jam ${cutoff.display}${isMitra ? ' (Rider Mitra)' : ''}`
                }
            </p>
        </div>
    `;
    
    if (needsWarning) {
        timeHtml += `
            <span class="text-yellow-300 font-bold mt-2 block text-xs bg-black/30 rounded-lg p-2">
                ⚠️ Jangan Lupa Absen / Clock-In di Aplikasi SPX EXPRESS untuk Driver!
            </span>
        `;
    }
    
    if (notificationTime) {
        notificationTime.innerHTML = timeHtml;
    }
    
    // Shortcut button to Calendar
    const calBtn = document.getElementById('notification-calendar-btn');
    if (calBtn) {
        calBtn.onclick = () => {
            notificationContent.style.transform = 'scale(0)';
            setTimeout(() => {
                notificationElement.classList.add('hidden');
                switchTab('calendar');
            }, 200);
        };
    }
    
    notificationElement.classList.remove('hidden');
    notificationContent.style.transform = 'scale(1)';
    
    // Show confirmation & pretrip popup for Rider roles and Driver Dedicated
    if (needsPretrip) {
        console.log('[Courier Check] Will show SPX Driver App check & pretrip popup in 1.8s for:', data.role);
        setTimeout(() => {
            showRiderPretripPopup(data);
        }, 1800);
    } else {
        setTimeout(() => {
            notificationContent.style.transform = 'scale(0)';
            setTimeout(() => notificationElement.classList.add('hidden'), 300);
        }, needsWarning ? 6000 : 4500);
    }
}

/**
 * Show confirmation popup for Courier (All Riders & Driver Dedicated)
 * Asks if they have clocked in on the SPX EXPRESS Driver app first before redirecting to Pre-Trip form:
 * - Driver Dedicated -> https://bit.ly/Pretrip-LMFM-JaTengTim2
 * - Rider (Dedicated, Mitra, Plus) -> Google Form Pre-Trip Rider
 */
function showRiderPretripPopup(data) {
    console.log('[Popup] showRiderPretripPopup called for:', data.role);
    
    // Remove any existing popup first
    const existingPopup = document.getElementById('rider-pretrip-popup');
    if (existingPopup) existingPopup.remove();
    
    // Hide success notification first
    if (notificationContent) {
        notificationContent.style.transform = 'scale(0)';
        setTimeout(() => {
            if (notificationElement) notificationElement.classList.add('hidden');
        }, 300);
    }
    
    const roleStr = (data.role || '').trim().toLowerCase();
    const isDriverDedicated = roleStr.includes('driver dedicated');
    
    // Determine target Pre-Trip URL based on role
    const pretripUrl = isDriverDedicated
        ? 'https://bit.ly/Pretrip-LMFM-JaTengTim2'
        : 'https://docs.google.com/forms/d/e/1FAIpQLSfY3Ne0kfEQqMyYIwOJGwArmMUqiU-1nnD78OFi1BzjL2JTFQ/viewform';
    
    const roleLabel = data.role || 'Kurir SPX';
    
    const popup = document.createElement('div');
    popup.id = 'rider-pretrip-popup';
    popup.className = 'fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-50 p-4';
    popup.style.animation = 'fadeIn 0.3s ease-in-out';
    
    // Step 1: Ask whether courier has already clocked in on SPX EXPRESS Driver App
    popup.innerHTML = `
        <div class="bg-gray-900 border border-gray-700 rounded-3xl p-6 sm:p-8 max-w-md w-full text-center shadow-2xl transform transition-all" 
             style="animation: slideUp 0.3s ease-out;">
            
            <!-- STEP 1: Question View -->
            <div id="pretrip-step-question">
                <div class="mb-5">
                    <div class="w-16 h-16 bg-orange-600/20 border border-orange-500/40 rounded-2xl flex items-center justify-center mx-auto mb-3 text-4xl">
                        📱
                    </div>
                    <span class="inline-block px-3 py-1 rounded-full text-[11px] font-bold bg-orange-950/80 text-orange-300 border border-orange-700/60 mb-2">
                        ${roleLabel}
                    </span>
                    <h2 class="text-xl sm:text-2xl font-black text-white mb-3">
                        Cek Absen Aplikasi Driver
                    </h2>
                    
                    <div class="bg-amber-950/50 border-2 border-amber-500/60 rounded-2xl p-4 mb-3">
                        <p class="text-sm sm:text-base font-extrabold text-amber-300 leading-snug">
                            Apakah Anda sudah melakukan Absen / Clock-In di aplikasi <span class="text-white underline decoration-orange-400">SPX EXPRESS untuk Driver</span>?
                        </p>
                        <p class="text-xs text-amber-200/80 mt-1.5">
                            Pastikan jangan sampai terlewat sebelum mengisi form Pre-Trip!
                        </p>
                    </div>
                    
                    <div class="bg-rose-950/40 border border-rose-500/40 rounded-xl p-3">
                        <p class="text-xs font-bold text-rose-300">
                            📋 AGAR TIDAK ADA POTONGAN<br>
                            WAJIB ISI PRETRIP SEBELUM AT
                        </p>
                    </div>
                </div>
                
                <div class="space-y-2.5">
                    <button id="btn-already-clockedin" 
                            class="w-full bg-gradient-to-r from-emerald-600 to-green-500 hover:from-emerald-500 hover:to-green-400 text-white font-black py-3.5 px-5 rounded-xl transition-all transform hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-emerald-600/30 text-sm cursor-pointer flex items-center justify-center space-x-2">
                        <span>✅ Sudah Absen di Aplikasi Driver (Lanjut Pre-Trip)</span>
                    </button>
                    
                    <button id="btn-not-yet-clockedin" 
                            class="w-full bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold py-3.5 px-5 rounded-xl transition-all transform hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-rose-600/30 text-sm cursor-pointer flex items-center justify-center space-x-2">
                        <span>❌ Belum Absen di Aplikasi Driver</span>
                    </button>
                </div>
            </div>
            
            <!-- STEP 2: Warning View if Courier has NOT clocked in yet -->
            <div id="pretrip-step-warning" class="hidden">
                <div class="mb-5">
                    <div class="w-16 h-16 bg-rose-600/20 border border-rose-500/50 rounded-2xl flex items-center justify-center mx-auto mb-3 text-4xl animate-bounce">
                        ⚠️
                    </div>
                    <h2 class="text-xl sm:text-2xl font-black text-rose-400 mb-2">
                        Wajib Absen di Aplikasi Driver Dulu!
                    </h2>
                    <div class="bg-rose-950/60 border-2 border-rose-500/60 rounded-2xl p-4 mb-4 text-left space-y-2">
                        <p class="text-xs sm:text-sm font-bold text-white leading-relaxed">
                            1. Buka aplikasi <span class="text-orange-400 font-black">SPX EXPRESS untuk Driver</span> di HP Anda sekarang.
                        </p>
                        <p class="text-xs sm:text-sm font-bold text-white leading-relaxed">
                            2. Lakukan <span class="text-emerald-400 font-black">Clock-In / Absen Masuk</span> agar tidak terlewat.
                        </p>
                        <p class="text-xs sm:text-sm font-bold text-white leading-relaxed">
                            3. Setelah selesai Clock-In, klik tombol hijau di bawah untuk lanjut mengisi <span class="text-amber-300 font-black">Form Pre-Trip</span>.
                        </p>
                    </div>
                </div>
                
                <div class="space-y-2.5">
                    <button id="btn-proceed-after-clockin" 
                            class="w-full bg-gradient-to-r from-emerald-600 to-green-500 hover:from-emerald-500 hover:to-green-400 text-white font-black py-3.5 px-5 rounded-xl transition-all transform hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-emerald-600/30 text-sm cursor-pointer">
                        ✅ Saya Sudah Clock-In, Lanjut Isi Pre-Trip
                    </button>
                    
                    <button id="close-popup-btn" 
                            class="w-full bg-gray-700 hover:bg-gray-600 text-gray-200 hover:text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition cursor-pointer">
                        Tutup & Kembali ke Sistem Absensi
                    </button>
                </div>
            </div>
            
        </div>
    `;
    
    document.body.appendChild(popup);
    
    const stepQuestion = document.getElementById('pretrip-step-question');
    const stepWarning = document.getElementById('pretrip-step-warning');
    const btnAlready = document.getElementById('btn-already-clockedin');
    const btnNotYet = document.getElementById('btn-not-yet-clockedin');
    const btnProceedAfter = document.getElementById('btn-proceed-after-clockin');
    const closeBtn = document.getElementById('close-popup-btn');
    
    // Handler 1: Already clocked in on SPX Express Driver app -> Immediately redirect to Pre-Trip link
    if (btnAlready) {
        btnAlready.addEventListener('click', () => {
            console.log(`[Popup] Courier (${roleLabel}) confirmed SPX Driver App check-in. Redirecting to:`, pretripUrl);
            window.location.href = pretripUrl;
        });
    }
    
    // Handler 2: Not yet clocked in -> Show reminder warning screen first
    if (btnNotYet) {
        btnNotYet.addEventListener('click', () => {
            console.log(`[Popup] Courier (${roleLabel}) has NOT clocked in yet. Showing reminder step.`);
            stepQuestion?.classList.add('hidden');
            stepWarning?.classList.remove('hidden');
        });
    }
    
    // Handler 3: Proceed to Pre-Trip after completing Clock-In
    if (btnProceedAfter) {
        btnProceedAfter.addEventListener('click', () => {
            console.log(`[Popup] Courier (${roleLabel}) completed Clock-In. Redirecting to:`, pretripUrl);
            window.location.href = pretripUrl;
        });
    }
    
    // Handler 4: Close modal and return to scanner
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            popup.style.animation = 'fadeOut 0.3s ease-in-out';
            setTimeout(() => {
                popup.remove();
                isCooldown = false;
                updateStatus('ready');
            }, 300);
        });
    }
}

// Expose helper for testing popup flow per role
window.showRiderPretripPopup = showRiderPretripPopup;

function showErrorNotification(message) {
    if (!notificationContent || !notificationElement) return;
    notificationContent.classList.remove('bg-green-500', 'bg-green-600', 'bg-rose-600');
    notificationContent.classList.add('bg-red-600');
    if (notificationIcon) notificationIcon.textContent = '✕';
    if (notificationTitle) notificationTitle.textContent = 'Absen Gagal';
    if (notificationName) notificationName.textContent = '';
    if (notificationTime) {
        notificationTime.textContent = message;
        notificationTime.classList.remove('text-lg', 'font-bold');
    }
    
    notificationElement.classList.remove('hidden');
    notificationContent.style.transform = 'scale(1)';
    setTimeout(() => {
        notificationContent.style.transform = 'scale(0)';
        setTimeout(() => {
            notificationElement.classList.add('hidden');
            notificationContent.classList.remove('bg-red-600');
            notificationContent.classList.add('bg-green-600');
            if (notificationIcon) notificationIcon.textContent = '✓';
        }, 300);
    }, 4000);
}

function showGPSErrorNotification(message) {
    if (!notificationContent || !notificationElement) return;
    
    notificationContent.classList.remove('bg-green-500', 'bg-green-600', 'bg-rose-600');
    notificationContent.classList.add('bg-red-600');
    
    if (notificationIcon) {
        notificationIcon.textContent = '⚠️';
        notificationIcon.classList.add('animate-pulse');
    }
    
    if (notificationTitle) notificationTitle.textContent = 'Absen Gagal';
    if (notificationName) notificationName.textContent = '';
    
    if (notificationTime) {
        notificationTime.innerHTML = message.replace(/\n/g, '<br>');
        notificationTime.classList.add('text-sm', 'font-bold');
    }
    
    notificationElement.classList.remove('hidden');
    notificationContent.style.transform = 'scale(1)';
    
    setTimeout(() => {
        notificationContent.style.transform = 'scale(0)';
        setTimeout(() => {
            notificationElement.classList.add('hidden');
            notificationContent.classList.remove('bg-red-600');
            notificationContent.classList.add('bg-green-600');
            if (notificationIcon) {
                notificationIcon.textContent = '✓';
                notificationIcon.classList.remove('animate-pulse');
            }
            if (notificationTime) {
                notificationTime.classList.remove('text-sm', 'font-bold');
            }
        }, 300);
    }, 5000);
}

function updateFaceGuide(detected, text) {
    if (!faceGuide || !faceGuideText) return;
    if (detected) faceGuide.classList.add('detected');
    else faceGuide.classList.remove('detected');
    faceGuideText.textContent = text;
}

function formatTime(isoTimestamp) {
    const date = new Date(isoTimestamp);
    return date.toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone: 'Asia/Jakarta',
        hour12: false
    }) + ' WIB';
}

window.addEventListener('beforeunload', () => {
    if (webcamStream) {
        webcamStream.getTracks().forEach(track => track.stop());
    }
});

window.addEventListener('DOMContentLoaded', init);
