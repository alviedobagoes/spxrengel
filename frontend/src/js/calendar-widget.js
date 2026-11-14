/**
 * SPX Soko Hub - Attendance Calendar Widget (Personal / Self-Service Mode)
 * Privacy Setting:
 * - Karyawan HANYA bisa melihat riwayat & kalender absensi dirinya sendiri.
 * - Dropdown nama karyawan lain dan ringkasan hub dihilangkan.
 * - Identifikasi via Input ID Karyawan (diingat di HP masing-masing) atau otomatis dari Scan Wajah.
 * 
 * Aturan Warna:
 * - Warna Hijau (Green): Absen <= 06:30 WIB (Tepat Waktu)
 * - Warna Merah (Red): Absen > 06:30 WIB (Terlambat)
 * - Warna Abu-abu (Gray): Tidak Ada Absensi / Libur
 */

import { API_CONFIG, debugLog, errorLog } from './config.js';
import { getAllEmployeesData, getAllUsers, getAttendanceRecords } from './api.js';

// Cutoff time configurations in WIB
const CUTOFF_STANDARD_TIME = '06:30:00'; // 06:30:00 WIB
const CUTOFF_STANDARD_DISPLAY = '06:30 WIB';
const CUTOFF_RIDER_MITRA_TIME = '12:00:00'; // 12:00:00 WIB (Khusus Rider Mitra)
const CUTOFF_RIDER_MITRA_DISPLAY = '12:00 WIB';

/**
 * Check if employee role is Rider Mitra
 */
export function isRiderMitraRole(role) {
    if (!role) return false;
    return String(role).trim().toLowerCase() === 'rider mitra';
}

/**
 * Get cutoff configuration based on employee role
 * - Rider Mitra: 12:00:00 WIB (Batas jam 12:00 WIB)
 * - Lainnya: 06:30:00 WIB (Batas jam 06:30 WIB)
 */
export function getCutoffForRole(role) {
    if (isRiderMitraRole(role)) {
        return {
            timeStr: CUTOFF_RIDER_MITRA_TIME,
            display: CUTOFF_RIDER_MITRA_DISPLAY,
            totalSeconds: 12 * 3600
        };
    }
    return {
        timeStr: CUTOFF_STANDARD_TIME,
        display: CUTOFF_STANDARD_DISPLAY,
        totalSeconds: 6 * 3600 + 30 * 60
    };
}

// Storage keys
const STORAGE_KEY_MY_EMP_ID = 'spx_my_employee_id';

// Indonesian Month Names
const MONTH_NAMES_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

// Indonesian Day Names (Monday first)
const DAY_NAMES_ID = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

// State
let widgetMode = 'personal'; // 'personal' or 'admin'
let widgetContainerId = 'calendar-widget-container';
let selectedRoleFilter = 'ALL';
let employeeSearchQuery = '';
let currentYear = 2026;
let currentMonth = 11; // 1-12
let myEmployeeId = null; // Stored personal employee ID
let currentEmployee = null; // { employee_id, name, role, ... }
let allEmployees = [];
let monthlyRecordsCache = new Map(); // key: 'YYYY-MM' -> records
let isLoading = false;
let currentModalDateStr = null;

/**
 * Get current date & time in WIB (Asia/Jakarta)
 */
function getWIBDateParts(date = new Date()) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
    
    const parts = formatter.formatToParts(date);
    let y = 0, m = 0, d = 0, h = 0, min = 0, s = 0;
    for (const p of parts) {
        if (p.type === 'year') y = parseInt(p.value, 10);
        if (p.type === 'month') m = parseInt(p.value, 10);
        if (p.type === 'day') d = parseInt(p.value, 10);
        if (p.type === 'hour') h = parseInt(p.value, 10);
        if (p.type === 'minute') min = parseInt(p.value, 10);
        if (p.type === 'second') s = parseInt(p.value, 10);
    }
    
    const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const timeStr = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return { year: y, month: m, day: d, hour: h, minute: min, second: s, dateStr, timeStr };
}

/**
 * Parse an attendance log timestamp into WIB date & time
 */
