/**
 * SPX Soko Hub - Attendance Calendar Widget
 * Displays calendar with color-coded attendance:
 * - Green (Hijau): Clocked in <= 06:30 WIB (Tepat Waktu)
 * - Red (Merah): Clocked in > 06:30 WIB (Terlambat)
 * - Gray (Abu-abu): No attendance (Tidak Ada Absensi)
 */

import { API_CONFIG, debugLog, errorLog } from './config.js';
import { getAllEmployeesData, getAllUsers, getAttendanceRecords } from './api.js';

// Cutoff time in WIB
const CUTOFF_TIME_STRING = '06:30:00'; // 06:30:00 WIB
const CUTOFF_DISPLAY = '06:30 WIB';

// Indonesian Month Names
const MONTH_NAMES_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

// Indonesian Day Names (Monday first)
const DAY_NAMES_ID = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

// State
let currentYear = 2026;
let currentMonth = 11; // 1-12
let selectedEmployeeId = 'all'; // 'all' or employee_id
let allEmployees = [];
let monthlyRecordsCache = new Map(); // key: 'YYYY-MM' -> records
let isLoading = false;
let currentModalDateStr = null;
let currentModalTab = 'all'; // 'all' | 'on_time' | 'late' | 'absent'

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
function parseTimestampWIB(isoTimestamp) {
    if (!isoTimestamp) return null;
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return null;
    
    const { dateStr, timeStr, hour, minute, second } = getWIBDateParts(d);
    const isLate = timeStr > CUTOFF_TIME_STRING;
    const displayTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} WIB`;
    const fullTime = `${timeStr} WIB`;
    
    return {
        dateStr,
        timeStr,
        displayTime,
        fullTime,
        isLate,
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
    
    // Day of week in WIB
    const dayOfWeek = (dateObj.getUTCDay() + 6) % 7; // 0 = Senin, 6 = Minggu
    const dayName = DAY_NAMES_ID[dayOfWeek];
    const monthName = MONTH_NAMES_ID[m - 1];
    
    return `${dayName}, ${d} ${monthName} ${y}`;
}

/**
 * Calculate difference in minutes from 06:30 WIB
 */
function calculateTimeDiffDescription(timeStr) {
    if (!timeStr) return '';
    const [h, m, s] = timeStr.split(':').map(Number);
    const totalSeconds = h * 3600 + m * 60 + s;
    const cutoffSeconds = 6 * 3600 + 30 * 60; // 06:30:00 = 23400
    
    const diff = totalSeconds - cutoffSeconds;
    if (diff === 0) return 'Tepat jam 06:30:00 WIB';
    
    const absDiff = Math.abs(diff);
    const diffMins = Math.floor(absDiff / 60);
    const diffSecs = absDiff % 60;
    
    let text = '';
    if (diffMins > 0) text += `${diffMins} menit `;
    if (diffSecs > 0) text += `${diffSecs} detik `;
    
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
 * Initialize Calendar Widget
 */
export async function initCalendarWidget() {
    const container = document.getElementById('calendar-widget-container');
    if (!container) {
        errorLog('calendar-widget-container not found');
        return;
    }
    
    // Set initial date to today (WIB)
    const wibNow = getWIBDateParts();
    currentYear = wibNow.year;
    currentMonth = wibNow.month;
    
    // Restore saved employee from localStorage if exists
    const savedEmp = localStorage.getItem('spx_calendar_selected_employee');
    if (savedEmp) {
        selectedEmployeeId = savedEmp;
    }
    
    // Render initial skeleton layout
    renderCalendarSkeleton(container);
    
    // Load employees list & attendance records in parallel
    await Promise.all([
        loadEmployees(),
        fetchMonthRecords(currentYear, currentMonth)
    ]);
    
    // Render complete calendar
    renderCalendar();
}

/**
 * Render skeleton loading state
 */
function renderCalendarSkeleton(container) {
    container.innerHTML = `
        <div class="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
            <!-- Loading indicator -->
            <div id="calendar-loading-bar" class="hidden">
                <div class="h-1 w-full bg-gray-700 overflow-hidden rounded">
                    <div class="animate-pulse h-full bg-orange-500 w-1/2"></div>
                </div>
            </div>
            
            <div id="calendar-header-section"></div>
            <div id="calendar-legend-section"></div>
            <div id="calendar-stats-section"></div>
            <div id="calendar-grid-section"></div>
            <div id="calendar-modal-container"></div>
        </div>
    `;
}

/**
 * Load list of employees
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
        
        // Sort employees alphabetically by name
        allEmployees = (employees || []).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        debugLog(`Calendar loaded ${allEmployees.length} employees`);
    } catch (err) {
        errorLog('Failed to load employees for calendar', err);
        allEmployees = [];
    }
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
    const bar = document.getElementById('calendar-loading-bar');
    if (bar) {
        if (show) bar.classList.remove('hidden');
        else bar.classList.add('hidden');
    }
}

/**
 * Process attendance logs for current month view
 */
function getProcessedData() {
    const cacheKey = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
    const rawRecords = monthlyRecordsCache.get(cacheKey) || [];
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    
    // Group all parsed records by date and employee
    // Structure: byDate[dateStr] = { records: [], byEmployee: { empId: earliestRecord } }
    const byDate = {};
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        byDate[dateStr] = {
            dateStr,
            dayNumber: day,
            records: [],
            byEmployee: {},
            totalPresent: 0,
            totalOnTime: 0,
            totalLate: 0
        };
    }
    
    rawRecords.forEach(rec => {
        const parsed = parseTimestampWIB(rec.timestamp);
        if (!parsed) return;
        
        const dateStr = parsed.dateStr;
        if (!byDate[dateStr]) return; // Record outside this month
        
        const empId = rec.employee_id || rec.user_id;
        const entry = {
            ...rec,
            parsed,
            photoUrl: getFullPhotoUrl(rec.capture_url || rec.photo_url)
        };
        
        byDate[dateStr].records.push(entry);
        
        // Keep earliest scan of the day for each employee
        if (!byDate[dateStr].byEmployee[empId] || entry.timestamp < byDate[dateStr].byEmployee[empId].timestamp) {
            byDate[dateStr].byEmployee[empId] = entry;
        }
    });
    
    // Compute summary per day for "Semua Karyawan"
    Object.values(byDate).forEach(dayObj => {
        const uniqueEmployees = Object.values(dayObj.byEmployee);
        dayObj.totalPresent = uniqueEmployees.length;
        dayObj.totalOnTime = uniqueEmployees.filter(e => !e.parsed.isLate).length;
        dayObj.totalLate = uniqueEmployees.filter(e => e.parsed.isLate).length;
    });
    
    // Calculate Monthly Stats
    let stats = {
        totalDays: daysInMonth,
        presentDays: 0,
        onTimeDays: 0,
        lateDays: 0,
        absentDays: 0,
        punctualityPercent: 0,
        totalAttendanceAll: 0,
        totalOnTimeAll: 0,
        totalLateAll: 0
    };
    
    const wibToday = getWIBDateParts();
    
    if (selectedEmployeeId !== 'all') {
        // Individual Employee Stats
        Object.values(byDate).forEach(dayObj => {
            const empLog = dayObj.byEmployee[selectedEmployeeId];
            if (empLog) {
                stats.presentDays++;
                if (empLog.parsed.isLate) {
                    stats.lateDays++;
                } else {
                    stats.onTimeDays++;
                }
            } else {
                // If the day is past or today, count as absent
                if (dayObj.dateStr <= wibToday.dateStr) {
                    stats.absentDays++;
                }
            }
        });
        
        stats.punctualityPercent = stats.presentDays > 0 
            ? Math.round((stats.onTimeDays / stats.presentDays) * 100) 
            : 0;
    } else {
        // Hub / Semua Karyawan Stats
        Object.values(byDate).forEach(dayObj => {
            stats.totalAttendanceAll += dayObj.totalPresent;
            stats.totalOnTimeAll += dayObj.totalOnTime;
            stats.totalLateAll += dayObj.totalLate;
        });
        
        stats.punctualityPercent = stats.totalAttendanceAll > 0 
            ? Math.round((stats.totalOnTimeAll / stats.totalAttendanceAll) * 100) 
            : 0;
    }
    
    return { byDate, stats, daysInMonth };
}

/**
 * Render the full Calendar UI
 */
export function renderCalendar() {
    renderHeaderSection();
    renderLegendSection();
    renderStatsSection();
    renderGridSection();
}

/**
 * 1. Render Header Section (Month Picker & Employee Selector)
 */
function renderHeaderSection() {
    const el = document.getElementById('calendar-header-section');
    if (!el) return;
    
    const monthName = MONTH_NAMES_ID[currentMonth - 1];
    const selectedEmp = allEmployees.find(e => e.employee_id === selectedEmployeeId || e.user_id === selectedEmployeeId);
    
    el.innerHTML = `
        <div class="bg-gray-800/90 border border-gray-700/80 rounded-2xl p-4 sm:p-6 shadow-xl backdrop-blur">
            <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                
                <!-- Month Navigator -->
                <div class="flex items-center space-x-3">
                    <button id="cal-prev-month" class="p-2.5 rounded-xl bg-gray-700/80 hover:bg-gray-600 text-white font-bold transition flex items-center justify-center hover:scale-105 active:scale-95" title="Bulan Sebelumnya">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 19l-7-7 7-7"/></svg>
                    </button>
                    
                    <div class="text-center min-w-[190px]">
                        <h2 class="text-2xl font-black text-white tracking-wide">${monthName} ${currentYear}</h2>
                        <p class="text-xs text-orange-400 font-semibold tracking-wider uppercase">Batas Tepat Waktu: ${CUTOFF_DISPLAY}</p>
                    </div>
                    
                    <button id="cal-next-month" class="p-2.5 rounded-xl bg-gray-700/80 hover:bg-gray-600 text-white font-bold transition flex items-center justify-center hover:scale-105 active:scale-95" title="Bulan Berikutnya">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7"/></svg>
                    </button>
                    
                    <button id="cal-today-btn" class="px-3.5 py-2 rounded-xl bg-blue-600/30 border border-blue-500/50 hover:bg-blue-600 text-blue-300 hover:text-white text-xs font-bold transition active:scale-95">
                        Bulan Ini
                    </button>
                    
                    <button id="cal-refresh-btn" class="p-2 rounded-xl bg-gray-700/50 hover:bg-gray-600 text-gray-300 hover:text-white transition" title="Refresh Data">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                    </button>
                </div>
                
                <!-- Employee Selector & Search -->
                <div class="flex-1 max-w-xl">
                    <label class="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                        <span>Pilih Karyawan / Tampilan:</span>
                        ${selectedEmployeeId !== 'all' ? `
                            <button id="cal-reset-employee" class="text-orange-400 hover:text-orange-300 font-bold normal-case text-xs underline">
                                Tampilkan Semua Karyawan
                            </button>
                        ` : ''}
                    </label>
                    
                    <div class="relative">
                        <div class="flex flex-col sm:flex-row gap-2">
                            <!-- Dropdown select -->
                            <div class="relative flex-1">
                                <select id="cal-employee-select" class="w-full appearance-none bg-gray-900 border border-gray-600 rounded-xl px-4 py-2.5 pr-10 text-white font-medium text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer">
                                    <option value="all" ${selectedEmployeeId === 'all' ? 'selected' : ''}>
                                        👥 Semua Karyawan (Ringkasan Hub Soko)
                                    </option>
                                    ${allEmployees.map(emp => `
                                        <option value="${emp.employee_id}" ${selectedEmployeeId === emp.employee_id ? 'selected' : ''}>
                                            ${emp.name} (${emp.employee_id}) - ${emp.role || 'Staff'}
                                        </option>
                                    `).join('')}
                                </select>
                                <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-gray-400">
                                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/></svg>
                                </div>
                            </div>
                        </div>
                    </div>
                    
                    ${selectedEmp ? `
                        <div class="mt-2 flex items-center space-x-2 text-xs text-orange-200 bg-orange-950/40 border border-orange-500/30 rounded-lg px-3 py-1.5">
                            <span class="w-2 h-2 rounded-full bg-orange-500"></span>
                            <span class="font-bold text-white">${selectedEmp.name}</span>
                            <span class="text-gray-400">• ID: ${selectedEmp.employee_id}</span>
                            <span class="text-orange-300">• ${selectedEmp.role || 'Employee'}</span>
                        </div>
                    ` : ''}
                </div>
                
            </div>
        </div>
    `;
    
    // Bind Event Listeners
    document.getElementById('cal-prev-month')?.addEventListener('click', () => changeMonth(-1));
    document.getElementById('cal-next-month')?.addEventListener('click', () => changeMonth(1));
    document.getElementById('cal-today-btn')?.addEventListener('click', goToCurrentMonth);
    document.getElementById('cal-refresh-btn')?.addEventListener('click', () => refreshCurrentMonth());
    
    document.getElementById('cal-employee-select')?.addEventListener('change', (e) => {
        setEmployee(e.target.value);
    });
    
    document.getElementById('cal-reset-employee')?.addEventListener('click', () => {
        setEmployee('all');
    });
}

/**
 * 2. Render Legend Section (Explicitly adhering to user requirements)
 */
function renderLegendSection() {
    const el = document.getElementById('calendar-legend-section');
    if (!el) return;
    
    el.innerHTML = `
        <div class="bg-gray-800/80 border border-gray-700/80 rounded-2xl p-4 shadow-lg backdrop-blur">
            <div class="flex flex-col sm:flex-row items-center justify-between gap-3 text-sm">
                <div class="flex items-center space-x-2">
                    <span class="text-xs font-bold uppercase tracking-wider text-gray-400">Keterangan Warna:</span>
                </div>
                <div class="flex flex-wrap items-center justify-center gap-3 sm:gap-4 text-xs font-semibold">
                    <!-- Hijau -->
                    <div class="flex items-center space-x-2 bg-emerald-950/60 border border-emerald-500/80 rounded-xl px-3 py-1.5 text-emerald-300 shadow-sm">
                        <span class="w-3.5 h-3.5 rounded-full bg-emerald-500 shadow-md shadow-emerald-500/50"></span>
                        <span>Warna Hijau : Absen ≤ 06:30 WIB (Tepat Waktu)</span>
                    </div>
                    
                    <!-- Merah -->
                    <div class="flex items-center space-x-2 bg-rose-950/60 border border-rose-500/80 rounded-xl px-3 py-1.5 text-rose-300 shadow-sm">
                        <span class="w-3.5 h-3.5 rounded-full bg-rose-500 shadow-md shadow-rose-500/50"></span>
                        <span>Warna Merah : Absen > 06:30 WIB (Terlambat)</span>
                    </div>
                    
                    <!-- Abu-abu -->
                    <div class="flex items-center space-x-2 bg-gray-800/90 border border-gray-600 rounded-xl px-3 py-1.5 text-gray-300 shadow-sm">
                        <span class="w-3.5 h-3.5 rounded-full bg-gray-500"></span>
                        <span>Warna Abu-abu : Tidak Ada Absensi / Libur</span>
                    </div>
                </div>
            </div>
        </div>
    `;
}

/**
 * 3. Render Monthly Stats Summary Section
 */
function renderStatsSection() {
    const el = document.getElementById('calendar-stats-section');
    if (!el) return;
    
    const { stats } = getProcessedData();
    const isSingle = selectedEmployeeId !== 'all';
    
    el.innerHTML = `
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            
            <!-- Card 1: Tepat Waktu (Hijau) -->
            <div class="bg-gradient-to-br from-emerald-950/40 via-gray-800 to-gray-800/90 border-2 border-emerald-500/60 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                <div class="flex items-center justify-between mb-1">
                    <span class="text-xs font-bold uppercase tracking-wider text-emerald-400">Tepat Waktu</span>
                    <span class="text-xl">🟢</span>
                </div>
                <div class="text-3xl font-black text-white">
                    ${isSingle ? stats.onTimeDays : stats.totalOnTimeAll}
                    <span class="text-xs font-normal text-emerald-300 ml-1">${isSingle ? 'Hari' : 'Scan'}</span>
                </div>
                <p class="text-[11px] text-gray-400 mt-1">Absen ≤ 06:30 WIB</p>
                <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-emerald-500/10 rounded-full blur-xl pointer-events-none"></div>
            </div>

            <!-- Card 2: Terlambat (Merah) -->
            <div class="bg-gradient-to-br from-rose-950/40 via-gray-800 to-gray-800/90 border-2 border-rose-500/60 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                <div class="flex items-center justify-between mb-1">
                    <span class="text-xs font-bold uppercase tracking-wider text-rose-400">Terlambat</span>
                    <span class="text-xl">🔴</span>
                </div>
                <div class="text-3xl font-black text-white">
                    ${isSingle ? stats.lateDays : stats.totalLateAll}
                    <span class="text-xs font-normal text-rose-300 ml-1">${isSingle ? 'Hari' : 'Scan'}</span>
                </div>
                <p class="text-[11px] text-gray-400 mt-1">Absen > 06:30 WIB</p>
                <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-rose-500/10 rounded-full blur-xl pointer-events-none"></div>
            </div>

            <!-- Card 3: Tanpa Absen / Total Karyawan -->
            <div class="bg-gradient-to-br from-gray-800 via-gray-800 to-gray-900 border border-gray-700 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                <div class="flex items-center justify-between mb-1">
                    <span class="text-xs font-bold uppercase tracking-wider text-gray-300">
                        ${isSingle ? 'Tanpa Absen' : 'Total Karyawan'}
                    </span>
                    <span class="text-xl">${isSingle ? '⚪' : '👥'}</span>
                </div>
                <div class="text-3xl font-black text-white">
                    ${isSingle ? stats.absentDays : allEmployees.length}
                    <span class="text-xs font-normal text-gray-400 ml-1">${isSingle ? 'Hari' : 'Orang'}</span>
                </div>
                <p class="text-[11px] text-gray-400 mt-1">
                    ${isSingle ? 'Tidak ada data absensi' : 'Terdaftar di SPX Soko'}
                </p>
            </div>

            <!-- Card 4: Total Kehadiran / Ketepatan -->
            <div class="bg-gradient-to-br from-orange-950/40 via-gray-800 to-gray-800/90 border border-orange-500/40 rounded-2xl p-4 shadow-lg relative overflow-hidden">
                <div class="flex items-center justify-between mb-1">
                    <span class="text-xs font-bold uppercase tracking-wider text-orange-400">
                        ${isSingle ? 'Total Hadir' : 'Persentase Tepat'}
                    </span>
                    <span class="text-xl">📊</span>
                </div>
                <div class="text-3xl font-black text-white">
                    ${isSingle ? stats.presentDays : stats.punctualityPercent + '%'}
                    <span class="text-xs font-normal text-orange-300 ml-1">
                        ${isSingle ? `(${stats.punctualityPercent}% Tepat)` : 'Tepat Waktu'}
                    </span>
                </div>
                <p class="text-[11px] text-gray-400 mt-1">
                    ${isSingle ? `Dari total ${stats.totalDays} hari bulan ini` : `${stats.totalAttendanceAll} total absensi bulan ini`}
                </p>
                <div class="absolute -right-4 -bottom-4 w-16 h-16 bg-orange-500/10 rounded-full blur-xl pointer-events-none"></div>
            </div>

        </div>
    `;
}

/**
 * 4. Render Calendar Grid Section
 */
function renderGridSection() {
    const el = document.getElementById('calendar-grid-section');
    if (!el) return;
    
    const { byDate, daysInMonth } = getProcessedData();
    const isSingle = selectedEmployeeId !== 'all';
    const wibToday = getWIBDateParts();
    
    // First day of month (Monday-first alignment)
    const firstDayDate = new Date(Date.UTC(currentYear, currentMonth - 1, 1, 12, 0, 0));
    const firstDayOfWeek = firstDayDate.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
    const startPadding = (firstDayOfWeek === 0) ? 6 : (firstDayOfWeek - 1);
    
    // Days in previous month for padding display
    const prevMonthDays = new Date(currentYear, currentMonth - 1, 0).getDate();
    
    let gridHtml = '';
    
    // Leading padding days (previous month)
    for (let i = startPadding - 1; i >= 0; i--) {
        const dayNum = prevMonthDays - i;
        gridHtml += `
            <div class="min-h-[90px] sm:min-h-[115px] p-2 bg-gray-900/40 border border-gray-800/60 rounded-xl opacity-30 select-none">
                <span class="text-xs font-bold text-gray-500">${dayNum}</span>
            </div>
        `;
    }
    
    // Actual month days
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayData = byDate[dateStr] || {};
        const isToday = (dateStr === wibToday.dateStr);
        
        let cellClass = '';
        let statusBadgeHtml = '';
        
        if (isSingle) {
            // === INDIVIDUAL EMPLOYEE VIEW ===
            const log = dayData.byEmployee ? dayData.byEmployee[selectedEmployeeId] : null;
            
            if (log) {
                // Attendance recorded! Check cutoff
                if (log.parsed.isLate) {
                    // 🔴 MERAH: Melebihi jam 06:30 WIB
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
                    // 🟢 HIJAU: Dibawah atau tepat jam 06:30 WIB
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
                cellClass = 'bg-gray-800/40 border border-gray-700/60 hover:border-gray-500 hover:bg-gray-800/70 text-gray-400';
                statusBadgeHtml = `
                    <div class="mt-2 text-center">
                        <span class="inline-block text-[11px] sm:text-xs text-gray-500 font-medium italic">
                            ⚪ Tidak Absen
                        </span>
                    </div>
                `;
            }
            
        } else {
            // === ALL EMPLOYEES (HUB OVERVIEW) ===
            const totalPresent = dayData.totalPresent || 0;
            const onTimeCount = dayData.totalOnTime || 0;
            const lateCount = dayData.totalLate || 0;
            
            if (totalPresent > 0) {
                // Determine dominating status
                if (lateCount === 0) {
                    cellClass = 'bg-emerald-950/30 border border-emerald-500/70 hover:bg-emerald-900/40';
                } else if (onTimeCount === 0) {
                    cellClass = 'bg-rose-950/30 border border-rose-500/70 hover:bg-rose-900/40';
                } else {
                    cellClass = 'bg-gray-800 border border-orange-500/60 hover:bg-gray-750';
                }
                
                statusBadgeHtml = `
                    <div class="mt-1 space-y-1">
                        <span class="inline-block px-1.5 py-0.5 rounded text-[10px] sm:text-xs font-bold bg-blue-600/50 text-blue-200">
                            👥 ${totalPresent} Hadir
                        </span>
                        <div class="flex items-center gap-1 text-[10px] font-semibold">
                            <span class="text-emerald-400">🟢 ${onTimeCount}</span>
                            <span class="text-gray-500">|</span>
                            <span class="text-rose-400">🔴 ${lateCount}</span>
                        </div>
                    </div>
                `;
            } else {
                // ⚪ ABU-ABU
                cellClass = 'bg-gray-800/30 border border-gray-700/50 hover:bg-gray-800/60 text-gray-500';
                statusBadgeHtml = `
                    <div class="mt-2 text-center">
                        <span class="text-[11px] text-gray-500">⚪ 0 Hadir</span>
                    </div>
                `;
            }
        }
        
        // Today Ring
        const todayBadge = isToday ? `
            <span class="px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-orange-500 text-white shadow-sm">
                Hari Ini
            </span>
        ` : '';
        
        gridHtml += `
            <div data-date="${dateStr}" class="cal-day-cell cursor-pointer relative min-h-[90px] sm:min-h-[115px] p-2.5 rounded-xl transition duration-150 transform hover:-translate-y-0.5 active:translate-y-0 ${cellClass} ${isToday ? 'ring-2 ring-orange-500 shadow-orange-500/20' : ''}">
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
    
    // Trailing padding days to finish 7-day grid
    const totalFilled = startPadding + daysInMonth;
    const endPadding = (totalFilled % 7 === 0) ? 0 : (7 - (totalFilled % 7));
    for (let day = 1; day <= endPadding; day++) {
        gridHtml += `
            <div class="min-h-[90px] sm:min-h-[115px] p-2 bg-gray-900/40 border border-gray-800/60 rounded-xl opacity-30 select-none">
                <span class="text-xs font-bold text-gray-500">${day}</span>
            </div>
        `;
    }
    
    el.innerHTML = `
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
    `;
    
    // Attach click handlers to all day cells
    el.querySelectorAll('.cal-day-cell').forEach(cell => {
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
 * Refresh current month from server
 */
async function refreshCurrentMonth() {
    await fetchMonthRecords(currentYear, currentMonth, true);
    renderCalendar();
}

/**
 * Set selected employee
 */
export function setEmployee(employeeId) {
    selectedEmployeeId = employeeId;
    if (employeeId && employeeId !== 'all') {
        localStorage.setItem('spx_calendar_selected_employee', employeeId);
    } else {
        localStorage.removeItem('spx_calendar_selected_employee');
    }
    renderCalendar();
}

/**
 * 5. Day Detail Modal
 */
export function openDayModal(dateStr) {
    currentModalDateStr = dateStr;
    const { byDate } = getProcessedData();
    const dayData = byDate[dateStr] || { records: [], byEmployee: {} };
    const isSingle = selectedEmployeeId !== 'all';
    const formattedDate = formatIndonesianDate(dateStr);
    
    const container = document.getElementById('calendar-modal-container');
    if (!container) return;
    
    let modalBodyHtml = '';
    
    if (isSingle) {
        // === SINGLE EMPLOYEE MODAL ===
        const log = dayData.byEmployee ? dayData.byEmployee[selectedEmployeeId] : null;
        const emp = allEmployees.find(e => e.employee_id === selectedEmployeeId || e.user_id === selectedEmployeeId);
        const empName = emp ? emp.name : selectedEmployeeId;
        const empRole = emp ? emp.role : 'Staff';
        
        if (log) {
            const isLate = log.parsed.isLate;
            const diffDesc = calculateTimeDiffDescription(log.parsed.timeStr);
            const photoUrl = log.photoUrl;
            
            modalBodyHtml = `
                <div class="space-y-4">
                    <!-- Status Banner -->
                    <div class="p-4 rounded-xl border-2 ${isLate ? 'bg-rose-950/40 border-rose-500 text-rose-200' : 'bg-emerald-950/40 border-emerald-500 text-emerald-200'}">
                        <div class="flex items-center space-x-3">
                            <span class="text-3xl">${isLate ? '🔴' : '🟢'}</span>
                            <div>
                                <h4 class="text-lg font-black uppercase tracking-wide text-white">
                                    ${isLate ? 'Hadir Terlambat' : 'Hadir Tepat Waktu'}
                                </h4>
                                <p class="text-xs font-semibold ${isLate ? 'text-rose-300' : 'text-emerald-300'}">
                                    ${diffDesc} • Batas: ${CUTOFF_DISPLAY}
                                </p>
                            </div>
                        </div>
                    </div>
                    
                    <!-- Details Card -->
                    <div class="bg-gray-900/80 border border-gray-700/80 rounded-xl p-4 space-y-2 text-sm">
                        <div class="flex justify-between py-1 border-b border-gray-800">
                            <span class="text-gray-400">Nama Karyawan:</span>
                            <span class="font-bold text-white">${empName}</span>
                        </div>
                        <div class="flex justify-between py-1 border-b border-gray-800">
                            <span class="text-gray-400">ID Karyawan / Role:</span>
                            <span class="font-medium text-gray-200">${selectedEmployeeId} (${empRole})</span>
                        </div>
                        <div class="flex justify-between py-1 border-b border-gray-800">
                            <span class="text-gray-400">Jam Masuk (WIB):</span>
                            <span class="font-bold text-lg ${isLate ? 'text-rose-400' : 'text-emerald-400'}">
                                ${log.parsed.fullTime}
                            </span>
                        </div>
                        <div class="flex justify-between py-1">
                            <span class="text-gray-400">Scan Type:</span>
                            <span class="font-semibold text-blue-400 uppercase">${log.scan_type || 'IN'}</span>
                        </div>
                    </div>
                    
                    <!-- Photo Proof -->
                    ${photoUrl ? `
                        <div class="bg-gray-900/60 border border-gray-700/60 rounded-xl p-3 text-center">
                            <p class="text-xs font-semibold text-gray-400 mb-2">Foto Bukti Scan Wajah:</p>
                            <div class="relative inline-block overflow-hidden rounded-lg border border-gray-700 max-h-56">
                                <img src="${photoUrl}" alt="Bukti Absensi" class="max-h-56 w-auto object-cover mx-auto" onerror="this.parentElement.innerHTML='<span class=\\'text-xs text-gray-500 py-4 block\\'>Foto bukti tidak dapat dimuat</span>'">
                            </div>
                        </div>
                    ` : ''}
                </div>
            `;
        } else {
            modalBodyHtml = `
                <div class="p-6 text-center space-y-3 bg-gray-900/80 border border-gray-700 rounded-xl">
                    <span class="text-4xl block">⚪</span>
                    <h4 class="text-lg font-bold text-gray-300">Tidak Ada Absensi</h4>
                    <p class="text-xs text-gray-400">
                        Tidak ada rekaman kehadiran untuk <strong class="text-white">${empName}</strong> pada tanggal ini.
                    </p>
                </div>
            `;
        }
        
    } else {
        // === ALL EMPLOYEES MODAL ===
        const uniqueEmployees = Object.values(dayData.byEmployee || {});
        const onTimeList = uniqueEmployees.filter(e => !e.parsed.isLate);
        const lateList = uniqueEmployees.filter(e => e.parsed.isLate);
        
        // Find absent employees
        const presentIds = new Set(uniqueEmployees.map(e => e.employee_id || e.user_id));
        const absentEmployees = allEmployees.filter(e => !presentIds.has(e.employee_id) && !presentIds.has(e.user_id));
        
        modalBodyHtml = `
            <div class="space-y-4">
                
                <!-- Quick Summary Bar -->
                <div class="grid grid-cols-3 gap-2 text-center">
                    <div class="p-2.5 rounded-xl bg-gray-900 border border-gray-700">
                        <span class="text-xs text-gray-400 block font-medium">Total Hadir</span>
                        <span class="text-xl font-black text-white">${uniqueEmployees.length}</span>
                    </div>
                    <div class="p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/60">
                        <span class="text-xs text-emerald-400 block font-medium">Tepat Waktu</span>
                        <span class="text-xl font-black text-emerald-300">${onTimeList.length}</span>
                    </div>
                    <div class="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/60">
                        <span class="text-xs text-rose-400 block font-medium">Terlambat</span>
                        <span class="text-xl font-black text-rose-300">${lateList.length}</span>
                    </div>
                </div>
                
                <!-- Filter Tabs -->
                <div class="flex items-center space-x-1 border-b border-gray-700 pb-2 text-xs font-bold">
                    <button class="cal-modal-tab px-3 py-1.5 rounded-lg ${currentModalTab === 'all' ? 'bg-orange-600 text-white' : 'text-gray-400 hover:text-white'}" data-tab="all">
                        Semua Hadir (${uniqueEmployees.length})
                    </button>
                    <button class="cal-modal-tab px-3 py-1.5 rounded-lg ${currentModalTab === 'on_time' ? 'bg-emerald-600 text-white' : 'text-gray-400 hover:text-emerald-300'}" data-tab="on_time">
                        🟢 Tepat (${onTimeList.length})
                    </button>
                    <button class="cal-modal-tab px-3 py-1.5 rounded-lg ${currentModalTab === 'late' ? 'bg-rose-600 text-white' : 'text-gray-400 hover:text-rose-300'}" data-tab="late">
                        🔴 Terlambat (${lateList.length})
                    </button>
                    <button class="cal-modal-tab px-3 py-1.5 rounded-lg ${currentModalTab === 'absent' ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'}" data-tab="absent">
                        ⚪ Belum (${absentEmployees.length})
                    </button>
                </div>
                
                <!-- Attendees List Container -->
                <div id="cal-modal-list" class="max-h-72 overflow-y-auto space-y-2 pr-1">
                    <!-- Populated by renderModalList -->
                </div>
                
            </div>
        `;
    }
    
    container.innerHTML = `
        <div id="cal-modal-backdrop" class="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
            <div class="bg-gray-800 border border-gray-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                
                <!-- Modal Header -->
                <div class="flex items-center justify-between px-5 py-4 border-b border-gray-700 bg-gray-850">
                    <div>
                        <h3 class="text-lg font-black text-white">${formattedDate}</h3>
                        <p class="text-xs text-orange-400 font-semibold">Detail Absensi SPX Soko Hub</p>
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
                    <button id="cal-modal-close-btn" class="px-5 py-2 rounded-xl bg-gray-700 hover:bg-gray-600 text-white font-bold text-xs transition">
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
    
    // If hub overview, render initial tab list and bind tab buttons
    if (!isSingle) {
        renderModalList(currentModalTab);
        container.querySelectorAll('.cal-modal-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-tab');
                currentModalTab = tab;
                container.querySelectorAll('.cal-modal-tab').forEach(b => {
                    b.classList.remove('bg-orange-600', 'bg-emerald-600', 'bg-rose-600', 'bg-gray-700', 'text-white');
                    b.classList.add('text-gray-400');
                });
                if (tab === 'all') btn.classList.add('bg-orange-600', 'text-white');
                else if (tab === 'on_time') btn.classList.add('bg-emerald-600', 'text-white');
                else if (tab === 'late') btn.classList.add('bg-rose-600', 'text-white');
                else if (tab === 'absent') btn.classList.add('bg-gray-700', 'text-white');
                renderModalList(tab);
            });
        });
    }
}

/**
 * Render attendee list inside modal
 */
function renderModalList(tab) {
    const listEl = document.getElementById('cal-modal-list');
    if (!listEl || !currentModalDateStr) return;
    
    const { byDate } = getProcessedData();
    const dayData = byDate[currentModalDateStr] || { records: [], byEmployee: {} };
    const uniqueEmployees = Object.values(dayData.byEmployee || {});
    const onTimeList = uniqueEmployees.filter(e => !e.parsed.isLate);
    const lateList = uniqueEmployees.filter(e => e.parsed.isLate);
    
    const presentIds = new Set(uniqueEmployees.map(e => e.employee_id || e.user_id));
    const absentEmployees = allEmployees.filter(e => !presentIds.has(e.employee_id) && !presentIds.has(e.user_id));
    
    let items = [];
    if (tab === 'all') items = uniqueEmployees;
    else if (tab === 'on_time') items = onTimeList;
    else if (tab === 'late') items = lateList;
    else if (tab === 'absent') items = absentEmployees;
    
    if (items.length === 0) {
        listEl.innerHTML = `<p class="text-xs text-gray-500 text-center py-6 italic">Tidak ada data untuk kategori ini</p>`;
        return;
    }
    
    if (tab === 'absent') {
        listEl.innerHTML = items.map(emp => `
            <div class="flex items-center justify-between p-2.5 rounded-xl bg-gray-900/60 border border-gray-800 text-xs">
                <div>
                    <p class="font-bold text-gray-300">${emp.name}</p>
                    <p class="text-[11px] text-gray-500">${emp.employee_id} • ${emp.role || 'Staff'}</p>
                </div>
                <span class="px-2 py-0.5 rounded text-[10px] font-semibold bg-gray-800 text-gray-400">
                    Belum Absen
                </span>
            </div>
        `).join('');
    } else {
        listEl.innerHTML = items.map(entry => {
            const isLate = entry.parsed.isLate;
            return `
                <div class="flex items-center justify-between p-2.5 rounded-xl border ${isLate ? 'bg-rose-950/20 border-rose-500/30' : 'bg-emerald-950/20 border-emerald-500/30'} text-xs">
                    <div class="flex items-center space-x-2.5">
                        <span class="text-base">${isLate ? '🔴' : '🟢'}</span>
                        <div>
                            <p class="font-bold text-white">${entry.name || entry.employee_id}</p>
                            <p class="text-[11px] text-gray-400">${entry.employee_id} • ${entry.role || 'Staff'}</p>
                        </div>
                    </div>
                    <div class="text-right">
                        <span class="inline-block px-2 py-0.5 rounded font-black text-xs ${isLate ? 'bg-rose-500/30 text-rose-300 border border-rose-500/40' : 'bg-emerald-500/30 text-emerald-300 border border-emerald-500/40'}">
                            ${entry.parsed.displayTime}
                        </span>
                        <p class="text-[10px] ${isLate ? 'text-rose-400' : 'text-emerald-400'} font-semibold mt-0.5">
                            ${isLate ? 'Terlambat' : 'Tepat Waktu'}
                        </p>
                    </div>
                </div>
            `;
        }).join('');
    }
}

/**
 * Close Day Detail Modal
 */
export function closeDayModal() {
    const container = document.getElementById('calendar-modal-container');
    if (container) container.innerHTML = '';
    currentModalDateStr = null;
}
