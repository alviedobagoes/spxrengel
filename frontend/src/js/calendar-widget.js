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
import { getAllEmployeesData, getAllUsers, getAttendanceRecords, getRosterByDateRange } from './api.js';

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
let monthlyRosterCache = new Map(); // key: 'YYYY-MM' -> roster entries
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
    const containerClass = isAdm ? 'w-full space-y-4' : 'max-w-7xl mx-auto p-2 sm:p-4 space-y-4';
    
    container.innerHTML = `
        <div class="${containerClass}">
            <div id="${loadingId}" class="hidden">
                <div class="h-1 w-full bg-gray-700 overflow-hidden rounded">
                    <div class="animate-pulse h-full bg-orange-500 w-1/2"></div>
                </div>
            </div>
            <div id="${contentId}" class="w-full"></div>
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
 * Fetch records and roster schedule for a given month
 */
async function fetchMonthRecords(year, month, forceRefresh = false) {
    const cacheKey = `${year}-${String(month).padStart(2, '0')}`;
    if (!forceRefresh && monthlyRecordsCache.has(cacheKey) && monthlyRosterCache.has(cacheKey)) {
        return monthlyRecordsCache.get(cacheKey);
    }
    
    showCalendarLoading(true);
    try {
        const lastDay = new Date(year, month, 0).getDate();
        const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
        const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        
        const [records, roster] = await Promise.all([
            getAttendanceRecords(startDate, endDate).catch(err => {
                errorLog(`Failed to fetch records for ${cacheKey}`, err);
                return [];
            }),
            getRosterByDateRange(startDate, endDate).catch(err => {
                console.warn(`Failed to fetch roster for ${cacheKey}`, err);
                return [];
            })
        ]);
        
        monthlyRecordsCache.set(cacheKey, records || []);
        monthlyRosterCache.set(cacheKey, roster || []);
        debugLog(`Calendar fetched ${records ? records.length : 0} records & ${roster ? roster.length : 0} roster entries for ${cacheKey}`);
        return records || [];
    } catch (error) {
        errorLog(`Failed to fetch records for ${cacheKey}`, error);
        return [];
    } finally {
        showCalendarLoading(false);
    }
}

/**
 * Group monthly roster entries by date and employee ID
 */
function getMonthlyRosterMap(cacheKey) {
    const rawRoster = monthlyRosterCache.get(cacheKey) || [];
    const rosterByDate = new Map();
    
    rawRoster.forEach(entry => {
        if (!entry || !entry.date) return;
        const dateStr = entry.date.split('T')[0];
        if (!rosterByDate.has(dateStr)) {
            rosterByDate.set(dateStr, new Map());
        }
        const dayMap = rosterByDate.get(dateStr);
        const empIdClean = String(entry.employee_id || '').trim().toLowerCase();
        if (empIdClean) {
            dayMap.set(empIdClean, entry);
        }
        if (entry.employee_name) {
            const nameClean = String(entry.employee_name).trim().toLowerCase();
            dayMap.set(`name:${nameClean}`, entry);
        }
    });
    return rosterByDate;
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
    
    // Monthly stats with Roster schedule sync
    const wibToday = getWIBDateParts();
    const rawRoster = monthlyRosterCache.get(cacheKey) || [];
    const myRosteredDates = new Set();
    rawRoster.forEach(r => {
        if (!r || !r.date) return;
        const empId = String(r.employee_id || '').trim().toLowerCase();
        const empName = String(r.employee_name || '').trim().toLowerCase();
        const myName = currentEmployee ? String(currentEmployee.name || '').trim().toLowerCase() : '';
        if (empId === myIdClean || (myName && empName === myName)) {
            myRosteredDates.add(r.date.split('T')[0]);
        }
    });

    let stats = {
        totalDays: daysInMonth,
        presentDays: 0,
        onTimeDays: 0,
        lateDays: 0,
        absentDays: 0,
        offDays: 0,
        punctualityPercent: 0
    };
    
    Object.values(byDate).forEach(dayObj => {
        const isRostered = myRosteredDates.has(dayObj.dateStr);
        dayObj.isRostered = isRostered;
        
        if (dayObj.record) {
            stats.presentDays++;
            if (dayObj.record.parsed.isLate) {
                stats.lateDays++;
            } else {
                stats.onTimeDays++;
            }
        } else {
            // Jika tidak ada di roster, dianggap OFF (Libur)
            if (!isRostered) {
                dayObj.isOff = true;
                dayObj.statusKey = 'OFF';
                stats.offDays++;
            } else {
                // Ada di roster tapi tidak hadir
                if (dayObj.dateStr < wibToday.dateStr) {
                    dayObj.isAbsent = true;
                    dayObj.statusKey = 'MANGKIR';
                    stats.absentDays++;
                } else if (dayObj.dateStr === wibToday.dateStr) {
                    dayObj.isPending = true;
                    dayObj.statusKey = 'PENDING';
                } else {
                    dayObj.isUpcoming = true;
                    dayObj.statusKey = 'UPCOMING';
                }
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
            if (dayData.isOff) {
                // ⚪ ABU-ABU: Jadwal Libur / OFF (Tidak ada di roster)
                cellClass = 'bg-gray-800/35 border border-gray-700/50 hover:border-gray-500 hover:bg-gray-800/60 text-gray-400';
                statusBadgeHtml = `
                    <div class="mt-2 text-center">
                        <span class="inline-block text-[10px] sm:text-xs text-gray-400 font-semibold">
                            ⚪ Libur / OFF
                        </span>
                    </div>
                `;
            } else if (dayData.isAbsent) {
                // ⚠️ KUNING/AMBER: Terjadwal di roster tapi mangkir
                cellClass = 'bg-amber-950/30 border border-amber-600/60 hover:border-amber-400 hover:bg-amber-900/40 text-amber-300';
                statusBadgeHtml = `
                    <div class="mt-2 text-center">
                        <span class="inline-block text-[10px] sm:text-xs text-amber-400 font-bold">
                            ⚠️ Tidak Hadir
                        </span>
                    </div>
                `;
            } else if (dayData.isPending) {
                // 🟡 PENDING: Hari ini belum absen
                cellClass = 'bg-yellow-950/30 border border-yellow-600/60 hover:border-yellow-400 hover:bg-yellow-900/40 text-yellow-300';
                statusBadgeHtml = `
                    <div class="mt-2 text-center">
                        <span class="inline-block text-[10px] sm:text-xs text-yellow-400 font-bold">
                            🟡 Belum Absen
                        </span>
                    </div>
                `;
            } else {
                // ⚪ NETRAL: Tidak ada absensi / Mendatang
                cellClass = 'bg-gray-800/35 border border-gray-700/50 hover:border-gray-500 hover:bg-gray-800/60 text-gray-400';
                statusBadgeHtml = `
                    <div class="mt-2 text-center">
                        <span class="inline-block text-[11px] sm:text-xs text-gray-500 font-medium italic">
                            ⚪ ${dayData.isUpcoming ? '📅 Terjadwal' : 'Tidak Ada Absensi'}
                        </span>
                    </div>
                `;
            }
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
 * Compute monthly attendance data aggregated for a role (or ALL employees)
 */
/**
 * Compute monthly attendance data aggregated for a role (or ALL employees)
 * Synchronized with Roster schedule:
 * - Employee NOT in roster on date -> considered OFF (Libur)
 * - Employee in roster + clocked in -> Hadir (Tepat / Terlambat)
 * - Employee in roster + NO clock in -> Mangkir / Belum Hadir
 */
function getAdminRoleDataForMonth(roleName = 'ALL') {
    const cacheKey = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
    const rawRecords = monthlyRecordsCache.get(cacheKey) || [];
    const rosterByDate = getMonthlyRosterMap(cacheKey);
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const wibToday = getWIBDateParts();
    
    // Filter employees by role
    let roleEmployees = allEmployees;
    if (roleName && roleName !== 'ALL') {
        roleEmployees = allEmployees.filter(e => 
            (e.role || '').trim().toLowerCase() === roleName.trim().toLowerCase()
        );
    }
    
    // Group records by dateStr and empId (earliest scan per employee per day)
    const recordsByDate = new Map();
    
    rawRecords.forEach(rec => {
        const empRole = rec.role || (allEmployees.find(e => e.employee_id === rec.employee_id)?.role);
        const parsed = parseTimestampWIB(rec.timestamp, empRole);
        if (!parsed) return;
        const dateStr = parsed.dateStr;
        
        if (!recordsByDate.has(dateStr)) {
            recordsByDate.set(dateStr, new Map());
        }
        
        const dayMap = recordsByDate.get(dateStr);
        const empIdClean = String(rec.employee_id || rec.user_id || '').trim().toLowerCase();
        if (!empIdClean) return;
        
        const existing = dayMap.get(empIdClean);
        if (!existing || rec.timestamp < existing.timestamp) {
            dayMap.set(empIdClean, {
                ...rec,
                parsed,
                photoUrl: getFullPhotoUrl(rec.capture_url || rec.photo_url)
            });
        }
    });
    
    // Compute day-by-day status for roleEmployees with Roster schedule sync
    const byDate = {};
    let totalMonthOnTime = 0;
    let totalMonthLate = 0;
    let totalMonthMangkir = 0;
    let totalMonthOff = 0;
    let totalMonthPresent = 0;
    
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayMap = recordsByDate.get(dateStr) || new Map();
        const dayRoster = rosterByDate.get(dateStr) || new Map();
        const isDayRostered = (dayRoster.size > 0);
        const isPastOrToday = (dateStr <= wibToday.dateStr);
        
        const onTimeEmployees = [];
        const lateEmployees = [];
        const mangkirEmployees = [];
        const offEmployees = [];
        
        roleEmployees.forEach(emp => {
            const empIdClean = String(emp.employee_id || emp.user_id || '').trim().toLowerCase();
            const nameClean = String(emp.name || '').trim().toLowerCase();
            const record = dayMap.get(empIdClean) || null;
            
            // Check roster schedule: by ID or fallback by name
            const rosterEntry = dayRoster.get(empIdClean) || dayRoster.get(`name:${nameClean}`) || null;
            const isScheduledInRoster = (rosterEntry !== null);
            
            if (record) {
                // Employee clocked in
                const parsed = parseTimestampWIB(record.timestamp, emp.role);
                const diffDesc = calculateTimeDiffDescription(parsed.timeStr, emp.role);
                const isWorkedOnOFF = isDayRostered && !isScheduledInRoster;
                
                const item = {
                    employee: emp,
                    record: {
                        ...record,
                        parsed,
                        diffDesc,
                        rosterEntry,
                        isScheduledInRoster,
                        isWorkedOnOFF
                    },
                    statusKey: parsed.isLate ? 'LATE' : 'ON_TIME'
                };
                
                if (parsed.isLate) {
                    lateEmployees.push(item);
                } else {
                    onTimeEmployees.push(item);
                }
            } else {
                // Employee did NOT clock in
                if (isScheduledInRoster) {
                    // Scheduled in roster but no clock-in
                    let statusKey = 'MANGKIR';
                    let statusLabel = 'Tidak Hadir';
                    if (dateStr === wibToday.dateStr) {
                        statusKey = 'PENDING';
                        statusLabel = 'Belum Absen';
                    } else if (dateStr > wibToday.dateStr) {
                        statusKey = 'UPCOMING';
                        statusLabel = 'Terjadwal';
                    }
                    
                    mangkirEmployees.push({
                        employee: emp,
                        record: null,
                        rosterEntry,
                        isScheduledInRoster: true,
                        statusKey,
                        statusLabel
                    });
                } else {
                    // NOT in roster on this date -> considered OFF (Libur)!
                    offEmployees.push({
                        employee: emp,
                        record: null,
                        rosterEntry: null,
                        isScheduledInRoster: false,
                        statusKey: 'OFF',
                        statusLabel: 'OFF (Libur)'
                    });
                }
            }
        });
        
        const totalPresent = onTimeEmployees.length + lateEmployees.length;
        
        byDate[dateStr] = {
            dateStr,
            dayNumber: day,
            onTimeEmployees,
            lateEmployees,
            mangkirEmployees,
            offEmployees,
            totalPresent,
            totalRoleEmployees: roleEmployees.length,
            dayRosterCount: dayRoster.size
        };
        
        if (isPastOrToday) {
            totalMonthOnTime += onTimeEmployees.length;
            totalMonthLate += lateEmployees.length;
            totalMonthMangkir += mangkirEmployees.filter(m => m.statusKey === 'MANGKIR' || m.statusKey === 'PENDING').length;
            totalMonthOff += offEmployees.length;
            totalMonthPresent += totalPresent;
        }
    }
    
    const punctualityPercent = totalMonthPresent > 0 
        ? Math.round((totalMonthOnTime / totalMonthPresent) * 100) 
        : 0;
        
    const stats = {
        totalDays: daysInMonth,
        onTimeCount: totalMonthOnTime,
        lateCount: totalMonthLate,
        mangkirCount: totalMonthMangkir,
        offCount: totalMonthOff,
        totalPresent: totalMonthPresent,
        punctualityPercent,
        totalEmployees: roleEmployees.length
    };
    
    return {
        byDate,
        stats,
        daysInMonth,
        roleEmployees
    };
}

/**
 * Build 7-day monthly grid HTML for Admin View (Full width, unified theme)
 */
function buildAdminCalendarGridHtml(byDate, daysInMonth, wibToday) {
    const firstDayDate = new Date(Date.UTC(currentYear, currentMonth - 1, 1, 12, 0, 0));
    const firstDayOfWeek = firstDayDate.getUTCDay();
    const startPadding = (firstDayOfWeek === 0) ? 6 : (firstDayOfWeek - 1);
    const prevMonthDays = new Date(currentYear, currentMonth - 1, 0).getDate();
    
    let gridHtml = '';
    
    // Leading padding days (previous month)
    for (let i = startPadding - 1; i >= 0; i--) {
        const dayNum = prevMonthDays - i;
        gridHtml += `
            <div class="min-h-[85px] sm:min-h-[95px] p-2 bg-gray-50 border border-gray-100 opacity-40 select-none">
                <span class="text-xs font-semibold text-gray-400">${dayNum}</span>
            </div>
        `;
    }
    
    // Current month days
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayData = byDate[dateStr] || {};
        const isToday = (dateStr === wibToday.dateStr);
        const onTimeCount = dayData.onTimeEmployees?.length || 0;
        const lateCount = dayData.lateEmployees?.length || 0;
        const mangkirCount = dayData.mangkirEmployees?.length || 0;
        const offCount = dayData.offEmployees?.length || 0;
        const totalPresent = dayData.totalPresent || 0;
        
        let cellBgClass = 'bg-white hover:bg-blue-50/60 border-gray-200';
        let statusBadgeHtml = '';
        
        if (totalPresent > 0 || mangkirCount > 0 || offCount > 0) {
            if (lateCount > 0) {
                cellBgClass = 'bg-rose-50/30 hover:bg-rose-50 border-rose-200';
            } else if (onTimeCount > 0) {
                cellBgClass = 'bg-emerald-50/30 hover:bg-emerald-50 border-emerald-200';
            } else if (mangkirCount > 0 && dateStr <= wibToday.dateStr) {
                cellBgClass = 'bg-amber-50/30 hover:bg-amber-50 border-amber-200';
            } else {
                cellBgClass = 'bg-white hover:bg-gray-50 border-gray-200';
            }
            
            statusBadgeHtml = `
                <div class="mt-1 flex flex-col gap-1 text-[11px]">
                    ${onTimeCount > 0 ? `
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            🟢 ${onTimeCount} Tepat
                        </span>
                    ` : ''}
                    ${lateCount > 0 ? `
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded font-bold bg-rose-100 text-rose-800 border border-rose-200">
                            🔴 ${lateCount} Terlambat
                        </span>
                    ` : ''}
                    ${mangkirCount > 0 && dateStr <= wibToday.dateStr ? `
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded font-bold ${dateStr === wibToday.dateStr ? 'bg-yellow-100 text-yellow-800 border border-yellow-200' : 'bg-amber-100 text-amber-800 border border-amber-200'}">
                            ${dateStr === wibToday.dateStr ? `🟡 ${mangkirCount} Belum` : `⚠️ ${mangkirCount} Mangkir`}
                        </span>
                    ` : ''}
                    ${offCount > 0 ? `
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded font-medium bg-gray-100 text-gray-600 border border-gray-200">
                            ⚪ ${offCount} Off
                        </span>
                    ` : ''}
                </div>
            `;
        } else {
            statusBadgeHtml = `
                <div class="mt-2 text-center">
                    <span class="text-[11px] text-gray-400 italic">⚪ Tidak Ada Jadwal</span>
                </div>
            `;
        }
        
        const todayBadge = isToday ? `
            <span class="px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-blue-600 text-white shadow-xs">
                Hari Ini
            </span>
        ` : '';
        
        gridHtml += `
            <div data-date="${dateStr}" class="admin-cal-day-cell cursor-pointer relative min-h-[85px] sm:min-h-[95px] p-2 bg-white rounded-lg border transition duration-150 transform hover:-translate-y-0.5 hover:shadow-md ${cellBgClass} ${isToday ? 'ring-2 ring-blue-500' : ''}">
                <div class="flex items-center justify-between">
                    <span class="text-sm font-bold ${isToday ? 'text-blue-600' : 'text-gray-800'}">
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
            <div class="min-h-[85px] sm:min-h-[95px] p-2 bg-gray-50 border border-gray-100 opacity-40 select-none">
                <span class="text-xs font-semibold text-gray-400">${day}</span>
            </div>
        `;
    }
    
    return gridHtml;
}

/**
 * Render Admin Calendar View (Full width, native dashboard theme)
 */
function renderAdminCalendarView(container) {
    const monthName = MONTH_NAMES_ID[currentMonth - 1];
    const availableRoles = getAvailableRoles();
    const wibToday = getWIBDateParts();
    
    // Process aggregate data for selected role
    const { byDate, stats, daysInMonth, roleEmployees } = getAdminRoleDataForMonth(selectedRoleFilter);
    const gridHtml = buildAdminCalendarGridHtml(byDate, daysInMonth, wibToday);
    
    const isMitraRole = (selectedRoleFilter.trim().toLowerCase() === 'rider mitra');
    const cutoffDisplay = isMitraRole ? '12:00 WIB' : '06:30 WIB';
    
    container.innerHTML = `
        <div class="w-full bg-white rounded-lg shadow p-4 sm:p-6 mb-6 border border-gray-200">
            
            <!-- Section Header & Month Navigator in 1 Row -->
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4 mb-5">
                <div>
                    <h3 class="text-lg sm:text-xl font-bold text-gray-800 flex items-center gap-2">
                        <span class="text-blue-600 text-2xl">📅</span> Kalender Absensi Karyawan
                    </h3>
                    <p class="text-xs text-gray-500 mt-1">
                        Tersinkronisasi dengan <strong>Roster Schedule</strong>. Karyawan yang tidak masuk jadwal roster otomatis dianggap <strong>OFF (Libur)</strong>. Klik tanggal untuk melihat rincian seluruh nama.
                    </p>
                </div>
                
                <!-- Month Navigator -->
                <div class="flex items-center space-x-2">
                    <button id="admin-cal-prev-month" class="p-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold transition flex items-center justify-center cursor-pointer border border-gray-300" title="Bulan Sebelumnya">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 19l-7-7 7-7"/></svg>
                    </button>
                    <span class="px-3 py-1.5 font-bold text-sm text-gray-800 bg-gray-50 rounded-lg border border-gray-200 min-w-[150px] text-center shadow-xs">
                        ${monthName} ${currentYear}
                    </span>
                    <button id="admin-cal-next-month" class="p-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold transition flex items-center justify-center cursor-pointer border border-gray-300" title="Bulan Berikutnya">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7"/></svg>
                    </button>
                    <button id="admin-cal-today-btn" class="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 hover:bg-blue-100 text-blue-700 text-xs font-bold transition cursor-pointer">
                        Bulan Ini
                    </button>
                </div>
            </div>

            <!-- Role Filter Pills Bar -->
            <div class="flex flex-wrap items-center gap-2 mb-5">
                <span class="text-xs font-bold text-gray-500 uppercase tracking-wider mr-1">Filter Kategori / Role:</span>
                <button 
                    type="button" 
                    data-role="ALL" 
                    class="admin-role-pill px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${selectedRoleFilter === 'ALL' ? 'bg-blue-600 text-white shadow-sm' : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-200'}"
                >
                    Semua Role (${allEmployees.length})
                </button>
                ${availableRoles.map(role => {
                    const count = allEmployees.filter(e => (e.role || '').toLowerCase() === role.toLowerCase()).length;
                    const isActive = (selectedRoleFilter.toLowerCase() === role.toLowerCase());
                    return `
                        <button 
                            type="button" 
                            data-role="${role}" 
                            class="admin-role-pill px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${isActive ? 'bg-blue-600 text-white shadow-sm' : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-200'}"
                        >
                            ${role} (${count})
                        </button>
                    `;
                }).join('')}
            </div>

            <!-- Active Category & Cutoff Banner -->
            <div class="bg-gray-50 border border-gray-200 rounded-lg p-3 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div class="flex items-center space-x-2">
                    <span class="font-bold text-gray-600">Kategori Aktif:</span>
                    <span class="font-extrabold text-blue-700 text-sm">${selectedRoleFilter === 'ALL' ? 'Semua Role' : selectedRoleFilter}</span>
                    <span class="text-gray-500">(${roleEmployees.length} Karyawan)</span>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                    <div class="flex items-center space-x-1.5 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-md">
                        <span class="text-gray-600 font-medium">Total Hadir:</span>
                        <span class="font-extrabold text-blue-700">${stats.totalPresent} Scan</span>
                        <span class="text-emerald-700 font-bold">(${stats.punctualityPercent}% Tepat)</span>
                    </div>
                    <div class="flex items-center space-x-1.5">
                        <span class="text-gray-500">Batas Jam Masuk:</span>
                        <span class="font-bold ${isMitraRole ? 'text-amber-800 bg-amber-100 border border-amber-300' : 'text-blue-800 bg-blue-100 border border-blue-300'} px-2.5 py-1 rounded-md">
                            ${isMitraRole ? '12:00 WIB (Khusus Rider Mitra)' : '06:30 WIB'}
                        </span>
                    </div>
                </div>
            </div>

            <!-- 4 Monthly Stats Cards ("sertkan juga card nya") -->
            <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                <!-- Card 1: Tepat Waktu -->
                <div class="bg-white rounded-lg border border-emerald-200 p-4 shadow-xs hover:shadow transition">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-emerald-700">Tepat Waktu</span>
                        <span class="text-xl">🟢</span>
                    </div>
                    <div class="text-2xl sm:text-3xl font-extrabold text-gray-900">
                        ${stats.onTimeCount}
                        <span class="text-xs font-normal text-emerald-700 ml-1">Scan</span>
                    </div>
                    <p class="text-[11px] text-gray-500 mt-1">Scan ≤ ${cutoffDisplay}</p>
                </div>

                <!-- Card 2: Terlambat -->
                <div class="bg-white rounded-lg border border-rose-200 p-4 shadow-xs hover:shadow transition">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-rose-700">Terlambat</span>
                        <span class="text-xl">🔴</span>
                    </div>
                    <div class="text-2xl sm:text-3xl font-extrabold text-gray-900">
                        ${stats.lateCount}
                        <span class="text-xs font-normal text-rose-700 ml-1">Scan</span>
                    </div>
                    <p class="text-[11px] text-gray-500 mt-1">Scan > ${cutoffDisplay}</p>
                </div>

                <!-- Card 3: Tidak Hadir / Mangkir (Terjadwal di Roster) -->
                <div class="bg-white rounded-lg border border-amber-200 p-4 shadow-xs hover:shadow transition">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-amber-700">Tidak Hadir (Roster)</span>
                        <span class="text-xl">⚠️</span>
                    </div>
                    <div class="text-2xl sm:text-3xl font-extrabold text-gray-900">
                        ${stats.mangkirCount}
                        <span class="text-xs font-normal text-amber-700 ml-1">Sesi</span>
                    </div>
                    <p class="text-[11px] text-gray-500 mt-1">Terjadwal di Roster tanpa scan</p>
                </div>

                <!-- Card 4: OFF (Libur) -->
                <div class="bg-white rounded-lg border border-gray-200 p-4 shadow-xs hover:shadow transition">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-xs font-bold uppercase tracking-wider text-gray-600">Jadwal OFF (Libur)</span>
                        <span class="text-xl">⚪</span>
                    </div>
                    <div class="text-2xl sm:text-3xl font-extrabold text-gray-900">
                        ${stats.offCount}
                        <span class="text-xs font-normal text-gray-500 ml-1">Sesi</span>
                    </div>
                    <p class="text-[11px] text-gray-500 mt-1">Di luar jadwal Roster</p>
                </div>
            </div>

            <!-- Legend & Instructions Bar -->
            <div class="flex flex-wrap items-center justify-between gap-3 text-xs bg-gray-50 border border-gray-200 rounded-lg p-2.5 mb-4">
                <span class="font-semibold text-gray-700 flex items-center gap-1.5">
                    <span>💡</span> Klik tanggal kalender di bawah untuk melihat rincian seluruh nama karyawan pada tanggal tersebut
                </span>
                <div class="flex items-center space-x-3 text-[11px] font-semibold">
                    <span class="inline-flex items-center text-emerald-700">🟢 Tepat Waktu</span>
                    <span class="inline-flex items-center text-rose-700">🔴 Terlambat</span>
                    <span class="inline-flex items-center text-amber-700">⚠️ Tidak Hadir (Roster)</span>
                    <span class="inline-flex items-center text-gray-500">⚪ OFF (Libur)</span>
                </div>
            </div>

            <!-- 7-Day Monthly Calendar Grid (Full Width) -->
            <div class="w-full border border-gray-200 rounded-lg overflow-hidden shadow-xs">
                <!-- Day of Week Headers -->
                <div class="grid grid-cols-7 bg-gray-100 text-center text-xs font-bold uppercase text-gray-700 py-2.5 border-b border-gray-200">
                    ${DAY_NAMES_ID.map((name, idx) => `
                        <div class="${idx >= 5 ? 'text-orange-600' : 'text-gray-700'}">
                            ${name.slice(0, 3)}
                        </div>
                    `).join('')}
                </div>
                
                <!-- Calendar Days Grid -->
                <div class="grid grid-cols-7 gap-1.5 sm:gap-2 p-2 bg-gray-50">
                    ${gridHtml}
                </div>
            </div>
            
        </div>
    `;
    
    // Bind Event Listeners
    container.querySelectorAll('.admin-role-pill').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedRoleFilter = btn.getAttribute('data-role');
            renderCalendar();
        });
    });
    
    document.getElementById('admin-cal-prev-month')?.addEventListener('click', () => changeMonth(-1));
    document.getElementById('admin-cal-next-month')?.addEventListener('click', () => changeMonth(1));
    document.getElementById('admin-cal-today-btn')?.addEventListener('click', goToCurrentMonth);
    
    // Clicking on ANY date cell opens the date roster modal
    container.querySelectorAll('.admin-cal-day-cell').forEach(cell => {
        cell.addEventListener('click', () => {
            const dateStr = cell.getAttribute('data-date');
            if (dateStr) openAdminDateRosterModal(dateStr, selectedRoleFilter);
        });
    });
}

/**
 * Open Date Roster Modal
 * Displays all employees belonging to the selected role on this specific date
 * Synchronized with Roster schedule:
 * - Green: Hadir tepat waktu
 * - Red: Hadir terlambat
 * - Amber: Mangkir / Belum absen (terjadwal di roster)
 * - Gray: OFF (tidak ada di roster)
 */
export function openAdminDateRosterModal(dateStr, roleFilter = 'ALL') {
    const formattedDate = formatIndonesianDate(dateStr);
    const { byDate, roleEmployees } = getAdminRoleDataForMonth(roleFilter);
    const wibToday = getWIBDateParts();
    const dayData = byDate[dateStr] || {
        onTimeEmployees: [],
        lateEmployees: [],
        mangkirEmployees: [],
        offEmployees: [],
        totalPresent: 0
    };
    
    const onTimeList = dayData.onTimeEmployees || [];
    const lateList = dayData.lateEmployees || [];
    const mangkirList = dayData.mangkirEmployees || [];
    const offList = dayData.offEmployees || [];
    const totalEmployees = roleEmployees.length;
    
    // Combine list with status tag
    const allItems = [
        ...onTimeList.map(item => ({ ...item, statusKey: 'ON_TIME' })),
        ...lateList.map(item => ({ ...item, statusKey: 'LATE' })),
        ...mangkirList.map(item => ({ ...item, statusKey: 'MANGKIR' })),
        ...offList.map(item => ({ ...item, statusKey: 'OFF' }))
    ];
    
    const isMitra = (roleFilter.trim().toLowerCase() === 'rider mitra');
    const cutoffDisplay = isMitra ? '12:00 WIB (Khusus Rider Mitra)' : '06:30 WIB';
    
    const modalContainer = document.getElementById('admin-calendar-modal-container') || document.getElementById('calendar-modal-container');
    if (!modalContainer) return;
    
    // Function to render table rows based on filter & search
    function renderRows(statusFilter = 'ALL', searchQuery = '') {
        let filtered = allItems;
        if (statusFilter !== 'ALL') {
            filtered = filtered.filter(it => it.statusKey === statusFilter);
        }
        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            filtered = filtered.filter(it => 
                (it.employee.name || '').toLowerCase().includes(q) ||
                String(it.employee.employee_id || '').toLowerCase().includes(q)
            );
        }
        
        if (filtered.length === 0) {
            return `
                <tr>
                    <td colspan="7" class="py-8 text-center text-gray-500 italic text-sm">
                        Tidak ada data karyawan yang cocok dengan kriteria filter.
                    </td>
                </tr>
            `;
        }
        
        return filtered.map((it, idx) => {
            const emp = it.employee;
            const rec = it.record;
            let statusBadge = '';
            let timeDisplay = '-';
            let diffDisplay = '-';
            let photoCell = '<span class="text-gray-400 italic text-[11px]">-</span>';
            
            if (it.statusKey === 'ON_TIME') {
                statusBadge = '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">🟢 Tepat Waktu</span>';
                timeDisplay = `<span class="font-bold text-emerald-700 text-sm">${rec.parsed.displayTime}</span>`;
                diffDisplay = rec.isWorkedOnOFF 
                    ? `<span class="text-emerald-600 text-xs">${rec.diffDesc}</span> <span class="text-indigo-600 font-semibold text-[10px] block sm:inline">(Masuk saat Libur/OFF)</span>`
                    : `<span class="text-emerald-600 text-xs">${rec.diffDesc}</span>`;
                if (rec.photoUrl) {
                    photoCell = `
                        <div class="relative group cursor-pointer inline-block" onclick="window.open('${rec.photoUrl}', '_blank')">
                            <img src="${rec.photoUrl}" alt="Foto Bukti" class="w-10 h-10 object-cover rounded-lg border border-gray-300 hover:scale-125 transition shadow-xs" onerror="this.parentElement.innerHTML='<span class=\\'text-gray-400 text-xs\\'>Error</span>'"/>
                        </div>
                    `;
                }
            } else if (it.statusKey === 'LATE') {
                statusBadge = '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">🔴 Terlambat</span>';
                timeDisplay = `<span class="font-bold text-rose-700 text-sm">${rec.parsed.displayTime}</span>`;
                diffDisplay = `<span class="text-rose-600 text-xs font-semibold">${rec.diffDesc}</span>`;
                if (rec.photoUrl) {
                    photoCell = `
                        <div class="relative group cursor-pointer inline-block" onclick="window.open('${rec.photoUrl}', '_blank')">
                            <img src="${rec.photoUrl}" alt="Foto Bukti" class="w-10 h-10 object-cover rounded-lg border border-gray-300 hover:scale-125 transition shadow-xs" onerror="this.parentElement.innerHTML='<span class=\\'text-gray-400 text-xs\\'>Error</span>'"/>
                        </div>
                    `;
                }
            } else if (it.statusKey === 'MANGKIR') {
                if (dateStr === wibToday.dateStr) {
                    statusBadge = '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-yellow-100 text-yellow-800 border border-yellow-300">🟡 Belum Absen</span>';
                    diffDisplay = '<span class="text-yellow-700 text-xs font-medium">Jadwal Roster Hari Ini (Belum Clock-in)</span>';
                } else if (dateStr < wibToday.dateStr) {
                    statusBadge = '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">⚠️ Tidak Hadir</span>';
                    diffDisplay = '<span class="text-amber-700 text-xs font-medium">Terjadwal di Roster (Mangkir)</span>';
                } else {
                    statusBadge = '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 border border-blue-200">📅 Terjadwal</span>';
                    diffDisplay = '<span class="text-blue-600 text-xs font-medium">Jadwal Roster Mendatang</span>';
                }
                timeDisplay = '<span class="text-gray-400">-</span>';
                photoCell = '<span class="text-gray-400 italic text-[11px]">-</span>';
            } else { // OFF
                statusBadge = '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-gray-100 text-gray-700 border border-gray-300">⚪ OFF (Libur)</span>';
                timeDisplay = '<span class="text-gray-400">-</span>';
                diffDisplay = '<span class="text-gray-500 italic text-xs">Tidak ada di Roster (Libur)</span>';
                photoCell = '<span class="text-gray-400 italic text-[11px]">-</span>';
            }
            
            return `
                <tr class="hover:bg-gray-50/80 transition">
                    <td class="py-2.5 px-3 text-gray-500 font-mono text-xs">${idx + 1}</td>
                    <td class="py-2.5 px-3">
                        <div class="font-bold text-gray-900 text-sm">${emp.name}</div>
                        <div class="text-[11px] text-gray-500 font-mono">ID: ${emp.employee_id}</div>
                    </td>
                    <td class="py-2.5 px-3">
                        <span class="px-2 py-0.5 rounded text-xs font-semibold ${isRiderMitraRole(emp.role) ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}">
                            ${emp.role || 'Staff'}
                        </span>
                    </td>
                    <td class="py-2.5 px-3 font-mono">${timeDisplay}</td>
                    <td class="py-2.5 px-3">${statusBadge}</td>
                    <td class="py-2.5 px-3 text-xs">${diffDisplay}</td>
                    <td class="py-2.5 px-3 text-center">${photoCell}</td>
                </tr>
            `;
        }).join('');
    }
    
    modalContainer.innerHTML = `
        <div id="admin-date-modal-backdrop" class="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
            <div class="bg-white rounded-2xl border border-gray-200 w-full max-w-6xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                
                <!-- Modal Header -->
                <div class="flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-gray-50">
                    <div>
                        <div class="flex items-center space-x-2">
                            <span class="px-2.5 py-0.5 rounded-md text-xs font-bold ${isMitra ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-blue-100 text-blue-800 border border-blue-300'}">
                                ${roleFilter === 'ALL' ? 'Semua Role' : roleFilter}
                            </span>
                            <span class="text-xs text-gray-500">Batas Masuk: <strong class="text-gray-800">${cutoffDisplay}</strong></span>
                        </div>
                        <h3 class="text-xl font-bold text-gray-800 mt-1">
                            Daftar Kehadiran & Roster: ${roleFilter === 'ALL' ? 'Seluruh Karyawan' : roleFilter}
                        </h3>
                        <p class="text-xs text-blue-600 font-semibold mt-0.5">${formattedDate}</p>
                    </div>
                    <button id="admin-date-modal-close" class="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition cursor-pointer" title="Tutup">
                        <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
                    </button>
                </div>
                
                <!-- Summary Filter Tabs & Search -->
                <div class="p-4 border-b border-gray-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
                        <button data-status="ALL" class="modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-blue-600 text-white shadow-xs">
                            Semua (${allItems.length})
                        </button>
                        <button data-status="ON_TIME" class="modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100">
                            🟢 Tepat Waktu (${onTimeList.length})
                        </button>
                        <button data-status="LATE" class="modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100">
                            🔴 Terlambat (${lateList.length})
                        </button>
                        <button data-status="MANGKIR" class="modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100">
                            ⚠️ Tidak Hadir (${mangkirList.length})
                        </button>
                        <button data-status="OFF" class="modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200">
                            ⚪ OFF / Libur (${offList.length})
                        </button>
                    </div>
                    
                    <div class="relative min-w-[220px]">
                        <input 
                            type="text" 
                            id="modal-emp-search-input" 
                            placeholder="🔍 Cari nama atau ID..." 
                            class="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                        />
                    </div>
                </div>
                
                <!-- Table of Employees -->
                <div class="overflow-y-auto flex-1 p-4">
                    <div class="border border-gray-200 rounded-lg overflow-hidden shadow-xs">
                        <table class="w-full text-left text-xs text-gray-700">
                            <thead class="bg-gray-100 text-gray-600 uppercase text-[11px] font-bold border-b border-gray-200 sticky top-0">
                                <tr>
                                    <th class="py-2.5 px-3">#</th>
                                    <th class="py-2.5 px-3">Nama Karyawan</th>
                                    <th class="py-2.5 px-3">Role</th>
                                    <th class="py-2.5 px-3">Jam Masuk (WIB)</th>
                                    <th class="py-2.5 px-3">Status Roster & Kehadiran</th>
                                    <th class="py-2.5 px-3">Keterangan</th>
                                    <th class="py-2.5 px-3 text-center">Foto Bukti</th>
                                </tr>
                            </thead>
                            <tbody id="modal-emp-table-body" class="divide-y divide-gray-200 bg-white">
                                ${renderRows('ALL', '')}
                            </tbody>
                        </table>
                    </div>
                </div>
                
                <!-- Modal Footer -->
                <div class="px-6 py-3 border-t border-gray-200 bg-gray-50 flex justify-between items-center text-xs text-gray-500">
                    <span>💡 Karyawan yang tidak terdaftar pada Roster schedule tanggal ini otomatis berstatus OFF (Libur).</span>
                    <button id="admin-date-modal-close-btn" class="px-5 py-2 bg-gray-700 hover:bg-gray-800 text-white rounded-lg font-bold transition cursor-pointer">
                        Tutup
                    </button>
                </div>
                
            </div>
        </div>
    `;
    
    // Tab filtering inside modal
    let activeStatusFilter = 'ALL';
    let activeSearchQuery = '';
    
    const tbody = document.getElementById('modal-emp-table-body');
    const searchInput = document.getElementById('modal-emp-search-input');
    
    modalContainer.querySelectorAll('.modal-status-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            activeStatusFilter = tab.getAttribute('data-status');
            modalContainer.querySelectorAll('.modal-status-tab').forEach(t => {
                t.className = 'modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200';
            });
            tab.className = 'modal-status-tab px-3 py-1.5 rounded-lg font-bold transition cursor-pointer bg-blue-600 text-white shadow-xs';
            if (tbody) tbody.innerHTML = renderRows(activeStatusFilter, activeSearchQuery);
        });
    });
    
    searchInput?.addEventListener('input', (e) => {
        activeSearchQuery = e.target.value.trim();
        if (tbody) tbody.innerHTML = renderRows(activeStatusFilter, activeSearchQuery);
    });
    
    // Close handlers
    document.getElementById('admin-date-modal-close')?.addEventListener('click', closeAdminDateModal);
    document.getElementById('admin-date-modal-close-btn')?.addEventListener('click', closeAdminDateModal);
    document.getElementById('admin-date-modal-backdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'admin-date-modal-backdrop') closeAdminDateModal();
    });
}

/**
 * Close Admin Date Roster Modal
 */
export function closeAdminDateModal() {
    const modalContainer = document.getElementById('admin-calendar-modal-container') || document.getElementById('calendar-modal-container');
    if (modalContainer) modalContainer.innerHTML = '';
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
        if (dayData.isOff) {
            modalBodyHtml = `
                <div class="p-6 text-center space-y-3 bg-gray-900/80 border border-gray-700 rounded-2xl">
                    <span class="text-4xl block">⚪</span>
                    <h4 class="text-lg font-bold text-gray-300">Jadwal Libur (OFF)</h4>
                    <p class="text-xs text-gray-400">
                        <strong class="text-white">${currentEmployee.name}</strong> tidak masuk ke dalam jadwal Roster pada tanggal ini (Jadwal Libur / OFF).
                    </p>
                </div>
            `;
        } else if (dayData.isAbsent) {
            modalBodyHtml = `
                <div class="p-6 text-center space-y-3 bg-amber-950/40 border border-amber-600/50 rounded-2xl">
                    <span class="text-4xl block">⚠️</span>
                    <h4 class="text-lg font-bold text-amber-300">Tidak Hadir (Mangkir)</h4>
                    <p class="text-xs text-amber-200/80">
                        <strong class="text-white">${currentEmployee.name}</strong> terjadwal di Roster pada tanggal ini, namun tidak ditemukan rekaman scan absensi.
                    </p>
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