function parseTimestampWIB(isoTimestamp, role = null) {
    if (!isoTimestamp) return null;
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return null;
    
    const { dateStr, timeStr, hour, minute, second } = getWIBDateParts(d);
    const cutoff = getCutoffForRole(role);
    const isLate = timeStr > cutoff.timeStr;
    const displayTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} WIB`;
    const fullTime = `${timeStr} WIB`;
    
    return {
        dateStr,
        timeStr,
        displayTime,
        fullTime,
        isLate,
        cutoffDisplay: cutoff.display,
        hour,
        minute,
        second,
        timestamp: isoTimestamp
    };
}

/**
 * Format date string into Indonesian readable format
 * e.g. "2026-11-14" -> "Sabtu, 14 November 2026"
 */
function formatIndonesianDate(dateStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    
    const dayOfWeek = (dateObj.getUTCDay() + 6) % 7; // 0 = Senin, 6 = Minggu
    const dayName = DAY_NAMES_ID[dayOfWeek];
    const monthName = MONTH_NAMES_ID[m - 1];
    
    return `${dayName}, ${d} ${monthName} ${y}`;
}

/**
 * Calculate difference in hours/minutes/seconds from cutoff (06:30 WIB or 12:00 WIB for Rider Mitra)
 */
function calculateTimeDiffDescription(timeStr, role = null) {
    if (!timeStr) return '';
    const [h, m, s] = timeStr.split(':').map(Number);
    const totalSeconds = h * 3600 + m * 60 + s;
    const cutoff = getCutoffForRole(role);
    const cutoffSeconds = cutoff.totalSeconds;
    
    const diff = totalSeconds - cutoffSeconds;
    if (diff === 0) return `Tepat jam ${cutoff.display}`;
    
    const absDiff = Math.abs(diff);
    const diffHours = Math.floor(absDiff / 3600);
    const diffMins = Math.floor((absDiff % 3600) / 60);
    const diffSecs = absDiff % 60;
    
    let text = '';
    if (diffHours > 0) text += `${diffHours} jam `;
    if (diffMins > 0) text += `${diffMins} menit `;
    if (diffSecs > 0 && diffHours === 0) text += `${diffSecs} detik `;
    
    return diff > 0 ? `Terlambat ${text.trim()}` : `Lebih awal ${text.trim()}`;
}

/**
 * Build full photo URL
 */
function getFullPhotoUrl(url) {
    if (!url) return null;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `${API_CONFIG.BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

/**
 * Initialize Calendar Widget (supports both 'personal' and 'admin' mode)
 */
export async function initCalendarWidget(options = {}) {
    widgetMode = options.mode || 'personal';
    widgetContainerId = options.containerId || (widgetMode === 'admin' ? 'admin-calendar-widget-container' : 'calendar-widget-container');
    const container = document.getElementById(widgetContainerId);
    if (!container) {
        errorLog(`Calendar container "${widgetContainerId}" not found`);
        return;
    }
    
    // Set initial date to today (WIB)
    const wibNow = getWIBDateParts();
    currentYear = wibNow.year;
    currentMonth = wibNow.month;
    
    if (widgetMode === 'admin') {
        const savedAdminEmpId = sessionStorage.getItem('spx_admin_selected_employee') || localStorage.getItem('spx_admin_selected_employee');
        myEmployeeId = savedAdminEmpId || null;
    } else {
        // Check saved personal employee ID
        myEmployeeId = localStorage.getItem(STORAGE_KEY_MY_EMP_ID);
    }
    
    // Render skeleton layout
    renderCalendarSkeleton(container);
    
    // Load employees list & attendance records in parallel
    await Promise.all([
        loadEmployees(),
        fetchMonthRecords(currentYear, currentMonth)
    ]);
    
    if (widgetMode === 'admin') {
        // Admin mode: auto-select first employee if none selected
        if (myEmployeeId) {
            currentEmployee = findEmployeeById(myEmployeeId);
        }
        if (!currentEmployee && allEmployees.length > 0) {
            currentEmployee = allEmployees[0];
            myEmployeeId = currentEmployee.employee_id;
        }
    } else {
        // Personal mode: find current employee profile if saved
        if (myEmployeeId) {
            currentEmployee = findEmployeeById(myEmployeeId);
        }
    }
    
    // Render UI (either login screen, personal calendar, or admin calendar)
    renderCalendar();
}

/**
 * Convenience initializer for Admin Dashboard
 */
export async function initAdminCalendarWidget(containerId = 'admin-calendar-widget-container') {
    return await initCalendarWidget({ mode: 'admin', containerId });
}

/**
 * Render skeleton loading state
 */
function renderCalendarSkeleton(container) {
    const isAdm = (widgetMode === 'admin');
    const loadingId = isAdm ? 'admin-calendar-loading-bar' : 'calendar-loading-bar';
    const contentId = isAdm ? 'admin-calendar-main-content' : 'calendar-main-content';
    const modalId = isAdm ? 'admin-calendar-modal-container' : 'calendar-modal-container';
    
    container.innerHTML = `
        <div class="max-w-7xl mx-auto p-2 sm:p-4 space-y-4">
            <div id="${loadingId}" class="hidden">
                <div class="h-1 w-full bg-gray-700 overflow-hidden rounded">
                    <div class="animate-pulse h-full bg-orange-500 w-1/2"></div>
                </div>
            </div>
            <div id="${contentId}"></div>
            <div id="${modalId}"></div>
        </div>
    `;
}

/**
 * Load list of employees (for verification)
 */
async function loadEmployees() {
    try {
        let employees = [];
        try {
            employees = await getAllEmployeesData();
        } catch (e) {
            console.warn('Fallback to getAllUsers', e);
            const users = await getAllUsers();
            employees = (users || []).map(u => ({
                employee_id: u.employee_id,
                name: u.name,
                role: u.role,
                user_id: u.id,
                photo_url: u.photo_url
            }));
        }
        allEmployees = employees || [];
        debugLog(`Calendar loaded ${allEmployees.length} employees`);
    } catch (err) {
        errorLog('Failed to load employees for calendar', err);
        allEmployees = [];
    }
}

/**
 * Helper to find employee by ID or user_id
 */
function findEmployeeById(idStr) {
    if (!idStr) return null;
    const clean = String(idStr).trim().toLowerCase();
    return allEmployees.find(e => 
        (e.employee_id && String(e.employee_id).trim().toLowerCase() === clean) ||
        (e.user_id && String(e.user_id).trim().toLowerCase() === clean)
    ) || null;
}

/**
 * Fetch records for a given month
 */
async function fetchMonthRecords(year, month, forceRefresh = false) {
    const cacheKey = `${year}-${String(month).padStart(2, '0')}`;
    if (!forceRefresh && monthlyRecordsCache.has(cacheKey)) {
        return monthlyRecordsCache.get(cacheKey);
    }
    
    showCalendarLoading(true);
    try {
        const lastDay = new Date(year, month, 0).getDate();
        const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
        const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        
        const records = await getAttendanceRecords(startDate, endDate);
        monthlyRecordsCache.set(cacheKey, records || []);
        debugLog(`Calendar fetched ${records ? records.length : 0} records for ${cacheKey}`);
        return records || [];
    } catch (error) {
        errorLog(`Failed to fetch records for ${cacheKey}`, error);
        return [];
    } finally {
        showCalendarLoading(false);
    }
}

/**
 * Show/hide loading bar
 */
function showCalendarLoading(show) {
    isLoading = show;
    const barId = (widgetMode === 'admin') ? 'admin-calendar-loading-bar' : 'calendar-loading-bar';
    const bar = document.getElementById(barId) || document.getElementById('calendar-loading-bar');
    if (bar) {
        if (show) bar.classList.remove('hidden');
        else bar.classList.add('hidden');
    }
}

/**
 * Process attendance logs for current employee for the current month
 */
function getPersonalProcessedData() {
    const cacheKey = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
    const rawRecords = monthlyRecordsCache.get(cacheKey) || [];
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    
    const byDate = {};
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        byDate[dateStr] = {
            dateStr,
            dayNumber: day,
            record: null
        };
    }
    
    // Filter strictly for this employee only!
    const targetEmpId = currentEmployee ? (currentEmployee.employee_id || currentEmployee.user_id) : myEmployeeId;
    const myIdClean = targetEmpId ? String(targetEmpId).trim().toLowerCase() : '';
    
    rawRecords.forEach(rec => {
        const recEmpId = (rec.employee_id || '').toLowerCase();
        const recUserId = (rec.user_id || '').toLowerCase();
        
        if (recEmpId !== myIdClean && recUserId !== myIdClean) {
            return; // Ignore other employees completely
        }
        
        const role = currentEmployee ? currentEmployee.role : rec.role;
        const parsed = parseTimestampWIB(rec.timestamp, role);
        if (!parsed) return;
        
        const dateStr = parsed.dateStr;
        if (!byDate[dateStr]) return;
        
        const entry = {
            ...rec,
            parsed,
            photoUrl: getFullPhotoUrl(rec.capture_url || rec.photo_url)
        };
        
        // Keep earliest scan of the day
        if (!byDate[dateStr].record || entry.timestamp < byDate[dateStr].record.timestamp) {
            byDate[dateStr].record = entry;
        }
    });
    
    // Monthly stats
    const wibToday = getWIBDateParts();
    let stats = {
        totalDays: daysInMonth,
        presentDays: 0,
        onTimeDays: 0,
        lateDays: 0,
        absentDays: 0,
        punctualityPercent: 0
    };
    
    Object.values(byDate).forEach(dayObj => {
        if (dayObj.record) {
            stats.presentDays++;
            if (dayObj.record.parsed.isLate) {
                stats.lateDays++;
            } else {
                stats.onTimeDays++;
            }
        } else {
            // Count as absent if the date has passed or is today
            if (dayObj.dateStr <= wibToday.dateStr) {
                stats.absentDays++;
            }
        }
    });
    
    stats.punctualityPercent = stats.presentDays > 0 
        ? Math.round((stats.onTimeDays / stats.presentDays) * 100) 
        : 0;
        
    return { byDate, stats, daysInMonth };
}

/**
 * Discover all unique roles present in employee list
 */
