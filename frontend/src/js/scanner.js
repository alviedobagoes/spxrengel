/**
 * Scanner Page Logic & Tab Controller
 * Auto-scan attendance with face recognition & Attendance Calendar integration
 */

import { 
    FACE_CONFIG, 
    UI_CONFIG,
    debugLog, 
    errorLog 
} from './config.js';

import {
    getUserDescriptors,
    submitAttendance,
    checkHealth,
    getHubLocation,
    getErrorMessage
} from './api.js';

import {
    loadFaceModels,
    initializeWebcam,
    detectSingleFace,
    findMatchingFace,
    drawFaceDetection,
    clearCanvas,
    capturePhotoFromVideo,
    resizeCanvas,
    distanceToConfidence
} from './face-setup.js';

import {
    getCurrentPosition,
    isWithinHubRadius,
    formatDistance
} from './gps.js';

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
} from './calendar-widget.js?v=2026111406';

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

// Performance optimization: Frame skipping
let frameCount = 0;
const FRAME_SKIP = 3;  // Process every 3rd frame (reduces CPU usage by ~70%)
let lastDetection = null;  // Cache last detection for skipped frames

/**
 * Initialize page & tabs
 */
async function init() {
    try {
        getDOMElements();
        initHeaderClock();
        initTabNavigation();
        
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
 */
async function startSystem() {
    try {
        systemStarted = true;
        welcomeCard?.classList.add('hidden');
        showLoadingState('Meminta izin kamera... 10%');
        
        let cameraStream;
        try {
            cameraStream = await initializeWebcam(videoElement);
            debugLog('✓ Camera permission granted');
        } catch (e) {
            errorLog('Failed to get camera permission', e);
            throw new Error('Gagal mengakses kamera. Pastikan izin kamera diizinkan pada browser Anda.');
        }
        
        videoElement.addEventListener('loadedmetadata', () => {
            resizeCanvas(canvasElement, videoElement);
        });
        
        showLoadingState('Memuat model AI & data server... 35%');
        const startTime = performance.now();
        
        const [modelsResult, serverResult, hubResult, employeesResult] = await Promise.allSettled([
            // Task 1: Load Face Models
            loadFaceModels(),
            
            // Task 2: Test Server
            testServerConnection(),
            
            // Task 3: Load Hub Settings
            getHubLocation().catch(() => null),
            
            // Task 4: Load Employees
            (async () => {
                await loadKnownFaces();
                return knownFaces;
            })()
        ]);
        
        showLoadingState('Memproses data karyawan... 75%');
        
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
        
        // Store hub settings
        hubSettings = hubResult.status === 'fulfilled' ? hubResult.value : null;
        
        // Initialize audio (non-blocking)
        try {
            initAudio();
        } catch (e) {
            console.warn('Audio init warning:', e);
        }
        
        // Store camera stream
        webcamStream = cameraStream;
        
        const totalTime = performance.now() - startTime;
        console.log(`⚡ System loading: ${totalTime.toFixed(0)}ms`);
        
        showLoadingState('Sistem siap... 100%');
        
        // === START SCANNER ===
        showScanner();
        startScanning();
        
        console.log(`✅ Scanner ready!`);
        
    } catch (error) {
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
    try {
        knownFaces = await getUserDescriptors();
        if (!knownFaces) knownFaces = [];
    } catch (error) {
        knownFaces = [];
    }
}

function startScanning() {
    isScanning = true;
    frameCount = 0;
    lastDetection = null;
    scanLoop();
}

async function scanLoop() {
    if (!isScanning) return;
    
    frameCount++;
    
    try {
        let detection = null;
        
        // Only run heavy face detection every FRAME_SKIP frames
        if (frameCount % FRAME_SKIP === 0) {
            detection = await detectSingleFace(videoElement);
            lastDetection = detection;
        } else {
            detection = lastDetection;
        }
        
        clearCanvas(canvasElement);
        
        if (detection) {
            const label = currentMatch ? currentMatch.name : '';
            drawFaceDetection(canvasElement, detection, label);
            if (detectedCountElement) detectedCountElement.textContent = '1 wajah terdeteksi';
            updateFaceGuide(true, 'Wajah terdeteksi');
            
            if (frameCount % FRAME_SKIP === 0 && !isCooldown) {
                const match = findMatchingFace(detection.descriptor, knownFaces);
                if (match) handleFaceMatch(match);
                else handleNoMatch();
            }
        } else {
            if (detectedCountElement) detectedCountElement.textContent = '0 wajah terdeteksi';
            updateFaceGuide(false, 'Posisikan wajah di dalam bingkai');
            handleNoFace();
        }
    } catch (error) {
        errorLog('Scan loop error', error);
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
                        `Absen Wajib Di Area Soko Hub. Ojo Ngeyel!\n\n` +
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
    
    // Check if role is any type of Rider
    const roleStr = (data.role || '').toLowerCase();
    const isRider = roleStr.includes('rider dedicated') ||
                    roleStr.includes('rider mitra') ||
                    roleStr.includes('rider plus');
    
    const needsWarning = data.role === 'Rider Dedicated' || data.role === 'Driver Dedicated';
    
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
                ⚠️ Jangan Lupa Clock in di Aplikasi Driver!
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
    
    // Show popup and redirect for Rider roles
    if (isRider) {
        console.log('[Rider Check] Will show pretrip popup in 1.8s');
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
 * Show popup for Rider to fill pretrip form
 */
function showRiderPretripPopup(data) {
    console.log('[Popup] showRiderPretripPopup called for:', data.role);
    
    // Hide success notification first
    if (notificationContent) {
        notificationContent.style.transform = 'scale(0)';
        setTimeout(() => {
            if (notificationElement) notificationElement.classList.add('hidden');
        }, 300);
    }
    
    const popup = document.createElement('div');
    popup.id = 'rider-pretrip-popup';
    popup.className = 'fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4';
    popup.style.animation = 'fadeIn 0.3s ease-in-out';
    
    popup.innerHTML = `
        <div class="bg-gray-800 border border-gray-700 rounded-3xl p-6 sm:p-8 max-w-md w-full text-center shadow-2xl transform transition-all" 
             style="animation: slideUp 0.3s ease-out;">
            <div class="mb-5">
                <div class="text-5xl mb-3">📋</div>
                <h2 class="text-xl sm:text-2xl font-black text-white mb-2">Penting untuk ${data.role}!</h2>
                <p class="text-sm font-bold text-rose-400 mb-3 bg-rose-950/40 border border-rose-500/40 rounded-xl p-3">
                    AGAR TIDAK ADA POTONGAN<br>
                    WAJIB ISI PRETRIP SEBELUM AT
                </p>
                <p class="text-xs text-gray-300">
                    Anda akan diarahkan ke form Pre-Trip dalam
                </p>
                <p id="countdown-timer" class="text-4xl font-black text-orange-500 my-2">5</p>
                <p class="text-[11px] text-gray-400">detik</p>
            </div>
            
            <div class="space-y-2">
                <button id="goto-pretrip-btn" 
                        class="w-full bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white font-bold py-3.5 px-6 rounded-xl transition-all transform hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-orange-600/30 text-sm">
                    📋 Isi Pre-Trip Sekarang
                </button>
                
                <button id="close-popup-btn" 
                        class="w-full bg-gray-700 hover:bg-gray-600 text-gray-200 hover:text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition">
                    Nanti Saja (Kembali ke Sistem)
                </button>
            </div>
        </div>
    `;
    
    document.body.appendChild(popup);
    
    const googleFormUrl = 'https://docs.google.com/forms/d/e/1FAIpQLSfY3Ne0kfEQqMyYIwOJGwArmMUqiU-1nnD78OFi1BzjL2JTFQ/viewform';
    
    // Countdown timer and auto-redirect
    let countdown = 5;
    const countdownElement = document.getElementById('countdown-timer');
    const countdownInterval = setInterval(() => {
        countdown--;
        if (countdownElement) {
            countdownElement.textContent = countdown;
        }
        
        if (countdown <= 0) {
            clearInterval(countdownInterval);
            console.log('[Popup] Countdown finished, auto-redirecting...');
            window.location.href = googleFormUrl;
        }
    }, 1000);
    
    // Button handlers
    const gotoBtn = document.getElementById('goto-pretrip-btn');
    const closeBtn = document.getElementById('close-popup-btn');
    
    if (gotoBtn) {
        gotoBtn.addEventListener('click', () => {
            clearInterval(countdownInterval);
            window.location.href = googleFormUrl;
        });
    }
    
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            clearInterval(countdownInterval);
            popup.style.animation = 'fadeOut 0.3s ease-in-out';
            setTimeout(() => {
                popup.remove();
                isCooldown = false;
                updateStatus('ready');
            }, 300);
        });
    }
}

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