function getAvailableRoles() {
    const defaultRoles = ['Rider Mitra', 'Driver Mitra', 'Driver Dedicated', 'Rider Dedicated', 'Rider Plus'];
    const rolesSet = new Set(defaultRoles);
    allEmployees.forEach(e => {
        if (e.role && String(e.role).trim()) {
            rolesSet.add(String(e.role).trim());
        }
    });
    return Array.from(rolesSet);
}

/**
 * Filter employees for Admin Mode by selected role & search query
 */
function getFilteredEmployeesForAdmin() {
    return allEmployees.filter(emp => {
        // Role match
        if (selectedRoleFilter && selectedRoleFilter !== 'ALL') {
            const empRole = (emp.role || '').trim().toLowerCase();
            if (empRole !== selectedRoleFilter.toLowerCase()) {
                return false;
            }
        }
        // Search match
        if (employeeSearchQuery) {
            const q = employeeSearchQuery.toLowerCase();
            const nameMatch = (emp.name || '').toLowerCase().includes(q);
            const idMatch = String(emp.employee_id || '').toLowerCase().includes(q);
            if (!nameMatch && !idMatch) return false;
        }
        return true;
    });
}

/**
 * Build 7-day monthly grid HTML (shared between personal & admin views)
 */
function buildCalendarGridHtml(byDate, daysInMonth, wibToday) {
    const firstDayDate = new Date(Date.UTC(currentYear, currentMonth - 1, 1, 12, 0, 0));
    const firstDayOfWeek = firstDayDate.getUTCDay();
    const startPadding = (firstDayOfWeek === 0) ? 6 : (firstDayOfWeek - 1);
    const prevMonthDays = new Date(currentYear, currentMonth - 1, 0).getDate();
    
    let gridHtml = '';
    
    // Leading padding days (previous month)
    for (let i = startPadding - 1; i >= 0; i--) {
        const dayNum = prevMonthDays - i;
        gridHtml += `
            <div class="min-h-[85px] sm:min-h-[110px] p-2 bg-gray-900/30 border border-gray-800/40 rounded-xl opacity-25 select-none">
                <span class="text-xs font-bold text-gray-600">${dayNum}</span>
            </div>
        `;
    }
    
    // Current month days
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayData = byDate[dateStr] || {};
        const isToday = (dateStr === wibToday.dateStr);
        const log = dayData.record;
        
        let cellClass = '';
        let statusBadgeHtml = '';
        
        if (log) {
            if (log.parsed.isLate) {
                // 🔴 MERAH: Melebihi jam batas
                cellClass = 'bg-rose-950/40 border-2 border-rose-500 hover:border-rose-400 hover:bg-rose-900/50 shadow-md shadow-rose-950/30';
                statusBadgeHtml = `
                    <div class="mt-1.5 flex flex-col items-start gap-1">
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] sm:text-xs font-black bg-rose-500 text-white shadow-sm">
                            🔴 ${log.parsed.displayTime}
                        </span>
                        <span class="text-[10px] sm:text-[11px] font-bold text-rose-300">
                            Terlambat
                        </span>
                    </div>
                `;
            } else {
                // 🟢 HIJAU: Dibawah atau tepat jam batas
                cellClass = 'bg-emerald-950/40 border-2 border-emerald-500 hover:border-emerald-400 hover:bg-emerald-900/50 shadow-md shadow-emerald-950/30';
                statusBadgeHtml = `
                    <div class="mt-1.5 flex flex-col items-start gap-1">
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] sm:text-xs font-black bg-emerald-500 text-white shadow-sm">
                            🟢 ${log.parsed.displayTime}
                        </span>
                        <span class="text-[10px] sm:text-[11px] font-bold text-emerald-300">
                            Tepat Waktu
                        </span>
                    </div>
                `;
            }
        } else {
            // ⚪ ABU-ABU: Tidak ada absensi
            cellClass = 'bg-gray-800/35 border border-gray-700/50 hover:border-gray-500 hover:bg-gray-800/60 text-gray-400';
            statusBadgeHtml = `
                <div class="mt-2 text-center">
                    <span class="inline-block text-[11px] sm:text-xs text-gray-500 font-medium italic">
                        ⚪ Tidak Absen
                    </span>
                </div>
            `;
        }
        
        const todayBadge = isToday ? `
            <span class="px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-orange-500 text-white shadow-sm">
                Hari Ini
            </span>
        ` : '';
        
        gridHtml += `
            <div data-date="${dateStr}" class="cal-day-cell cursor-pointer relative min-h-[85px] sm:min-h-[110px] p-2.5 rounded-xl transition duration-150 transform hover:-translate-y-0.5 active:translate-y-0 ${cellClass} ${isToday ? 'ring-2 ring-orange-500 shadow-orange-500/20' : ''}">
                <div class="flex items-center justify-between">
                    <span class="text-sm sm:text-base font-black ${isToday ? 'text-orange-400' : 'text-white'}">
                        ${day}
                    </span>
                    ${todayBadge}
                </div>
                ${statusBadgeHtml}
            </div>
        `;
    }
    
    // Trailing padding days
    const totalFilled = startPadding + daysInMonth;
    const endPadding = (totalFilled % 7 === 0) ? 0 : (7 - (totalFilled % 7));
    for (let day = 1; day <= endPadding; day++) {
        gridHtml += `
            <div class="min-h-[85px] sm:min-h-[110px] p-2 bg-gray-900/30 border border-gray-800/40 rounded-xl opacity-25 select-none">
                <span class="text-xs font-bold text-gray-600">${day}</span>
            </div>
        `;
    }
    
    return gridHtml;
}

/**
 * Render the Calendar View
 */
export function renderCalendar() {
    const isAdm = (widgetMode === 'admin');
    const contentId = isAdm ? 'admin-calendar-main-content' : 'calendar-main-content';
    const mainEl = document.getElementById(contentId) || document.getElementById('calendar-main-content');
    if (!mainEl) return;
    
    if (isAdm) {
        renderAdminCalendarView(mainEl);
    } else {
        // Personal mode: Check if employee is logged in / identified
        if (!myEmployeeId || !currentEmployee) {
            renderIdentificationScreen(mainEl);
        } else {
            renderPersonalCalendarView(mainEl);
        }
    }
}

/**
 * Render Identification / Input ID Screen
 * Shown when device does not have an employee ID remembered yet
 */
function renderIdentificationScreen(container) {
    container.innerHTML = `
        <div class="max-w-md mx-auto my-6 sm:my-12 p-6 sm:p-8 bg-gray-800/95 border border-gray-700/80 rounded-3xl shadow-2xl backdrop-blur text-center animate-fadeIn">
            
            <div class="w-16 h-16 bg-gradient-to-tr from-orange-600 to-orange-400 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg shadow-orange-500/30">
                <span class="text-3xl">🔐</span>
            </div>
            
            <h3 class="text-xl sm:text-2xl font-black text-white mb-2">Lihat Kalender Absensi Saya</h3>
            <p class="text-xs sm:text-sm text-gray-300 mb-6 leading-relaxed">
                Masukkan ID Karyawan SPX Anda untuk melihat riwayat absensi pribadi Anda secara aman.
            </p>
            
            <form id="cal-id-form" class="space-y-4">
                <div>
                    <label class="block text-left text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">
                        ID Karyawan SPX:
                    </label>
                    <input 
                        type="text" 
                        id="cal-input-emp-id" 
                        placeholder="Contoh: 794037 atau 605936" 
                        class="w-full bg-gray-900 border border-gray-600 rounded-xl px-4 py-3.5 text-white font-black text-center text-xl tracking-wider focus:outline-none focus:ring-2 focus:ring-orange-500"
                        required
                        autocomplete="off"
                        autofocus
                    >
                    <p id="cal-id-error" class="hidden text-xs text-rose-400 font-bold mt-2 text-left"></p>
                </div>
                
                <button 
                    type="submit" 
                    id="cal-submit-id-btn"
                    class="w-full bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white font-black py-3.5 px-6 rounded-xl shadow-lg shadow-orange-600/30 text-base transition transform hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                >
                    🔍 Buka Kalender Absensi Saya
                </button>
            </form>
            
            <div class="mt-6 pt-5 border-t border-gray-700/80 text-left space-y-2 text-xs text-gray-400">
                <p class="flex items-start space-x-2 text-gray-300 font-medium">
                    <span class="text-orange-400 font-bold">✓</span>
                    <span>ID akan otomatis diingat pada HP Anda, sehingga tidak perlu input ulang setiap saat.</span>
                </p>
                <p class="flex items-start space-x-2 text-gray-400">
                    <span class="text-blue-400 font-bold">✓</span>
                    <span>Hanya data kehadiran Anda yang akan ditampilkan demi menjaga privasi.</span>
                </p>
            </div>
            
        </div>
    `;
    
    const form = document.getElementById('cal-id-form');
    const input = document.getElementById('cal-input-emp-id');
    const errorEl = document.getElementById('cal-id-error');
    
    form?.addEventListener('submit', (e) => {
        e.preventDefault();
        const enteredId = (input?.value || '').trim();
        if (!enteredId) return;
        
        const found = findEmployeeById(enteredId);
        if (found) {
            // Save & pair device to this employee
            setEmployee(found.employee_id);
        } else {
            if (errorEl) {
                errorEl.textContent = `❌ ID Karyawan "${enteredId}" tidak ditemukan. Pastikan nomor ID sudah benar.`;
                errorEl.classList.remove('hidden');
            }
        }
    });
}

/**
 * Render Personal Calendar View
 */
function renderPersonalCalendarView(container) {
    const monthName = MONTH_NAMES_ID[currentMonth - 1];
    const { byDate, stats, daysInMonth } = getPersonalProcessedData();
    const wibToday = getWIBDateParts();
    const currentRole = currentEmployee ? currentEmployee.role : null;
    const isMitra = isRiderMitraRole(currentRole);
    const cutoff = getCutoffForRole(currentRole);
    
    const gridHtml = buildCalendarGridHtml(byDate, daysInMonth, wibToday);
    
    container.innerHTML = `
        <div class="space-y-4 sm:space-y-6">
            
            <!-- Header Section (Month Picker & Personal ID Profile) -->
            <div class="bg-gray-800/90 border border-gray-700/80 rounded-2xl p-4 sm:p-6 shadow-xl backdrop-blur">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    
                    <!-- Month Navigator -->
                    <div class="flex items-center space-x-3">
                        <button id="cal-prev-month" class="p-2.5 rounded-xl bg-gray-700/80 hover:bg-gray-600 text-white font-bold transition flex items-center justify-center hover:scale-105 active:scale-95" title="Bulan Sebelumnya">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 19l-7-7 7-7"/></svg>
                        </button>
                        
                        <div class="text-center min-w-[190px]">
                            <h2 class="text-2xl font-black text-white tracking-wide">${monthName} ${currentYear}</h2>
                            <p class="text-xs text-orange-400 font-semibold tracking-wider uppercase">Batas Tepat Waktu: ${cutoff.display}${isMitra ? ' (Rider Mitra)' : ''}</p>
                        </div>
                        
                        <button id="cal-next-month" class="p-2.5 rounded-xl bg-gray-700/80 hover:bg-gray-600 text-white font-bold transition flex items-center justify-center hover:scale-105 active:scale-95" title="Bulan Berikutnya">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7"/></svg>
                        </button>
                        
                        <button id="cal-today-btn" class="px-3.5 py-2 rounded-xl bg-blue-600/30 border border-blue-500/50 hover:bg-blue-600 text-blue-300 hover:text-white text-xs font-bold transition active:scale-95">
                            Bulan Ini
                        </button>
                    </div>
                    
                    <!-- Personal Profile Badge & Logout / Ganti ID -->
                    <div class="flex items-center justify-between sm:justify-end gap-3 bg-gray-900/90 border border-gray-700/80 rounded-2xl p-2.5 sm:px-4">
                        <div class="flex items-center space-x-3">
                            <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-orange-600 to-orange-400 flex items-center justify-center text-white font-black text-base shadow-md shadow-orange-500/20">
                                👤
                            </div>
                            <div class="text-left">
                                <p class="text-sm font-bold text-white leading-tight">${currentEmployee.name}</p>
                                <p class="text-xs text-orange-300 font-medium">ID: ${currentEmployee.employee_id} • ${currentEmployee.role || 'Staff'}</p>
                            </div>
                        </div>
                        
                        <button id="cal-logout-id-btn" class="ml-2 px-3 py-1.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white text-xs font-bold border border-gray-600 transition hover:scale-105 active:scale-95" title="Keluar atau Ganti ID Karyawan">
                            Ganti ID
                        </button>
                    </div>
                    
                </div>
            </div>

            <!-- Legend Section -->
            <div class="bg-gray-800/80 border border-gray-700/80 rounded-2xl p-4 shadow-lg backdrop-blur">
                <div class="flex flex-col sm:flex-row items-center justify-between gap-3 text-sm">
                    <div class="flex items-center space-x-2">
                        <span class="text-xs font-bold uppercase tracking-wider text-gray-400">Keterangan Warna:</span>
                    </div>
                    <div class="flex flex-wrap items-center justify-center gap-3 sm:gap-4 text-xs font-semibold">
                        <!-- Hijau -->
                        <div class="flex items-center space-x-2 bg-emerald-950/60 border border-emerald-500/80 rounded-xl px-3 py-1.5 text-emerald-300 shadow-sm">
                            <span class="w-3.5 h-3.5 rounded-full bg-emerald-500 shadow-md shadow-emerald-500/50"></span>
                            <span>Warna Hijau : Tepat Waktu (${isMitra ? '≤ 12:00 WIB' : '≤ 06:30 WIB | Rider Mitra ≤ 12:00 WIB'})</span>
                        </div>
                        
                        <!-- Merah -->
                        <div class="flex items-center space-x-2 bg-rose-950/60 border border-rose-500/80 rounded-xl px-3 py-1.5 text-rose-300 shadow-sm">
                            <span class="w-3.5 h-3.5 rounded-full bg-rose-500 shadow-md shadow-rose-500/50"></span>
                            <span>Warna Merah : Terlambat (${isMitra ? '> 12:00 WIB' : '> 06:30 WIB | Rider Mitra > 12:00 WIB'})</span>
                        </div>
                        
                        <!-- Abu-abu -->
                        <div class="flex items-center space-x-2 bg-gray-800/90 border border-gray-600 rounded-xl px-3 py-1.5 text-gray-300 shadow-sm">
                            <span class="w-3.5 h-3.5 rounded-full bg-gray-500"></span>
                            <span>Warna Abu-abu : Tidak Ada Absensi / Libur</span>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Monthly Personal Stats Cards -->
            <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                
                <!-- Card 1: Tepat Waktu (Hijau) -->
                <div class="bg-gradient-to-br from-emerald-950/40 via-gray-800 to-gray-800/90 border-2 border-emerald-500/60 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-emerald-400">Tepat Waktu</span>
                        <span class="text-xl">🟢</span>
                    </div>
                    <div class="text-3xl font-black text-white">
                        ${stats.onTimeDays}
                        <span class="text-xs font-normal text-emerald-300 ml-1">Hari</span>
                    </div>
                    <p class="text-[11px] text-gray-400 mt-1">Absen ≤ ${cutoff.display}</p>
                    <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-emerald-500/10 rounded-full blur-xl pointer-events-none"></div>
                </div>

                <!-- Card 2: Terlambat (Merah) -->
                <div class="bg-gradient-to-br from-rose-950/40 via-gray-800 to-gray-800/90 border-2 border-rose-500/60 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-rose-400">Terlambat</span>
                        <span class="text-xl">🔴</span>
                    </div>
                    <div class="text-3xl font-black text-white">
                        ${stats.lateDays}
                        <span class="text-xs font-normal text-rose-300 ml-1">Hari</span>
                    </div>
                    <p class="text-[11px] text-gray-400 mt-1">Absen > ${cutoff.display}</p>
                    <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-rose-500/10 rounded-full blur-xl pointer-events-none"></div>
                </div>

                <!-- Card 3: Tanpa Absen -->
                <div class="bg-gradient-to-br from-gray-800 via-gray-800 to-gray-900 border border-gray-700 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-gray-300">Tanpa Absen</span>
                        <span class="text-xl">⚪</span>
                    </div>
                    <div class="text-3xl font-black text-white">
                        ${stats.absentDays}
                        <span class="text-xs font-normal text-gray-400 ml-1">Hari</span>
                    </div>
                    <p class="text-[11px] text-gray-400 mt-1">Libur atau tidak hadir</p>
                </div>

                <!-- Card 4: Total Hadir -->
                <div class="bg-gradient-to-br from-orange-950/40 via-gray-800 to-gray-800/90 border border-orange-500/40 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-orange-400">Total Hadir</span>
                        <span class="text-xl">📊</span>
                    </div>
                    <div class="text-3xl font-black text-white">
                        ${stats.presentDays}
                        <span class="text-xs font-normal text-orange-300 ml-1">
                            (${stats.punctualityPercent}% Tepat)
                        </span>
                    </div>
                    <p class="text-[11px] text-gray-400 mt-1">Dari total ${stats.totalDays} hari bulan ini</p>
                    <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-orange-500/10 rounded-full blur-xl pointer-events-none"></div>
                </div>

            </div>

            <!-- Calendar Grid Section -->
            <div class="bg-gray-800/90 border border-gray-700/80 rounded-2xl p-3 sm:p-6 shadow-2xl backdrop-blur">
                <!-- Day of Week Headers -->
                <div class="grid grid-cols-7 gap-1.5 sm:gap-3 mb-2 text-center">
                    ${DAY_NAMES_ID.map((name, idx) => `
                        <div class="py-2 text-xs sm:text-sm font-black tracking-wider uppercase ${idx >= 5 ? 'text-orange-400' : 'text-gray-300'}">
                            ${name.slice(0, 3)}
                        </div>
                    `).join('')}
                </div>
                
                <!-- Calendar Days Grid -->
                <div class="grid grid-cols-7 gap-1.5 sm:gap-3">
                    ${gridHtml}
                </div>
            </div>
            
        </div>
    `;
    
    // Bind Event Listeners
    document.getElementById('cal-prev-month')?.addEventListener('click', () => changeMonth(-1));
    document.getElementById('cal-next-month')?.addEventListener('click', () => changeMonth(1));
    document.getElementById('cal-today-btn')?.addEventListener('click', goToCurrentMonth);
    document.getElementById('cal-logout-id-btn')?.addEventListener('click', logoutEmployee);
    
    // Attach click handlers to day cells
    container.querySelectorAll('.cal-day-cell').forEach(cell => {
        cell.addEventListener('click', () => {
            const dateStr = cell.getAttribute('data-date');
            if (dateStr) openDayModal(dateStr);
        });
    });
}

/**
 * Render Admin Calendar View
 * Allows admin to select ANY employee from SPX Soko Hub, filter by role, search,
 * and view their cards and 7-day calendar.
 */
function renderAdminCalendarView(container) {
    const monthName = MONTH_NAMES_ID[currentMonth - 1];
    const availableRoles = getAvailableRoles();
    const filteredEmployees = getFilteredEmployeesForAdmin();
    
    // Ensure currentEmployee is set to one of the filtered employees if available
    if (filteredEmployees.length > 0) {
        const stillInList = filteredEmployees.some(e => 
            currentEmployee && (e.employee_id === currentEmployee.employee_id || e.user_id === currentEmployee.user_id)
        );
        if (!stillInList) {
            currentEmployee = filteredEmployees[0];
            sessionStorage.setItem('spx_admin_selected_employee', currentEmployee.employee_id);
        }
    } else {
        currentEmployee = null;
    }
    
    // Process data for the selected employee
    let byDate = {}, stats = {
        totalDays: 0,
        presentDays: 0,
        onTimeDays: 0,
        lateDays: 0,
        absentDays: 0,
        punctualityPercent: 0
    }, daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    
    if (currentEmployee) {
        const proc = getPersonalProcessedData();
        byDate = proc.byDate;
        stats = proc.stats;
        daysInMonth = proc.daysInMonth;
    }
    
    const wibToday = getWIBDateParts();
    const currentRole = currentEmployee ? currentEmployee.role : null;
    const isMitra = isRiderMitraRole(currentRole);
    const cutoff = getCutoffForRole(currentRole);
    const gridHtml = currentEmployee ? buildCalendarGridHtml(byDate, daysInMonth, wibToday) : '';
    
    container.innerHTML = `
        <div class="bg-gray-900 border border-gray-700/80 rounded-3xl p-4 sm:p-7 shadow-2xl backdrop-blur text-white space-y-6 animate-fadeIn">
            
            <!-- Section Header -->
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-800 pb-5">
                <div>
                    <div class="flex items-center space-x-2 mb-1.5">
                        <span class="px-3 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider bg-orange-500/20 text-orange-400 border border-orange-500/40">
                            Hub Admin View
                        </span>
                        <span class="text-xs text-gray-400">Total Karyawan: <strong class="text-white">${allEmployees.length}</strong></span>
                    </div>
                    <h2 class="text-xl sm:text-2xl font-black text-white flex items-center gap-2">
                        <span>📅</span> Widget Kalender Absensi Karyawan
                    </h2>
                    <p class="text-xs sm:text-sm text-gray-400 mt-1">
                        Pilih karyawan SPX Soko Hub untuk memantau kalender kehadiran, kartu statistik, dan foto bukti scan wajah.
                    </p>
                </div>
                
                <div class="flex items-center space-x-2">
                    <span class="text-xs text-gray-400">Toleransi Rider Mitra: <strong class="text-amber-400 font-bold">12:00 WIB</strong> | Lainnya: <strong class="text-blue-400 font-bold">06:30 WIB</strong></span>
                </div>
            </div>

            <!-- Employee Selector & Filters -->
            <div class="bg-gray-800/90 border border-gray-700/80 rounded-2xl p-4 sm:p-5 space-y-4 shadow-lg">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    
                    <!-- Role Filter Pills -->
                    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
                        <span class="text-xs font-bold text-gray-400 uppercase tracking-wider mr-1">Filter Role:</span>
                        <button 
                            type="button" 
                            data-role="ALL" 
                            class="admin-role-pill px-3 py-1.5 rounded-xl font-bold transition cursor-pointer ${selectedRoleFilter === 'ALL' ? 'bg-orange-600 text-white shadow-md shadow-orange-600/30' : 'bg-gray-700/80 text-gray-300 hover:bg-gray-600'}"
                        >
                            Semua (${allEmployees.length})
                        </button>
                        ${availableRoles.map(role => {
                            const count = allEmployees.filter(e => (e.role || '').toLowerCase() === role.toLowerCase()).length;
                            const isActive = (selectedRoleFilter.toLowerCase() === role.toLowerCase());
                            return `
                                <button 
                                    type="button" 
                                    data-role="${role}" 
                                    class="admin-role-pill px-3 py-1.5 rounded-xl font-bold transition cursor-pointer ${isActive ? 'bg-orange-600 text-white shadow-md shadow-orange-600/30' : 'bg-gray-700/80 text-gray-300 hover:bg-gray-600'}"
                                >
                                    ${role} (${count})
                                </button>
                            `;
                        }).join('')}
                    </div>
                    
                    <!-- Search Box -->
                    <div class="relative min-w-[220px]">
                        <input 
                            type="text" 
                            id="admin-cal-search-input" 
                            value="${employeeSearchQuery}"
                            placeholder="🔍 Cari nama atau ID..." 
                            class="w-full bg-gray-900 border border-gray-600 rounded-xl px-3.5 py-2 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
                        />
                        ${employeeSearchQuery ? `
                            <button id="admin-cal-clear-search" class="absolute right-2.5 top-2 text-gray-400 hover:text-white text-xs font-bold cursor-pointer">✕</button>
                        ` : ''}
                    </div>
                </div>

                <!-- Dropdown Select -->
                <div>
                    <label class="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1.5">
                        Pilih Karyawan (${filteredEmployees.length} dari ${allEmployees.length} Karyawan):
                    </label>
                    <select 
                        id="admin-cal-employee-select" 
                        class="w-full bg-gray-900 border-2 border-orange-500/60 rounded-xl px-4 py-3 text-white font-bold text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer shadow-md"
                    >
                        ${filteredEmployees.length === 0 ? `
                            <option value="">Tidak ada karyawan sesuai filter / pencarian "${employeeSearchQuery}"</option>
                        ` : filteredEmployees.map(emp => `
                            <option value="${emp.employee_id}" ${currentEmployee && currentEmployee.employee_id === emp.employee_id ? 'selected' : ''}>
                                [${emp.employee_id}] ${emp.name} — ${emp.role || 'Staff'}
                            </option>
                        `).join('')}
                    </select>
                </div>
            </div>

            ${currentEmployee ? `
                <!-- Selected Employee Profile & Cutoff Rule Banner -->
                <div class="bg-gradient-to-r from-gray-800/95 via-gray-800 to-gray-850 border border-gray-700/80 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg">
                    <div class="flex items-center space-x-3.5">
                        <div class="w-12 h-12 rounded-2xl bg-gradient-to-tr from-orange-600 to-orange-400 flex items-center justify-center text-white font-black text-xl shadow-lg shadow-orange-500/30">
                            👤
                        </div>
                        <div>
                            <div class="flex items-center space-x-2">
                                <h3 class="text-lg sm:text-xl font-black text-white">${currentEmployee.name}</h3>
                                <span class="px-2.5 py-0.5 rounded-lg text-xs font-bold ${isMitra ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-blue-500/20 text-blue-300 border border-blue-500/40'}">
                                    ${currentEmployee.role || 'Staff'}
                                </span>
                            </div>
                            <p class="text-xs text-gray-300 mt-0.5">
                                ID Karyawan: <span class="font-mono font-bold text-white">${currentEmployee.employee_id}</span>
                            </p>
                        </div>
                    </div>
                    
                    <!-- Cutoff Badge -->
                    <div class="flex items-center space-x-2.5 bg-gray-900/90 border ${isMitra ? 'border-amber-500/50' : 'border-blue-500/50'} rounded-xl px-4 py-2.5 shadow-sm">
                        <span class="text-2xl">${isMitra ? '🛵' : '🚗'}</span>
                        <div>
                            <p class="text-[10px] uppercase font-bold text-gray-400">Aturan Jam Masuk (WIB)</p>
                            <p class="text-xs font-black ${isMitra ? 'text-amber-400' : 'text-blue-400'}">
                                Batas: ${cutoff.display} ${isMitra ? '(Khusus Rider Mitra)' : ''}
                            </p>
                        </div>
                    </div>
                </div>

                <!-- Monthly Personal Stats Cards ("sertkan juga card nya") -->
                <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                    
                    <!-- Card 1: Tepat Waktu (Hijau) -->
                    <div class="bg-gradient-to-br from-emerald-950/40 via-gray-800 to-gray-800/90 border-2 border-emerald-500/60 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-xs font-bold uppercase tracking-wider text-emerald-400">Tepat Waktu</span>
                            <span class="text-xl">🟢</span>
                        </div>
                        <div class="text-2xl sm:text-3xl font-black text-white">
                            ${stats.onTimeDays}
                            <span class="text-xs font-normal text-emerald-300 ml-1">Hari</span>
                        </div>
                        <p class="text-[11px] text-gray-400 mt-1">Absen ≤ ${cutoff.display}</p>
                        <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-emerald-500/10 rounded-full blur-xl pointer-events-none"></div>
                    </div>

                    <!-- Card 2: Terlambat (Merah) -->
                    <div class="bg-gradient-to-br from-rose-950/40 via-gray-800 to-gray-800/90 border-2 border-rose-500/60 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-xs font-bold uppercase tracking-wider text-rose-400">Terlambat</span>
                            <span class="text-xl">🔴</span>
                        </div>
                        <div class="text-2xl sm:text-3xl font-black text-white">
                            ${stats.lateDays}
                            <span class="text-xs font-normal text-rose-300 ml-1">Hari</span>
                        </div>
                        <p class="text-[11px] text-gray-400 mt-1">Absen > ${cutoff.display}</p>
                        <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-rose-500/10 rounded-full blur-xl pointer-events-none"></div>
                    </div>

                    <!-- Card 3: Tanpa Absen -->
                    <div class="bg-gradient-to-br from-gray-800 via-gray-800 to-gray-900 border border-gray-700 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-xs font-bold uppercase tracking-wider text-gray-300">Tanpa Absen</span>
                            <span class="text-xl">⚪</span>
                        </div>
                        <div class="text-2xl sm:text-3xl font-black text-white">
                            ${stats.absentDays}
                            <span class="text-xs font-normal text-gray-400 ml-1">Hari</span>
                        </div>
                        <p class="text-[11px] text-gray-400 mt-1">Libur / belum hadir</p>
                    </div>

                    <!-- Card 4: Total Hadir -->
                    <div class="bg-gradient-to-br from-orange-950/40 via-gray-800 to-gray-800/90 border border-orange-500/40 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                        <div class="flex items-center justify-between mb-1">
                            <span class="text-xs font-bold uppercase tracking-wider text-orange-400">Total Hadir</span>
                            <span class="text-xl">📊</span>
                        </div>
                        <div class="text-2xl sm:text-3xl font-black text-white">
                            ${stats.presentDays}
                            <span class="text-xs font-normal text-orange-300 ml-1">
                                (${stats.punctualityPercent}% Tepat)
                            </span>
                        </div>
                        <p class="text-[11px] text-gray-400 mt-1">Dari ${stats.totalDays} hari bulan ini</p>
                        <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-orange-500/10 rounded-full blur-xl pointer-events-none"></div>
                    </div>

                </div>

                <!-- Month Picker & Navigation -->
                <div class="bg-gray-800/90 border border-gray-700/80 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md">
                    <div class="flex items-center space-x-3">
                        <button id="admin-cal-prev-month" class="p-2.5 rounded-xl bg-gray-700/80 hover:bg-gray-600 text-white font-bold transition flex items-center justify-center hover:scale-105 active:scale-95 cursor-pointer" title="Bulan Sebelumnya">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 19l-7-7 7-7"/></svg>
                        </button>
                        
                        <div class="text-center min-w-[170px]">
                            <h3 class="text-xl font-black text-white tracking-wide">${monthName} ${currentYear}</h3>
                        </div>
                        
                        <button id="admin-cal-next-month" class="p-2.5 rounded-xl bg-gray-700/80 hover:bg-gray-600 text-white font-bold transition flex items-center justify-center hover:scale-105 active:scale-95 cursor-pointer" title="Bulan Berikutnya">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7"/></svg>
                        </button>
                        
                        <button id="admin-cal-today-btn" class="px-3.5 py-2 rounded-xl bg-blue-600/30 border border-blue-500/50 hover:bg-blue-600 text-blue-300 hover:text-white text-xs font-bold transition active:scale-95 cursor-pointer">
                            Bulan Ini
                        </button>
                    </div>
                    
                    <div class="text-right text-xs text-gray-400">
                        <span>Menampilkan kalender: <strong class="text-white">${currentEmployee.name}</strong> (${monthName} ${currentYear})</span>
                    </div>
                </div>

                <!-- Legend Section -->
                <div class="bg-gray-800/80 border border-gray-700/80 rounded-2xl p-3 sm:p-4 shadow-sm">
                    <div class="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                        <span class="font-bold uppercase tracking-wider text-gray-400">Keterangan Warna:</span>
                        <div class="flex flex-wrap items-center justify-center gap-2 sm:gap-4 font-semibold">
                            <div class="flex items-center space-x-2 bg-emerald-950/60 border border-emerald-500/80 rounded-xl px-3 py-1 text-emerald-300">
                                <span class="w-3 h-3 rounded-full bg-emerald-500"></span>
                                <span>Warna Hijau : Tepat Waktu (${isMitra ? '≤ 12:00 WIB' : '≤ 06:30 WIB | Rider Mitra ≤ 12:00 WIB'})</span>
                            </div>
                            <div class="flex items-center space-x-2 bg-rose-950/60 border border-rose-500/80 rounded-xl px-3 py-1 text-rose-300">
                                <span class="w-3 h-3 rounded-full bg-rose-500"></span>
                                <span>Warna Merah : Terlambat (${isMitra ? '> 12:00 WIB' : '> 06:30 WIB | Rider Mitra > 12:00 WIB'})</span>
                            </div>
                            <div class="flex items-center space-x-2 bg-gray-800/90 border border-gray-600 rounded-xl px-3 py-1 text-gray-300">
                                <span class="w-3 h-3 rounded-full bg-gray-500"></span>
                                <span>Warna Abu-abu : Tidak Ada Absensi / Libur</span>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Calendar Days Grid -->
                <div class="bg-gray-800/90 border border-gray-700/80 rounded-2xl p-3 sm:p-6 shadow-2xl backdrop-blur">
                    <div class="grid grid-cols-7 gap-1.5 sm:gap-3 mb-2 text-center">
                        ${DAY_NAMES_ID.map((name, idx) => `
                            <div class="py-2 text-xs sm:text-sm font-black tracking-wider uppercase ${idx >= 5 ? 'text-orange-400' : 'text-gray-300'}">
                                ${name.slice(0, 3)}
                            </div>
                        `).join('')}
                    </div>
                    
                    <div class="grid grid-cols-7 gap-1.5 sm:gap-3">
                        ${gridHtml}
                    </div>
                </div>
            ` : `
                <div class="p-12 text-center bg-gray-800/50 border border-gray-700 rounded-2xl">
                    <p class="text-base text-gray-400">Tidak ada karyawan yang dipilih atau cocok dengan filter.</p>
                </div>
            `}
            
        </div>
    `;
    
    // Bind Event Listeners
    container.querySelectorAll('.admin-role-pill').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedRoleFilter = btn.getAttribute('data-role');
            renderCalendar();
        });
    });
    
    const searchInput = document.getElementById('admin-cal-search-input');
    searchInput?.addEventListener('input', (e) => {
        employeeSearchQuery = e.target.value;
        renderCalendar();
        const input = document.getElementById('admin-cal-search-input');
        if (input) {
            input.focus();
            input.selectionStart = input.selectionEnd = input.value.length;
        }
    });
    
    document.getElementById('admin-cal-clear-search')?.addEventListener('click', () => {
        employeeSearchQuery = '';
        renderCalendar();
    });
    
    const selectEl = document.getElementById('admin-cal-employee-select');
    selectEl?.addEventListener('change', (e) => {
        const empId = e.target.value;
        if (!empId) return;
        const found = findEmployeeById(empId);
        if (found) {
            currentEmployee = found;
            sessionStorage.setItem('spx_admin_selected_employee', empId);
            renderCalendar();
        }
    });
    
    document.getElementById('admin-cal-prev-month')?.addEventListener('click', () => changeMonth(-1));
    document.getElementById('admin-cal-next-month')?.addEventListener('click', () => changeMonth(1));
    document.getElementById('admin-cal-today-btn')?.addEventListener('click', goToCurrentMonth);
    
    container.querySelectorAll('.cal-day-cell').forEach(cell => {
        cell.addEventListener('click', () => {
            const dateStr = cell.getAttribute('data-date');
            if (dateStr) openDayModal(dateStr);
        });
    });
}

/**
 * Change Month (increment / decrement)
 */
async function changeMonth(delta) {
    let newMonth = currentMonth + delta;
    let newYear = currentYear;
    
    if (newMonth < 1) {
        newMonth = 12;
        newYear--;
    } else if (newMonth > 12) {
        newMonth = 1;
        newYear++;
    }
    
    currentYear = newYear;
    currentMonth = newMonth;
    
    await fetchMonthRecords(currentYear, currentMonth);
    renderCalendar();
}

/**
 * Go to current month (WIB)
 */
async function goToCurrentMonth() {
    const now = getWIBDateParts();
    currentYear = now.year;
    currentMonth = now.month;
    await fetchMonthRecords(currentYear, currentMonth);
    renderCalendar();
}

/**
 * Set selected personal employee
 */
export function setEmployee(empId) {
    if (empId) {
        myEmployeeId = empId;
        localStorage.setItem(STORAGE_KEY_MY_EMP_ID, empId);
        currentEmployee = findEmployeeById(empId);
    } else {
        myEmployeeId = null;
        currentEmployee = null;
        localStorage.removeItem(STORAGE_KEY_MY_EMP_ID);
    }
    renderCalendar();
}

/**
 * Logout / Ganti ID Karyawan
 */
function logoutEmployee() {
    myEmployeeId = null;
    currentEmployee = null;
    localStorage.removeItem(STORAGE_KEY_MY_EMP_ID);
    renderCalendar();
}

/**
 * Open Day Detail Modal (Personal details only)
 */
export function openDayModal(dateStr) {
    currentModalDateStr = dateStr;
    const { byDate } = getPersonalProcessedData();
    const dayData = byDate[dateStr] || {};
    const log = dayData.record;
    const formattedDate = formatIndonesianDate(dateStr);
    
    const modalContainerId = (widgetMode === 'admin') ? 'admin-calendar-modal-container' : 'calendar-modal-container';
    const container = document.getElementById(modalContainerId) || document.getElementById('calendar-modal-container');
    if (!container || !currentEmployee) return;
    
    let modalBodyHtml = '';
    
    if (log) {
        const isLate = log.parsed.isLate;
        const currentRole = currentEmployee ? currentEmployee.role : null;
        const cutoff = getCutoffForRole(currentRole);
        const isMitra = isRiderMitraRole(currentRole);
        const diffDesc = calculateTimeDiffDescription(log.parsed.timeStr, currentRole);
        const photoUrl = log.photoUrl;
        
        modalBodyHtml = `
            <div class="space-y-4">
                <!-- Status Banner -->
                <div class="p-4 rounded-2xl border-2 ${isLate ? 'bg-rose-950/50 border-rose-500 text-rose-200' : 'bg-emerald-950/50 border-emerald-500 text-emerald-200'}">
                    <div class="flex items-center space-x-3">
                        <span class="text-3xl">${isLate ? '🔴' : '🟢'}</span>
                        <div>
                            <h4 class="text-lg font-black uppercase tracking-wide text-white">
                                ${isLate ? 'Hadir Terlambat' : 'Hadir Tepat Waktu'}
                            </h4>
                            <p class="text-xs font-semibold ${isLate ? 'text-rose-300' : 'text-emerald-300'}">
                                ${diffDesc} • Batas: ${cutoff.display}${isMitra ? ' (Rider Mitra)' : ''}
                            </p>
                        </div>
                    </div>
                </div>
                
                <!-- Details Card -->
                <div class="bg-gray-900/80 border border-gray-700/80 rounded-2xl p-4 space-y-2.5 text-sm">
                    <div class="flex justify-between py-1 border-b border-gray-800">
                        <span class="text-gray-400">Nama:</span>
                        <span class="font-bold text-white">${currentEmployee.name}</span>
                    </div>
                    <div class="flex justify-between py-1 border-b border-gray-800">
                        <span class="text-gray-400">ID / Role:</span>
                        <span class="font-medium text-gray-200">${currentEmployee.employee_id} (${currentEmployee.role || 'Staff'})</span>
                    </div>
                    <div class="flex justify-between py-1 border-b border-gray-800">
                        <span class="text-gray-400">Jam Masuk (WIB):</span>
                        <span class="font-black text-lg ${isLate ? 'text-rose-400' : 'text-emerald-400'}">
                            ${log.parsed.fullTime}
                        </span>
                    </div>
                    <div class="flex justify-between py-1">
                        <span class="text-gray-400">Status Clock:</span>
                        <span class="font-semibold text-blue-400 uppercase">${log.scan_type || 'IN'}</span>
                    </div>
                </div>
                
                <!-- Photo Proof -->
                ${photoUrl ? `
                    <div class="bg-gray-900/60 border border-gray-700/60 rounded-2xl p-3 text-center">
                        <p class="text-xs font-semibold text-gray-400 mb-2">Foto Bukti Scan Wajah:</p>
                        <div class="relative inline-block overflow-hidden rounded-xl border border-gray-700 max-h-56">
                            <img src="${photoUrl}" alt="Bukti Absensi" class="max-h-56 w-auto object-cover mx-auto" onerror="this.parentElement.innerHTML='<span class=\\'text-xs text-gray-500 py-4 block\\'>Foto bukti tidak dapat dimuat</span>'">
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    } else {
        modalBodyHtml = `
            <div class="p-6 text-center space-y-3 bg-gray-900/80 border border-gray-700 rounded-2xl">
                <span class="text-4xl block">⚪</span>
                <h4 class="text-lg font-bold text-gray-300">Tidak Ada Absensi</h4>
                <p class="text-xs text-gray-400">
                    Tidak ada rekaman kehadiran untuk <strong class="text-white">${currentEmployee.name}</strong> pada tanggal ini.
                </p>
            </div>
        `;
    }
    
    container.innerHTML = `
        <div id="cal-modal-backdrop" class="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
            <div class="bg-gray-800 border border-gray-700 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                
                <!-- Modal Header -->
                <div class="flex items-center justify-between px-5 py-4 border-b border-gray-700 bg-gray-850">
                    <div>
                        <h3 class="text-lg font-black text-white">${formattedDate}</h3>
                        <p class="text-xs text-orange-400 font-semibold">${widgetMode === 'admin' ? 'Detail Absensi Karyawan SPX Hub' : 'Riwayat Absensi Pribadi'}</p>
                    </div>
                    <button id="cal-modal-close" class="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-700 transition" title="Tutup">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
                    </button>
                </div>
                
                <!-- Modal Body -->
                <div class="p-5 overflow-y-auto flex-1">
                    ${modalBodyHtml}
                </div>
                
                <!-- Modal Footer -->
                <div class="px-5 py-3 border-t border-gray-700 bg-gray-900/90 flex justify-end">
                    <button id="cal-modal-close-btn" class="px-5 py-2.5 rounded-xl bg-gray-700 hover:bg-gray-600 text-white font-bold text-xs transition cursor-pointer">
                        Tutup
                    </button>
                </div>
                
            </div>
        </div>
    `;
    
    // Close handlers
    document.getElementById('cal-modal-close')?.addEventListener('click', closeDayModal);
    document.getElementById('cal-modal-close-btn')?.addEventListener('click', closeDayModal);
    document.getElementById('cal-modal-backdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'cal-modal-backdrop') closeDayModal();
    });
}

/**
 * Close Day Detail Modal
 */
export function closeDayModal() {
    const modalContainerId = (widgetMode === 'admin') ? 'admin-calendar-modal-container' : 'calendar-modal-container';
    const container = document.getElementById(modalContainerId) || document.getElementById('calendar-modal-container');
    if (container) container.innerHTML = '';
    currentModalDateStr = null;
}
