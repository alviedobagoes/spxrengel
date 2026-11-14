/**
 * Admin Dashboard Logic
 * Manage employees and view attendance records
 */

import { debugLog, errorLog } from './config.js';

import {
    getTodayAttendance,
    getAllUsers,
    deleteUser,
    getAttendanceRecords,
    getHubLocation,
    updateHubLocation,
    getErrorMessage,
    // Employee management
    addEmployee,
    getAllEmployeesData,
    updateEmployeeInfo,
    deleteEmployeeData,
    bulkAddEmployees,
    syncEmployeesWithUsers,
    // Roster schedule
    createRosterSchedule,
    getRosterSchedule,
    getRosterByDateRange,
    deleteRosterEntry,
    deleteRosterByDateEmployee,
    deleteRosterByDate,
    checkRosterAttendance,
    // Off schedule
    createOffSchedule,
    getOffSchedules,
    deleteOffSchedule,
    checkEmployeeOffOnDate
} from './api.js';

import {
    getCurrentPosition
} from './gps.js';

import {
    initAdminCalendarWidget
} from './calendar-widget.js?v=2026111407';

// DOM Elements
let tabButtons, tabContents;
let dashboardTab, attendanceTab, employeesTab, recordsTab, hubSettingsTab, rosterTab, offScheduleTab;
let statsCards, totalEmployeesCard, presentTodayCard, absentTodayCard, totalScansCard;
let todayAttendanceTableBody, allEmployeesTableBody, recordsTableBody;
let loadingOverlay, loadingMessage;
let deleteModal, deleteModalName, confirmDeleteBtn, cancelDeleteBtn;
let copyRosterDateModal, copySourceDateInput, copyTargetDateDisplay, confirmCopyDateBtn, cancelCopyDateBtn;
let notificationBar, notificationMessage;
let currentTimeElement, currentDateElement;
let dateRangeForm, startDateInput, endDateInput, filterBtn;
let searchNameInput, searchEmployeeInput;
let exportBtn, exportRecordsBtn, refreshBtn;
let mobileSidebarToggle, mobileSidebar;
let darkModeToggle, themeMoonIcon, themeSunIcon;

// Export Modal Elements
let exportModal, exportForm, exportStartDate, exportEndDate, cancelExportBtn;

// PIN Security Elements
let pinModal, pinForm, pinInput, pinError;

// Hub Settings Elements
let currentHubName, currentLatitude, currentLongitude, currentRadius, currentUpdatedAt;
let hubLocationForm, hubNameInput, latitudeInput, longitudeInput, radiusInput, getCurrentGpsBtn;

// State
let currentTab = 'dashboard';
let todayAttendanceData = [];
let allUsersData = [];
let todayRosterData = null;
let recordsData = [];
let userToDelete = null;
let autoRefreshInterval = null; // Auto-refresh timer

// Lazy loading state - track which tabs have been loaded
let tabsLoaded = {
    dashboard: false,
    attendance: false,
    employees: false,
    'employee-data': false,
    roster: false,
    'off-schedule': false,
    records: false,
    'hub-settings': false
};

/**
 * Initialize admin dashboard
 */
async function init() {
    try {
        getDOMElements();
        initTheme(); // Initialize dark/light mode
        // Restore desktop collapsed sidebar preference
        if (window.innerWidth >= 768 && mobileSidebar) {
            try {
                if (localStorage.getItem('admin_sidebar_collapsed') === '1') {
                    mobileSidebar.classList.add('sidebar-collapsed');
                }
            } catch (_) {}
        }
        setupEventListeners();
        startClock();
        
        // Initialize tabs UI only (no data loading - lazy load on tab click)
        initEmployeeDataTab();
        initRosterTab();
        initOffScheduleTab();
        
        // Cek status autentikasi PIN di sesi saat ini
        if (sessionStorage.getItem('admin_authenticated') === 'true') {
            if (pinModal) pinModal.classList.add('hidden');
            // Load dashboard data only (first tab)
            await loadDashboardData();
            tabsLoaded.dashboard = true;
            startAutoRefresh(); // Start auto-refresh untuk dashboard
        } else {
            if (pinModal) pinModal.classList.remove('hidden');
            // Menunggu admin memasukkan PIN yang benar sebelum memuat data
        }
        
        debugLog('Admin dashboard initialized');
    } catch (error) {
        errorLog('Initialization failed', error);
        showNotification('Gagal memuat dashboard: ' + error.message, 'error');
    }
}

/**
 * Get all DOM elements
 */
function getDOMElements() {
    tabButtons = document.querySelectorAll('[data-tab]');
    tabContents = document.querySelectorAll('.tab-content');
    
    dashboardTab = document.getElementById('dashboard-tab');
    attendanceTab = document.getElementById('attendance-tab');
    employeesTab = document.getElementById('employees-tab');
    recordsTab = document.getElementById('records-tab');
    hubSettingsTab = document.getElementById('hub-settings-tab');
    rosterTab = document.getElementById('roster-tab');
    offScheduleTab = document.getElementById('off-schedule-tab');
    
    statsCards = document.getElementById('stats-cards');
    totalEmployeesCard = document.getElementById('total-employees');
    presentTodayCard = document.getElementById('present-today');
    absentTodayCard = document.getElementById('absent-today');
    totalScansCard = document.getElementById('total-scans');
    
    todayAttendanceTableBody = document.getElementById('today-attendance-body');
    allEmployeesTableBody = document.getElementById('all-employees-body');
    recordsTableBody = document.getElementById('records-body');
    
    loadingOverlay = document.getElementById('loading-overlay');
    loadingMessage = document.getElementById('loading-message');
    
    deleteModal = document.getElementById('delete-modal');
    deleteModalName = document.getElementById('delete-modal-name');
    confirmDeleteBtn = document.getElementById('confirm-delete-btn');
    cancelDeleteBtn = document.getElementById('cancel-delete-btn');
    
    // Copy Roster Date Modal Elements
    copyRosterDateModal = document.getElementById('copy-roster-date-modal');
    copySourceDateInput = document.getElementById('copy-source-date-input');
    copyTargetDateDisplay = document.getElementById('copy-target-date-display');
    confirmCopyDateBtn = document.getElementById('confirm-copy-date-btn');
    cancelCopyDateBtn = document.getElementById('cancel-copy-date-btn');
    
    notificationBar = document.getElementById('notification-bar');
    notificationMessage = document.getElementById('notification-message');
    
    currentTimeElement = document.getElementById('current-time');
    currentDateElement = document.getElementById('current-date');
    
    dateRangeForm = document.getElementById('date-range-form');
    startDateInput = document.getElementById('start-date');
    endDateInput = document.getElementById('end-date');
    filterBtn = document.getElementById('filter-btn');
    
    searchNameInput = document.getElementById('search-name');
    searchEmployeeInput = document.getElementById('search-employee');
    
    exportBtn = document.getElementById('export-btn');
    exportRecordsBtn = document.getElementById('export-records-btn');
    refreshBtn = document.getElementById('refresh-btn');
    
    mobileSidebarToggle = document.getElementById('mobile-sidebar-toggle');
    mobileSidebar = document.getElementById('mobile-sidebar');
    
    // Dark Mode Elements
    darkModeToggle = document.getElementById('dark-mode-toggle');
    themeMoonIcon = document.getElementById('theme-moon-icon');
    themeSunIcon = document.getElementById('theme-sun-icon');

    // Export Modal Elements
    exportModal = document.getElementById('export-modal');
    exportForm = document.getElementById('export-form');
    exportStartDate = document.getElementById('export-start-date');
    exportEndDate = document.getElementById('export-end-date');
    cancelExportBtn = document.getElementById('cancel-export-btn');

    // PIN Elements
    pinModal = document.getElementById('pin-modal');
    pinForm = document.getElementById('pin-form');
    pinInput = document.getElementById('pin-input');
    pinError = document.getElementById('pin-error');
    
    // Hub Settings Elements
    currentHubName = document.getElementById('current-hub-name');
    currentLatitude = document.getElementById('current-latitude');
    currentLongitude = document.getElementById('current-longitude');
    currentRadius = document.getElementById('current-radius');
    currentUpdatedAt = document.getElementById('current-updated-at');
    hubLocationForm = document.getElementById('hub-location-form');
    hubNameInput = document.getElementById('hub-name-input');
    latitudeInput = document.getElementById('latitude-input');
    longitudeInput = document.getElementById('longitude-input');
    radiusInput = document.getElementById('radius-input');
    getCurrentGpsBtn = document.getElementById('get-current-gps-btn');
}

/**
 * Setup event listeners
 */
function setupEventListeners() {
    // PIN Authentication Listener
    if (pinForm) {
        pinForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (pinInput.value === '12345') {
                sessionStorage.setItem('admin_authenticated', 'true');
                pinModal.classList.add('hidden');
                pinError.classList.add('hidden');
                pinInput.value = '';
                // Muat data setelah PIN sukses
                await loadDashboardData();
                startAutoRefresh(); // Start auto-refresh setelah login
            } else {
                pinError.classList.remove('hidden');
                pinInput.value = '';
                pinInput.focus();
            }
        });
    }

    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            const tabName = button.getAttribute('data-tab');
            switchTab(tabName);
        });
    });

    // Kalender Absensi Navigation & Quick Action
    const navCalBtn = document.getElementById('nav-calendar-btn');
    if (navCalBtn) {
        navCalBtn.addEventListener('click', (e) => {
            e.preventDefault();
            switchTab('dashboard');
            closeMobileSidebar();
            setTimeout(() => {
                const el = document.getElementById('admin-calendar-widget-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
            }, 100);
        });
    }
    
    const quickCalBtn = document.getElementById('quick-action-calendar');
    if (quickCalBtn) {
        quickCalBtn.addEventListener('click', () => {
            const el = document.getElementById('admin-calendar-widget-section');
            if (el) el.scrollIntoView({ behavior: 'smooth' });
        });
    }
    
    if (mobileSidebarToggle) {
        mobileSidebarToggle.addEventListener('click', (e) => {
            e.preventDefault();
            toggleMobileSidebar();
        });
    }
    
    // Dark Mode Toggle Listener
    if (darkModeToggle) {
        darkModeToggle.addEventListener('click', (e) => {
            e.preventDefault();
            const isDark = document.documentElement.classList.contains('dark');
            setTheme(!isDark);
        });
    }
    
    const sidebarBackdrop = document.getElementById('sidebar-backdrop');
    if (sidebarBackdrop) {
        sidebarBackdrop.addEventListener('click', closeMobileSidebar);
    }
    
    confirmDeleteBtn.addEventListener('click', handleConfirmDelete);
    cancelDeleteBtn.addEventListener('click', handleCancelDelete);
    
    // Copy Roster Date Modal Listeners
    if (confirmCopyDateBtn) {
        confirmCopyDateBtn.addEventListener('click', handleConfirmCopyDate);
    }
    if (cancelCopyDateBtn) {
        cancelCopyDateBtn.addEventListener('click', handleCancelCopyDate);
    }
    // Close modal when clicking outside
    if (copyRosterDateModal) {
        copyRosterDateModal.addEventListener('click', (e) => {
            if (e.target === copyRosterDateModal) {
                handleCancelCopyDate();
            }
        });
    }
    
    if (dateRangeForm) {
        dateRangeForm.addEventListener('submit', handleDateRangeFilter);
    }
    
    // Search name input listener
    if (searchNameInput) {
        searchNameInput.addEventListener('input', handleSearchName);
    }
    
    // Search employee input listener
    if (searchEmployeeInput) {
        searchEmployeeInput.addEventListener('input', handleSearchEmployee);
    }
    
    if (refreshBtn) {
        refreshBtn.addEventListener('click', handleRefresh);
    }

    // Export Listeners
    if (exportBtn) {
        exportBtn.addEventListener('click', showExportModal);
    }
    if (exportRecordsBtn) {
        exportRecordsBtn.addEventListener('click', handleExportRecords);
    }
    if (cancelExportBtn) {
        cancelExportBtn.addEventListener('click', hideExportModal);
    }
    if (exportForm) {
        exportForm.addEventListener('submit', handleConfirmExport);
    }
    
    // Hub Settings Listeners
    if (hubLocationForm) {
        hubLocationForm.addEventListener('submit', handleHubLocationSubmit);
    }
    
    if (getCurrentGpsBtn) {
        getCurrentGpsBtn.addEventListener('click', handleGetCurrentGPS);
    }
    
    // Absent Card Click Listener
    const absentCard = document.getElementById('absent-card');
    if (absentCard) {
        absentCard.addEventListener('click', showAbsentEmployeesModal);
    }
    
    // Roster Card Click Listener - Navigate to Roster Schedule
    const rosterCard = document.getElementById('roster-card');
    if (rosterCard) {
        rosterCard.addEventListener('click', () => {
            switchTab('roster');
        });
    }
    
    // Present Card Click Listener - Navigate to Attendance Today
    const presentCard = document.getElementById('present-card');
    if (presentCard) {
        presentCard.addEventListener('click', () => {
            switchTab('attendance');
        });
    }
    
    // Absent Modal Close Listeners
    const closeAbsentModal = document.getElementById('close-absent-modal');
    const closeAbsentModalBtn = document.getElementById('close-absent-modal-btn');
    if (closeAbsentModal) {
        closeAbsentModal.addEventListener('click', hideAbsentEmployeesModal);
    }
    if (closeAbsentModalBtn) {
        closeAbsentModalBtn.addEventListener('click', hideAbsentEmployeesModal);
    }
    
    // Absent Modal Export Button
    const exportAbsentPngBtn = document.getElementById('export-absent-png-btn');
    if (exportAbsentPngBtn) {
        exportAbsentPngBtn.addEventListener('click', handleExportAbsentToPNG);
    }
}

/**
 * Switch between tabs
 */
function switchTab(tabName) {
    currentTab = tabName;
    
    tabButtons.forEach(button => {
        if (button.getAttribute('data-tab') === tabName) {
            button.classList.add('bg-blue-700', 'text-white');
            button.classList.remove('text-blue-100', 'hover:bg-blue-700');
        } else {
            button.classList.remove('bg-blue-700', 'text-white');
            button.classList.add('text-blue-100', 'hover:bg-blue-700');
        }
    });
    
    if (dashboardTab) dashboardTab.classList.add('hidden');
    if (attendanceTab) attendanceTab.classList.add('hidden');
    if (employeesTab) employeesTab.classList.add('hidden');
    if (recordsTab) recordsTab.classList.add('hidden');
    if (employeeDataTab) employeeDataTab.classList.add('hidden');
    if (rosterTab) rosterTab.classList.add('hidden');
    if (offScheduleTab) offScheduleTab.classList.add('hidden');
    if (hubSettingsTab) hubSettingsTab.classList.add('hidden');
    
    switch(tabName) {
        case 'dashboard':
            if (dashboardTab) dashboardTab.classList.remove('hidden');
            // Dashboard already loaded on init
            break;
        case 'attendance':
            if (attendanceTab) attendanceTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded.attendance) {
                loadAttendanceData();
                tabsLoaded.attendance = true;
            }
            break;
        case 'employees':
            if (employeesTab) employeesTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded.employees) {
                loadEmployeesData();
                tabsLoaded.employees = true;
            }
            break;
        case 'employee-data':
            if (employeeDataTab) employeeDataTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded['employee-data']) {
                loadAllEmployeesData();
                tabsLoaded['employee-data'] = true;
            }
            break;
        case 'roster':
            if (rosterTab) rosterTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded.roster) {
                // Load employees and roster data
                (async () => {
                    showLoading('Memuat data roster...');
                    await loadAllEmployeesForRoster();
                    await handleLoadRosterData();
                    hideLoading();
                })();
                tabsLoaded.roster = true;
            }
            break;
        case 'off-schedule':
            if (offScheduleTab) offScheduleTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded['off-schedule']) {
                // Load employees and off schedule data
                (async () => {
                    showLoading('Memuat data jadwal off...');
                    await loadAllEmployeesForRoster();
                    await loadOffScheduleData();
                    hideLoading();
                })();
                tabsLoaded['off-schedule'] = true;
            }
            break;
        case 'records':
            if (recordsTab) recordsTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded.records) {
                loadRecordsData();
                tabsLoaded.records = true;
            }
            break;
        case 'hub-settings':
            if (hubSettingsTab) hubSettingsTab.classList.remove('hidden');
            // Lazy load: only load if not loaded before
            if (!tabsLoaded['hub-settings']) {
                loadHubSettings();
                tabsLoaded['hub-settings'] = true;
            }
            break;
    }
    
    closeMobileSidebar();
}

/**
 * Toggle sidebar visibility (Desktop: minimize/expand, Mobile: open/close)
 */
function toggleMobileSidebar() {
    if (!mobileSidebar) return;
    if (window.innerWidth < 768) {
        const backdrop = document.getElementById('sidebar-backdrop');
        const isOpen = mobileSidebar.classList.contains('sidebar-open');
        if (isOpen) {
            mobileSidebar.classList.remove('sidebar-open');
            if (backdrop) backdrop.classList.remove('active');
        } else {
            mobileSidebar.classList.add('sidebar-open');
            if (backdrop) backdrop.classList.add('active');
        }
    } else {
        // Desktop collapse/minimize toggle
        mobileSidebar.classList.toggle('sidebar-collapsed');
        try {
            const isCollapsed = mobileSidebar.classList.contains('sidebar-collapsed');
            localStorage.setItem('admin_sidebar_collapsed', isCollapsed ? '1' : '0');
        } catch (_) {}
    }
}

/**
 * Close mobile sidebar
 */
function closeMobileSidebar() {
    if (!mobileSidebar) return;
    const backdrop = document.getElementById('sidebar-backdrop');
    if (window.innerWidth < 768) {
        mobileSidebar.classList.remove('sidebar-open');
        if (backdrop) backdrop.classList.remove('active');
    }
}

/**
 * Initialize theme (Dark / Light)
 */
function initTheme() {
    const savedTheme = localStorage.getItem('admin_theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = (savedTheme === 'dark') || (!savedTheme && prefersDark);
    setTheme(isDark);
}

/**
 * Apply Dark or Light theme
 */
function setTheme(isDark) {
    if (isDark) {
        document.documentElement.classList.add('dark');
        localStorage.setItem('admin_theme', 'dark');
        if (themeMoonIcon) themeMoonIcon.classList.add('hidden');
        if (themeSunIcon) themeSunIcon.classList.remove('hidden');
        if (darkModeToggle) darkModeToggle.setAttribute('title', 'Ganti ke Mode Terang');
    } else {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('admin_theme', 'light');
        if (themeMoonIcon) themeMoonIcon.classList.remove('hidden');
        if (themeSunIcon) themeSunIcon.classList.add('hidden');
        if (darkModeToggle) darkModeToggle.setAttribute('title', 'Ganti ke Mode Gelap');
    }
}

/**
 * Load dashboard data
 */
async function loadDashboardData() {
    try {
        showLoading('Memuat data dashboard...');
        
        // Get today's date in WIB timezone (YYYY-MM-DD format)
        const today = getTodayWIB();
        
        const [attendance, users, rosterAttendance] = await Promise.all([
            getTodayAttendance(),
            getAllUsers(),
            checkRosterAttendance(today)
        ]);
        
        todayAttendanceData = attendance;
        allUsersData = users;
        todayRosterData = rosterAttendance; // Store roster data globally
        
        updateStatsCards();
        renderTodayAttendancePreview();
        
        // Initialize Calendar Widget in Admin Dashboard
        try {
            await initAdminCalendarWidget('admin-calendar-widget-container');
        } catch (calErr) {
            console.error('Failed to init admin calendar widget', calErr);
        }
        
        hideLoading();
    } catch (error) {
        hideLoading();
        errorLog('Failed to load dashboard data', error);
        showNotification('Gagal memuat data: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Load attendance tab data
 */
async function loadAttendanceData() {
    try {
        showLoading('Memuat data absensi...');
        todayAttendanceData = await getTodayAttendance();
        renderAttendanceTable(todayAttendanceData);
        
        // Setup search functionality
        setupAttendanceSearch();
        
        hideLoading();
    } catch (error) {
        hideLoading();
        errorLog('Failed to load attendance data', error);
        showNotification('Gagal memuat data absensi: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Setup search functionality for attendance today
 */
function setupAttendanceSearch() {
    const searchInput = document.getElementById('search-attendance-today');
    if (!searchInput) return;
    
    // Clear previous value
    searchInput.value = '';
    
    // Add input event listener
    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        
        if (!query) {
            // If search is empty, show all data
            renderAttendanceTable(todayAttendanceData);
            return;
        }
        
        // Filter data based on query
        const filteredData = todayAttendanceData.filter(record => {
            const name = (record.name || '').toLowerCase();
            const employeeId = (record.employee_id || '').toLowerCase();
            const role = (record.role || '').toLowerCase();
            
            return name.includes(query) || 
                   employeeId.includes(query) || 
                   role.includes(query);
        });
        
        // Render filtered data
        renderAttendanceTable(filteredData);
    });
}

/**
 * Load employees tab data
 */
async function loadEmployeesData() {
    try {
        showLoading('Memuat data karyawan...');
        allUsersData = await getAllUsers();
        
        // Clear search input when reloading
        if (searchEmployeeInput) searchEmployeeInput.value = '';
        
        renderEmployeesTable(allUsersData);
        hideLoading();
    } catch (error) {
        hideLoading();
        errorLog('Failed to load employees data', error);
        showNotification('Gagal memuat data karyawan: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Load records tab data
 */
async function loadRecordsData() {
    try {
        const endDate = new Date();
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - 7);
        
        startDateInput.value = formatDateForInput(startDate);
        endDateInput.value = formatDateForInput(endDate);
        
        await handleDateRangeFilter();
    } catch (error) {
        errorLog('Failed to load records data', error);
        showNotification('Gagal memuat data rekaman: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Update stats cards
 */
function updateStatsCards() {
    // Total Employees
    totalEmployeesCard.textContent = allUsersData.length;
    
    // Today's Attendance
    const presentToday = new Set(todayAttendanceData.map(a => a.user_id)).size;
    presentTodayCard.textContent = presentToday;
    
    // Total Scans
    totalScansCard.textContent = todayAttendanceData.length;
    
    // Roster Today & Absent Today (from roster data)
    const rosterTodayCard = document.getElementById('roster-today');
    if (todayRosterData && todayRosterData.summary) {
        const totalRoster = todayRosterData.summary.total_rostered || 0;
        const notClockedIn = todayRosterData.summary.not_clocked_in || 0;
        
        if (rosterTodayCard) rosterTodayCard.textContent = totalRoster;
        absentTodayCard.textContent = notClockedIn;
    } else {
        // Fallback to old calculation if no roster data
        if (rosterTodayCard) rosterTodayCard.textContent = '-';
        absentTodayCard.textContent = allUsersData.length - presentToday;
    }
}

/**
 * Render today's attendance preview
 */
function renderTodayAttendancePreview() {
    if (!todayAttendanceTableBody) return;
    todayAttendanceTableBody.innerHTML = '';
    
    if (todayAttendanceData.length === 0) {
        todayAttendanceTableBody.innerHTML = `
            <tr>
                <td colspan="5" class="px-6 py-8 text-center text-gray-500">
                    Belum ada data absensi hari ini
                </td>
            </tr>
        `;
        return;
    }
    
    const recentRecords = [...todayAttendanceData].reverse();
    recentRecords.forEach(record => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap">
                <div class="flex items-center">
                    ${record.capture_url ? 
                        `<img src="${record.capture_url}" alt="${escapeHtml(record.name)}" class="w-10 h-10 rounded-full object-cover mr-3">` :
                        `<div class="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mr-3 text-gray-500">👤</div>`
                    }
                    <div>
                        <div class="text-sm font-medium text-gray-900">${escapeHtml(record.name)}</div>
                        <div class="text-sm text-gray-500">${escapeHtml(record.employee_id)}</div>
                    </div>
                </div>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm text-gray-900">${escapeHtml(record.role)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                    record.scan_type === 'IN' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                }">
                    ${record.scan_type}
                </span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                ${formatTimestamp(record.timestamp)}
            </td>
        `;
        todayAttendanceTableBody.appendChild(row);
    });
}

/**
 * Render attendance table
 */
function renderAttendanceTable(data) {
    if (!todayAttendanceTableBody) return;
    todayAttendanceTableBody.innerHTML = '';
    
    if (data.length === 0) {
        todayAttendanceTableBody.innerHTML = `
            <tr>
                <td colspan="6" class="px-6 py-8 text-center text-gray-500">
                    Belum ada data absensi
                </td>
            </tr>
        `;
        return;
    }
    
    const sortedData = [...data].reverse();
    sortedData.forEach(record => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap">
                <div class="flex items-center">
                    ${record.capture_url ? 
                        `<img src="${record.capture_url}" alt="${escapeHtml(record.name)}" class="w-12 h-12 rounded-lg object-cover mr-3">` :
                        `<div class="w-12 h-12 rounded-lg bg-gray-200 flex items-center justify-center mr-3 text-gray-500 text-xl">👤</div>`
                    }
                    <div>
                        <div class="text-sm font-medium text-gray-900">${escapeHtml(record.name)}</div>
                        <div class="text-sm text-gray-500">${escapeHtml(record.employee_id)}</div>
                    </div>
                </div>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm text-gray-900">${escapeHtml(record.role)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                    record.scan_type === 'IN' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                }">
                    ${record.scan_type}
                </span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                ${formatTimestamp(record.timestamp)}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                ${formatTime(record.timestamp)}
            </td>
        `;
        todayAttendanceTableBody.appendChild(row);
    });
}

/**
 * Render employees table
 */
function renderEmployeesTable(data) {
    if (!allEmployeesTableBody) return;
    allEmployeesTableBody.innerHTML = '';
    
    if (data.length === 0) {
        allEmployeesTableBody.innerHTML = `
            <tr>
                <td colspan="5" class="px-6 py-8 text-center text-gray-500">
                    Belum ada data karyawan terdaftar
                </td>
            </tr>
        `;
        return;
    }
    
    data.forEach(user => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap">
                <div class="flex items-center">
                    ${user.photo_url ? 
                        `<img src="${user.photo_url}" alt="${escapeHtml(user.name)}" class="w-12 h-12 rounded-full object-cover mr-3">` :
                        `<div class="w-12 h-12 rounded-full bg-gray-200 flex items-center justify-center mr-3 text-gray-500 text-xl">👤</div>`
                    }
                    <div>
                        <div class="text-sm font-medium text-gray-900">${escapeHtml(user.name)}</div>
                        <div class="text-sm text-gray-500">${escapeHtml(user.employee_id)}</div>
                    </div>
                </div>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm text-gray-900">${escapeHtml(user.role)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                ${formatTimestamp(user.created_at)}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm">
                <span class="px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">
                    Aktif
                </span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                <button 
                    type="button"
                    class="text-red-600 hover:text-red-900 font-semibold cursor-pointer delete-btn"
                    data-id="${user.id}"
                    data-name="${escapeHtml(user.name)}"
                >
                    Hapus
                </button>
            </td>
        `;
        
        // Attach event listener safely via JS instead of inline onclick
        const deleteBtn = row.querySelector('.delete-btn');
        deleteBtn.addEventListener('click', () => {
            showDeleteModal(user.id, user.name);
        });

        allEmployeesTableBody.appendChild(row);
    });
}

/**
 * Render records table
 */
function renderRecordsTable(data) {
    if (!recordsTableBody) return;
    recordsTableBody.innerHTML = '';
    
    if (data.length === 0) {
        recordsTableBody.innerHTML = `
            <tr>
                <td colspan="6" class="px-6 py-8 text-center text-gray-500">
                    Tidak ada data untuk rentang tanggal ini
                </td>
            </tr>
        `;
        return;
    }
    
    const sortedData = [...data].reverse();
    sortedData.forEach(record => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                ${formatDate(record.timestamp)}
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <div class="text-sm font-medium text-gray-900">${escapeHtml(record.name)}</div>
                <div class="text-sm text-gray-500">${escapeHtml(record.employee_id)}</div>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm text-gray-900">${escapeHtml(record.role)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                    record.scan_type === 'IN' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'
                }">
                    ${record.scan_type}
                </span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                ${formatTime(record.timestamp)}
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                ${record.capture_url ? 
                    `<img src="${record.capture_url}" alt="Capture" class="w-10 h-10 rounded object-cover">` :
                    `<span class="text-gray-400 text-xs">N/A</span>`
                }
            </td>
        `;
        recordsTableBody.appendChild(row);
    });
}

/**
 * Show delete confirmation modal
 */
function showDeleteModal(userId, userName) {
    userToDelete = { id: userId, name: userName };
    deleteModalName.textContent = userName;
    deleteModal.classList.remove('hidden');
}

/**
 * Handle confirm delete
 */
async function handleConfirmDelete() {
    if (!userToDelete) return;
    
    try {
        showLoading('Menghapus karyawan...');
        await deleteUser(userToDelete.id);
        hideLoading();
        deleteModal.classList.add('hidden');
        showNotification(`Karyawan ${userToDelete.name} berhasil dihapus`, 'success');
        
        await loadEmployeesData();
        await loadDashboardData();
        userToDelete = null;
    } catch (error) {
        hideLoading();
        errorLog('Delete failed', error);
        showNotification('Gagal menghapus karyawan: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle cancel delete
 */
function handleCancelDelete() {
    userToDelete = null;
    deleteModal.classList.add('hidden');
}

/**
 * Handle confirm copy date from modal
 */
async function handleConfirmCopyDate() {
    const sourceDate = copySourceDateInput.value;
    const targetDate = rosterDateInput.value;
    
    if (!sourceDate) {
        showNotification('Pilih tanggal sumber terlebih dahulu', 'error');
        return;
    }
    
    // Validate date is not in future
    const today = getTodayWIB();
    if (sourceDate > today) {
        showNotification('❌ Tanggal sumber tidak boleh di masa depan!', 'error');
        return;
    }
    
    // Close modal
    copyRosterDateModal.classList.add('hidden');
    
    // Call common copy function
    await copyRosterFromDate(sourceDate, targetDate);
}

/**
 * Handle cancel copy date modal
 */
function handleCancelCopyDate() {
    copyRosterDateModal.classList.add('hidden');
    copySourceDateInput.value = '';
}

/**
 * Handle date range filter (Tabel Dasbor)
 */
async function handleDateRangeFilter(e) {
    if (e) e.preventDefault();
    
    const startDate = startDateInput.value;
    const endDate = endDateInput.value;
    
    if (!startDate || !endDate) {
        showNotification('Silakan pilih rentang tanggal', 'error');
        return;
    }
    
    try {
        showLoading('Memuat data...');
        
        const fetchStart = new Date(startDate);
        fetchStart.setDate(fetchStart.getDate() - 1);
        
        const fetchEnd = new Date(endDate);
        fetchEnd.setDate(fetchEnd.getDate() + 1);
        
        const rawData = await getAttendanceRecords(formatDateForInput(fetchStart), formatDateForInput(fetchEnd));
        
        recordsData = rawData.filter(record => {
            const wibDate = getExactWIBDateString(record.timestamp);
            return wibDate >= startDate && wibDate <= endDate;
        });

        // Clear search input when filtering by date
        if (searchNameInput) searchNameInput.value = '';
        
        renderRecordsTable(recordsData);
        hideLoading();
    } catch (error) {
        hideLoading();
        errorLog('Failed to filter records', error);
        showNotification('Gagal memuat data: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle search name in records
 */
function handleSearchName() {
    const searchTerm = searchNameInput.value.toLowerCase().trim();
    
    if (!searchTerm) {
        // If search is empty, show all records
        renderRecordsTable(recordsData);
        return;
    }
    
    // Filter records by name
    const filteredData = recordsData.filter(record => 
        record.name.toLowerCase().includes(searchTerm)
    );
    
    renderRecordsTable(filteredData);
}

/**
 * Handle search employee in employees tab
 */
function handleSearchEmployee() {
    const searchTerm = searchEmployeeInput.value.toLowerCase().trim();
    
    if (!searchTerm) {
        // If search is empty, show all employees
        renderEmployeesTable(allUsersData);
        return;
    }
    
    // Filter employees by name, employee_id, or role
    const filteredData = allUsersData.filter(employee => 
        employee.name.toLowerCase().includes(searchTerm) ||
        employee.employee_id.toLowerCase().includes(searchTerm) ||
        employee.role.toLowerCase().includes(searchTerm)
    );
    
    renderEmployeesTable(filteredData);
}

/**
 * Handle export records to CSV
 */
function handleExportRecords() {
    if (!recordsData || recordsData.length === 0) {
        showNotification('Tidak ada data untuk di-export. Silakan filter tanggal terlebih dahulu.', 'error');
        return;
    }
    
    try {
        // Get current displayed data (might be filtered by search)
        const searchTerm = searchNameInput ? searchNameInput.value.toLowerCase().trim() : '';
        let dataToExport = recordsData;
        
        if (searchTerm) {
            dataToExport = recordsData.filter(record => 
                record.name.toLowerCase().includes(searchTerm)
            );
        }
        
        if (dataToExport.length === 0) {
            showNotification('Tidak ada data yang sesuai filter untuk di-export.', 'error');
            return;
        }
        
        // Prepare CSV content
        const headers = ['Tanggal', 'Waktu', 'Employee ID', 'Nama', 'Jabatan', 'Status'];
        const csvRows = [headers.join(',')];
        
        dataToExport.forEach(record => {
            const date = formatDate(record.timestamp);
            const time = formatTime(record.timestamp);
            const employeeId = escapeCSV(record.employee_id);
            const name = escapeCSV(record.name);
            const role = escapeCSV(record.role || '-');
            const status = record.scan_type;
            
            csvRows.push([date, time, employeeId, name, role, status].join(','));
        });
        
        const csvContent = csvRows.join('\n');
        
        // Add BOM for Excel UTF-8 recognition
        const BOM = '\uFEFF';
        const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
        
        // Create download link
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        
        // Generate filename with date range
        const startDate = startDateInput.value || 'unknown';
        const endDate = endDateInput.value || 'unknown';
        const filename = `Riwayat_Absensi_${startDate}_to_${endDate}.csv`;
        link.download = filename;
        
        // Trigger download
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        
        showNotification(`Export berhasil! ${dataToExport.length} record di-download.`, 'success');
        
    } catch (error) {
        errorLog('Export failed', error);
        showNotification('Gagal export data: ' + error.message, 'error');
    }
}

/**
 * Escape CSV special characters
 */
function escapeCSV(value) {
    if (value === null || value === undefined) return '';
    const stringValue = String(value);
    // If contains comma, quote, or newline, wrap in quotes and escape quotes
    if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
        return '"' + stringValue.replace(/"/g, '""') + '"';
    }
    return stringValue;
}

/**
 * Show export modal and set default dates
 */
function showExportModal() {
    if (!exportModal) return;
    
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 7);
    
    if(exportStartDate) exportStartDate.value = formatDateForInput(startDate);
    if(exportEndDate) exportEndDate.value = formatDateForInput(endDate);
    
    exportModal.classList.remove('hidden');
}

/**
 * Hide export modal
 */
function hideExportModal() {
    if (!exportModal) return;
    exportModal.classList.add('hidden');
}

/**
 * Show absent employees modal
 */
function showAbsentEmployeesModal() {
    if (!todayRosterData || !todayRosterData.data || !todayRosterData.data.not_clocked_in) {
        showNotification('Data roster belum tersedia', 'error');
        return;
    }
    
    const absentModal = document.getElementById('absent-modal');
    if (!absentModal) return;
    
    const absentEmployees = todayRosterData.data.not_clocked_in || [];
    const absentCount = document.getElementById('absent-modal-count');
    const absentList = document.getElementById('absent-employees-list');
    
    // Update count
    if (absentCount) {
        absentCount.textContent = absentEmployees.length;
    }
    
    // Render table
    if (absentList) {
        absentList.innerHTML = '';
        
        if (absentEmployees.length === 0) {
            absentList.innerHTML = `
                <tr>
                    <td colspan="5" class="px-4 py-8 text-center text-gray-500">
                        <svg class="w-12 h-12 mx-auto mb-4 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                        </svg>
                        Semua karyawan roster sudah absen! 🎉
                    </td>
                </tr>
            `;
        } else {
            absentEmployees.forEach((emp, index) => {
                const row = document.createElement('tr');
                row.className = 'hover:bg-gray-50';
                row.innerHTML = `
                    <td class="px-4 py-3 text-sm text-gray-900 text-center">${index + 1}</td>
                    <td class="px-4 py-3 text-sm font-medium text-gray-900">${escapeHtml(emp.employee_id)}</td>
                    <td class="px-4 py-3 text-sm text-gray-900">${escapeHtml(emp.employee_name)}</td>
                    <td class="px-4 py-3 text-sm text-gray-600">${escapeHtml(emp.role || '-')}</td>
                    <td class="px-4 py-3">
                        <span class="px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">
                            ✗ Belum Absen
                        </span>
                    </td>
                `;
                absentList.appendChild(row);
            });
        }
    }
    
    // Setup search functionality
    setupAbsentSearch(absentEmployees);
    
    // Show modal
    absentModal.classList.remove('hidden');
}

/**
 * Hide absent employees modal
 */
function hideAbsentEmployeesModal() {
    const absentModal = document.getElementById('absent-modal');
    if (absentModal) {
        absentModal.classList.add('hidden');
    }
}

/**
 * Setup search for absent employees modal
 */
function setupAbsentSearch(employees) {
    const searchInput = document.getElementById('search-absent-employees');
    const absentList = document.getElementById('absent-employees-list');
    
    if (!searchInput || !absentList) return;
    
    // Clear previous value
    searchInput.value = '';
    
    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        
        if (!query) {
            // Re-render all employees
            renderAbsentEmployeesList(employees);
            return;
        }
        
        // Filter employees
        const filtered = employees.filter(emp => {
            const name = (emp.employee_name || '').toLowerCase();
            const id = (emp.employee_id || '').toLowerCase();
            const role = (emp.role || '').toLowerCase();
            
            return name.includes(query) || id.includes(query) || role.includes(query);
        });
        
        // Render filtered list
        renderAbsentEmployeesList(filtered);
    });
}

/**
 * Render absent employees list
 */
function renderAbsentEmployeesList(employees) {
    const absentList = document.getElementById('absent-employees-list');
    if (!absentList) return;
    
    absentList.innerHTML = '';
    
    if (employees.length === 0) {
        absentList.innerHTML = `
            <tr>
                <td colspan="5" class="px-4 py-8 text-center text-gray-500">
                    Tidak ada hasil yang cocok dengan pencarian
                </td>
            </tr>
        `;
        return;
    }
    
    employees.forEach((emp, index) => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        row.innerHTML = `
            <td class="px-4 py-3 text-sm text-gray-900 text-center">${index + 1}</td>
            <td class="px-4 py-3 text-sm font-medium text-gray-900">${escapeHtml(emp.employee_id)}</td>
            <td class="px-4 py-3 text-sm text-gray-900">${escapeHtml(emp.employee_name)}</td>
            <td class="px-4 py-3 text-sm text-gray-600">${escapeHtml(emp.role || '-')}</td>
            <td class="px-4 py-3">
                <span class="px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">
                    ✗ Belum Absen
                </span>
            </td>
        `;
        absentList.appendChild(row);
    });
}

/**
 * Handle export absent employees to PNG
 */
async function handleExportAbsentToPNG() {
    if (!todayRosterData || !todayRosterData.data || !todayRosterData.data.not_clocked_in) {
        showNotification('Tidak ada data untuk di-export', 'error');
        return;
    }
    
    const absentEmployees = todayRosterData.data.not_clocked_in || [];
    
    if (absentEmployees.length === 0) {
        showNotification('Semua karyawan roster sudah clock in. Tidak ada yang perlu di-export.', 'info');
        return;
    }
    
    try {
        showLoading('Menyiapkan export...');
        
        // Get today's date for title
        const today = getTodayWIB();
        const dateObj = new Date(today);
        const formattedDate = dateObj.toLocaleDateString('id-ID', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
        
        // Create a temporary container for export
        const exportContainer = document.createElement('div');
        exportContainer.style.position = 'absolute';
        exportContainer.style.left = '-9999px';
        exportContainer.style.background = 'white';
        exportContainer.style.padding = '40px';
        exportContainer.style.width = '1200px';
        
        // Build HTML content
        exportContainer.innerHTML = `
            <div style="font-family: Arial, sans-serif;">
                <!-- Header -->
                <div style="text-align: center; margin-bottom: 30px; border-bottom: 3px solid #f59e0b; padding-bottom: 20px;">
                    <h1 style="color: #f59e0b; font-size: 32px; margin: 0 0 10px 0;">SPX Soko Hub</h1>
                    <h2 style="color: #1f2937; font-size: 24px; margin: 0 0 10px 0;">Daftar Karyawan Belum Absen</h2>
                    <p style="color: #6b7280; font-size: 16px; margin: 0;">${formattedDate}</p>
                </div>
                
                <!-- Summary Badge -->
                <div style="background: #fef3c7; border-left: 4px solid #f59e0b; padding: 15px; margin-bottom: 25px; border-radius: 4px;">
                    <p style="color: #92400e; font-size: 14px; margin: 0;">
                        <strong>Total ${absentEmployees.length} karyawan</strong> dalam roster hari ini belum melakukan absensi.
                    </p>
                </div>
                
                <!-- Table -->
                <table style="width: 100%; border-collapse: collapse; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
                    <thead>
                        <tr style="background: #f3f4f6;">
                            <th style="padding: 12px; text-align: left; border: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; text-transform: uppercase;">No</th>
                            <th style="padding: 12px; text-align: left; border: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; text-transform: uppercase;">Employee ID</th>
                            <th style="padding: 12px; text-align: left; border: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; text-transform: uppercase;">Nama</th>
                            <th style="padding: 12px; text-align: left; border: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; text-transform: uppercase;">Jabatan</th>
                            <th style="padding: 12px; text-align: left; border: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; text-transform: uppercase;">Status</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${absentEmployees.map((emp, index) => `
                            <tr style="${index % 2 === 0 ? 'background: white;' : 'background: #f9fafb;'}">
                                <td style="padding: 12px; border: 1px solid #e5e7eb; font-size: 14px; color: #1f2937; text-align: center;">${index + 1}</td>
                                <td style="padding: 12px; border: 1px solid #e5e7eb; font-size: 14px; color: #1f2937; font-weight: 600;">${escapeHtml(emp.employee_id)}</td>
                                <td style="padding: 12px; border: 1px solid #e5e7eb; font-size: 14px; color: #1f2937;">${escapeHtml(emp.employee_name)}</td>
                                <td style="padding: 12px; border: 1px solid #e5e7eb; font-size: 14px; color: #6b7280;">${escapeHtml(emp.role || '-')}</td>
                                <td style="padding: 12px; border: 1px solid #e5e7eb;">
                                    <span style="display: inline-block; padding: 4px 12px; background: #fef3c7; color: #92400e; font-size: 12px; font-weight: 600; border-radius: 9999px;">✗ Belum Absen</span>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
                
                <!-- Footer -->
                <div style="margin-top: 30px; text-align: center; color: #9ca3af; font-size: 12px;">
                    <p style="margin: 0;">Generated on ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB</p>
                </div>
            </div>
        `;
        
        document.body.appendChild(exportContainer);
        
        // Use html2canvas to capture
        const canvas = await html2canvas(exportContainer, {
            scale: 2,
            backgroundColor: '#ffffff',
            logging: false,
            allowTaint: true,
            useCORS: true
        });
        
        // Remove temporary container
        document.body.removeChild(exportContainer);
        
        // Convert to blob and download
        canvas.toBlob((blob) => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            const filename = `Belum_Absen_${today.replace(/-/g, '')}.png`;
            
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            
            hideLoading();
            showNotification(`✅ Export berhasil: ${filename}`, 'success');
        });
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to export absent list to PNG', error);
        showNotification('Gagal export: ' + error.message, 'error');
    }
}

/**
 * Handle confirm export (Pop-Up Modal Export)
 */
async function handleConfirmExport(e) {
    e.preventDefault();
    
    const startDate = exportStartDate.value;
    const endDate = exportEndDate.value;
    
    if (!startDate || !endDate) {
        showNotification('Silakan pilih rentang tanggal', 'error');
        return;
    }
    
    try {
        showLoading('Menyiapkan data export...');
        
        const fetchStart = new Date(startDate);
        fetchStart.setDate(fetchStart.getDate() - 1);
        
        const fetchEnd = new Date(endDate);
        fetchEnd.setDate(fetchEnd.getDate() + 1);
        
        const rawData = await getAttendanceRecords(formatDateForInput(fetchStart), formatDateForInput(fetchEnd));
        
        const dataToExport = rawData.filter(record => {
            const wibDate = getExactWIBDateString(record.timestamp);
            return wibDate >= startDate && wibDate <= endDate;
        });
        
        if (!dataToExport || dataToExport.length === 0) {
            hideLoading();
            showNotification(`Tidak ada absensi pada rentang ${startDate} s/d ${endDate}`, 'error');
            return;
        }
        
        const filename = `absensi_${startDate}_hingga_${endDate}.csv`;
        exportToCSV(dataToExport, filename);
        
        hideLoading();
        hideExportModal();
        showNotification('Data berhasil diekspor', 'success');
        
    } catch (error) {
        hideLoading();
        errorLog('Export failed', error);
        showNotification('Gagal mengekspor data: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Export data to CSV with WIB time formatting
 */
function exportToCSV(data, filename) {
    if (!data || data.length === 0) return;

    const rawKeys = Object.keys(data[0]).filter(key => !key.includes('url') && !key.includes('descriptor'));
    
    const headers = rawKeys.map(key => {
        if (key === 'timestamp' || key === 'created_at') return key + '_wib';
        return key;
    });

    let csv = headers.join(',') + '\n';
    
    data.forEach(row => {
        const values = rawKeys.map(header => {
            let value = row[header] || '';
            
            if ((header === 'timestamp' || header === 'created_at') && value) {
                try {
                    const date = new Date(value);
                    if (!isNaN(date.getTime())) {
                        const options = { 
                            year: 'numeric', 
                            month: 'short', 
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            timeZone: 'Asia/Jakarta',
                            hour12: false
                        };
                        value = date.toLocaleString('id-ID', options);
                    }
                } catch (e) {}
            }

            return `"${String(value).replace(/"/g, '""')}"`;
        });
        csv += values.join(',') + '\n';
    });
    
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
}

/**
 * Handle refresh
 */
async function handleRefresh() {
    try {
        if (currentTab === 'dashboard') {
            await loadDashboardData();
        } else if (currentTab === 'attendance') {
            await loadAttendanceData();
        } else if (currentTab === 'employees') {
            await loadEmployeesData();
        } else if (currentTab === 'records') {
            await handleDateRangeFilter();
        }
        showNotification('Data berhasil diperbarui', 'success');
    } catch (error) {
        errorLog('Refresh failed', error);
        showNotification('Gagal memperbarui data', 'error');
    }
}

/**
 * Show loading overlay
 */
function showLoading(message) {
    if (loadingMessage) loadingMessage.textContent = message;
    loadingOverlay?.classList.remove('hidden');
}

/**
 * Hide loading overlay
 */
function hideLoading() {
    loadingOverlay?.classList.add('hidden');
}

/**
 * Show notification
 */
function showNotification(message, type = 'info') {
    notificationMessage.textContent = message;
    notificationBar.classList.remove('bg-blue-500', 'bg-green-500', 'bg-red-500');
    if (type === 'success') {
        notificationBar.classList.add('bg-green-500');
    } else if (type === 'error') {
        notificationBar.classList.add('bg-red-500');
    } else {
        notificationBar.classList.add('bg-blue-500');
    }
    
    notificationBar.classList.remove('hidden');
    setTimeout(() => {
        notificationBar.classList.add('hidden');
    }, 4000);
}

/**
 * Start real-time clock
 */
function startClock() {
    function updateClock() {
        const now = new Date();
        // Explicit WIB (Asia/Jakarta) — tidak bergantung timezone device
        const wibTime = now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' });
        const wibDate = new Date(wibTime);
        if (currentTimeElement) {
            const hours = String(wibDate.getHours()).padStart(2, '0');
            const minutes = String(wibDate.getMinutes()).padStart(2, '0');
            const seconds = String(wibDate.getSeconds()).padStart(2, '0');
            currentTimeElement.textContent = `${hours}:${minutes}:${seconds}`;
        }
        if (currentDateElement) {
            const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Jakarta' };
            currentDateElement.textContent = now.toLocaleDateString('id-ID', options);
        }
    }
    updateClock();
    setInterval(updateClock, 1000);
}

/**
 * Start auto-refresh for dashboard data
 * Refreshes every 5 minutes to keep data current (optimized for D1 quota)
 */
function startAutoRefresh() {
    // Clear existing interval if any
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
    }
    
    // Refresh dashboard every 5 minutes (optimized from 30s to reduce database load)
    autoRefreshInterval = setInterval(async () => {
        // Only refresh if on dashboard tab
        if (currentTab === 'dashboard') {
            debugLog('[Auto-Refresh] Refreshing dashboard data...');
            try {
                await loadDashboardData();
                debugLog('[Auto-Refresh] Dashboard data refreshed successfully');
            } catch (error) {
                errorLog('[Auto-Refresh] Failed to refresh dashboard', error);
            }
        }
    }, 300000); // 5 minutes (300000ms) - optimized from 30 seconds
    
    debugLog('[Auto-Refresh] Started (every 5 minutes)');
}

/**
 * Stop auto-refresh
 */
function stopAutoRefresh() {
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
        debugLog('[Auto-Refresh] Stopped');
    }
}

/**
 * Helper: Mengubah timestamp UTC menjadi YYYY-MM-DD secara matematis 
 * dengan menambahkan +7 Jam agar 100% akurat dengan WIB.
 */
function getExactWIBDateString(isoTimestamp) {
    if (!isoTimestamp) return '';
    const date = new Date(isoTimestamp);
    
    const wibTime = date.getTime() + (7 * 60 * 60 * 1000);
    const wibDate = new Date(wibTime);
    
    const year = wibDate.getUTCFullYear();
    const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
    const day = String(wibDate.getUTCDate()).padStart(2, '0');
    
    return `${year}-${month}-${day}`;
}

/**
 * Get today's date in WIB timezone (YYYY-MM-DD format)
 */
function getTodayWIB() {
    const now = new Date();
    const wibTime = now.getTime() + (7 * 60 * 60 * 1000); // Add 7 hours for WIB
    const wibDate = new Date(wibTime);
    
    const year = wibDate.getUTCFullYear();
    const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
    const day = String(wibDate.getUTCDate()).padStart(2, '0');
    
    return `${year}-${month}-${day}`;
}

/**
 * Format timestamp to readable datetime in WIB
 */
function formatTimestamp(isoTimestamp) {
    if (!isoTimestamp) return '-';
    const date = new Date(isoTimestamp);
    return date.toLocaleString('id-ID', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
        hour12: false
    }) + ' WIB';
}

/**
 * Format timestamp to time only in WIB
 */
function formatTime(isoTimestamp) {
    if (!isoTimestamp) return '-';
    const date = new Date(isoTimestamp);
    return date.toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
        hour12: false
    }) + ' WIB';
}

/**
 * Format timestamp to date only in WIB
 */
function formatDate(isoTimestamp) {
    if (!isoTimestamp) return '-';
    const date = new Date(isoTimestamp);
    return date.toLocaleDateString('id-ID', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'Asia/Jakarta'
    });
}

/**
 * Format date for input field (YYYY-MM-DD)
 */
function formatDateForInput(date) {
    // Explicit WIB — gunakan Asia/Jakarta agar tidak bergantung timezone device
    const wibStr = date.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' });
    const wibDate = new Date(wibStr);
    const year = wibDate.getFullYear();
    const month = String(wibDate.getMonth() + 1).padStart(2, '0');
    const day = String(wibDate.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Format date for filename
 */
function formatDateForFilename(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}${month}${day}`;
}

/**
 * Escape HTML to prevent XSS
 */
function escapeHtml(text) {
    if (!text) return '';
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return String(text).replace(/[&<>"']/g, m => map[m]);
}

// Export functions to global scope for onclick handlers
window.adminApp = {
    showDeleteModal,
    handleConfirmDelete,
    handleCancelDelete
};

// Export roster function to global scope
window.removeFromRoster = removeFromRoster;

// Initialize on page load
window.addEventListener('DOMContentLoaded', init);
window.addEventListener('DOMContentLoaded', init);


// ============================================
// HUB SETTINGS FUNCTIONS
// ============================================

/**
 * Load hub settings data
 */
async function loadHubSettings() {
    try {
        showLoading();
        
        const settings = await getHubLocation();
        
        // Update display
        if (currentHubName) currentHubName.textContent = settings.hub_name;
        if (currentLatitude) currentLatitude.textContent = settings.latitude;
        if (currentLongitude) currentLongitude.textContent = settings.longitude;
        if (currentRadius) currentRadius.textContent = `${settings.radius_meters} meter`;
        if (currentUpdatedAt) {
            const date = new Date(settings.updated_at);
            currentUpdatedAt.textContent = date.toLocaleString('id-ID', {
                dateStyle: 'long',
                timeStyle: 'short',
                timeZone: 'Asia/Jakarta'
            });
        }
        
        // Update form
        if (hubNameInput) hubNameInput.value = settings.hub_name;
        if (latitudeInput) latitudeInput.value = settings.latitude;
        if (longitudeInput) longitudeInput.value = settings.longitude;
        if (radiusInput) radiusInput.value = settings.radius_meters;
        
        hideLoading();
        debugLog('Hub settings loaded:', settings);
        
    } catch (error) {
        errorLog('Failed to load hub settings', error);
        hideLoading();
        showNotification('Gagal memuat pengaturan lokasi: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle hub location form submit
 */
async function handleHubLocationSubmit(e) {
    e.preventDefault();
    
    const hubName = hubNameInput.value.trim();
    const latitude = parseFloat(latitudeInput.value);
    const longitude = parseFloat(longitudeInput.value);
    const radius = parseInt(radiusInput.value);
    
    // Validation
    if (!hubName) {
        showNotification('Nama hub tidak boleh kosong', 'error');
        return;
    }
    
    if (isNaN(latitude) || latitude < -90 || latitude > 90) {
        showNotification('Latitude harus antara -90 sampai 90', 'error');
        return;
    }
    
    if (isNaN(longitude) || longitude < -180 || longitude > 180) {
        showNotification('Longitude harus antara -180 sampai 180', 'error');
        return;
    }
    
    if (isNaN(radius) || radius < 50 || radius > 10000) {
        showNotification('Radius harus antara 50 sampai 10000 meter', 'error');
        return;
    }
    
    try {
        showLoading();
        
        await updateHubLocation({
            hub_name: hubName,
            latitude: latitude,
            longitude: longitude,
            radius_meters: radius,
            updated_by: 'Admin'
        });
        
        hideLoading();
        showNotification('✅ Lokasi hub berhasil diupdate!', 'success');
        
        // Reload settings to reflect changes
        await loadHubSettings();
        
    } catch (error) {
        errorLog('Failed to update hub location', error);
        hideLoading();
        showNotification('❌ Gagal mengupdate lokasi: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle get current GPS button click
 */
async function handleGetCurrentGPS() {
    try {
        showLoading();
        showNotification('📍 Mendapatkan lokasi GPS...', 'info');
        
        const position = await getCurrentPosition();
        
        // Fill form with current GPS
        if (latitudeInput) latitudeInput.value = position.latitude;
        if (longitudeInput) longitudeInput.value = position.longitude;
        
        hideLoading();
        showNotification(
            `✅ Lokasi GPS berhasil didapatkan!\nAkurasi: ${Math.round(position.accuracy)} meter`,
            'success'
        );
        
    } catch (error) {
        errorLog('Failed to get GPS position', error);
        hideLoading();
        showNotification('❌ Gagal mendapatkan lokasi GPS: ' + error.message, 'error');
    }
}

// ============================================
// EMPLOYEE DATA MANAGEMENT
// ============================================

let employeeDataTab, addEmployeeForm, employeeDataBody, searchEmployeeDataInput;
let allEmployeesDataCache = [];

/**
 * Initialize employee data tab elements
 */
function initEmployeeDataTab() {
    employeeDataTab = document.getElementById('employee-data-tab');
    addEmployeeForm = document.getElementById('add-employee-form');
    employeeDataBody = document.getElementById('employee-data-body');
    searchEmployeeDataInput = document.getElementById('search-employee-data');
    
    // CSV upload elements
    const csvUploadInput = document.getElementById('csv-upload-input');
    const downloadTemplateBtn = document.getElementById('download-template-btn');
    const syncEmployeesBtn = document.getElementById('sync-employees-btn');
    
    if (addEmployeeForm) {
        addEmployeeForm.addEventListener('submit', handleAddEmployee);
    }
    
    if (searchEmployeeDataInput) {
        searchEmployeeDataInput.addEventListener('input', handleSearchEmployeeData);
    }
    
    if (csvUploadInput) {
        csvUploadInput.addEventListener('change', handleCSVUpload);
    }
    
    if (downloadTemplateBtn) {
        downloadTemplateBtn.addEventListener('click', downloadCSVTemplate);
    }
    
    if (syncEmployeesBtn) {
        syncEmployeesBtn.addEventListener('click', handleSyncEmployees);
    }
}

/**
 * Load all employee data
 */
async function loadAllEmployeesData() {
    try {
        showLoading('Memuat data karyawan...');
        allEmployeesDataCache = await getAllEmployeesData();
        renderEmployeeDataTable(allEmployeesDataCache);
        hideLoading();
    } catch (error) {
        hideLoading();
        errorLog('Failed to load employee data', error);
        showNotification('Gagal memuat data karyawan: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle add employee form submission
 */
async function handleAddEmployee(e) {
    e.preventDefault();
    
    const employeeId = document.getElementById('new-employee-id').value.trim();
    const name = document.getElementById('new-employee-name').value.trim();
    const role = document.getElementById('new-employee-role').value;
    
    if (!employeeId || !name || !role) {
        showNotification('Employee ID, Nama, dan Role wajib diisi!', 'error');
        return;
    }
    
    try {
        showLoading('Menambahkan karyawan...');
        
        await addEmployee({
            employee_id: employeeId,
            name: name,
            role: role
        });
        
        hideLoading();
        showNotification(`Karyawan ${name} berhasil ditambahkan!`, 'success');
        
        // Reset form
        addEmployeeForm.reset();
        
        // Reload data
        await loadAllEmployeesData();
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to add employee', error);
        showNotification('Gagal menambahkan karyawan: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Render employee data table
 */
function renderEmployeeDataTable(data) {
    if (!employeeDataBody) return;
    employeeDataBody.innerHTML = '';
    
    if (data.length === 0) {
        employeeDataBody.innerHTML = `
            <tr>
                <td colspan="5" class="px-6 py-8 text-center text-gray-500">
                    Belum ada data karyawan
                </td>
            </tr>
        `;
        return;
    }
    
    data.forEach(emp => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        
        const statusBadge = emp.enrolled_status === 'enrolled' 
            ? '<span class="px-2 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800">✓ Enrolled</span>'
            : '<span class="px-2 py-1 text-xs font-semibold rounded-full bg-gray-100 text-gray-600">Belum Enrolled</span>';
        
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm font-medium text-gray-900">${escapeHtml(emp.employee_id)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm font-medium text-gray-900">${escapeHtml(emp.name)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm text-gray-900">${escapeHtml(emp.role)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                ${statusBadge}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm font-medium">
                <button class="text-red-600 hover:text-red-900 delete-employee-btn" data-id="${emp.employee_id}" data-name="${escapeHtml(emp.name)}">
                    Hapus
                </button>
            </td>
        `;
        
        const deleteBtn = row.querySelector('.delete-employee-btn');
        deleteBtn.addEventListener('click', () => handleDeleteEmployee(emp.employee_id, emp.name));
        
        employeeDataBody.appendChild(row);
    });
}

/**
 * Handle search employee data
 */
function handleSearchEmployeeData() {
    const searchTerm = searchEmployeeDataInput.value.toLowerCase().trim();
    
    if (!searchTerm) {
        renderEmployeeDataTable(allEmployeesDataCache);
        return;
    }
    
    const filtered = allEmployeesDataCache.filter(emp =>
        emp.name.toLowerCase().includes(searchTerm) ||
        emp.employee_id.toLowerCase().includes(searchTerm) ||
        (emp.role && emp.role.toLowerCase().includes(searchTerm)) ||
        (emp.phone && emp.phone.includes(searchTerm))
    );
    
    renderEmployeeDataTable(filtered);
}

/**
 * Handle delete employee
 */
async function handleDeleteEmployee(employeeId, name) {
    if (!confirm(`Hapus karyawan ${name}?`)) return;
    
    try {
        showLoading('Menghapus karyawan...');
        await deleteEmployeeData(employeeId);
        hideLoading();
        showNotification(`Karyawan ${name} berhasil dihapus`, 'success');
        await loadAllEmployeesData();
    } catch (error) {
        hideLoading();
        errorLog('Failed to delete employee', error);
        showNotification('Gagal menghapus karyawan: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Download CSV template for bulk upload
 */
function downloadCSVTemplate() {
    const csvContent = 'Employee ID,Nama,Role\n' +
                       'EMP001,John Doe,Rider Dedicated\n' +
                       'EMP002,Jane Smith,Rider Plus\n' +
                       'EMP003,Bob Johnson,Driver Dedicated';
    
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    
    link.setAttribute('href', url);
    link.setAttribute('download', 'template_employee_upload.csv');
    link.style.visibility = 'hidden';
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    showNotification('Template CSV berhasil diunduh!', 'success');
}

/**
 * Handle CSV file upload
 */
async function handleCSVUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    // Show file info
    const fileInfo = document.getElementById('csv-file-info');
    if (fileInfo) {
        fileInfo.textContent = `📄 File: ${file.name} (${(file.size / 1024).toFixed(2)} KB)`;
        fileInfo.classList.remove('hidden');
    }
    
    try {
        const text = await file.text();
        const employees = parseCSV(text);
        
        if (employees.length === 0) {
            showNotification('File CSV kosong atau format tidak valid!', 'error');
            return;
        }
        
        // Confirm upload
        const confirmed = confirm(
            `Akan mengupload ${employees.length} karyawan.\n\n` +
            `Preview:\n` +
            employees.slice(0, 3).map(e => `- ${e.employee_id}: ${e.name} (${e.role})`).join('\n') +
            (employees.length > 3 ? `\n... dan ${employees.length - 3} lainnya` : '') +
            `\n\nLanjutkan?`
        );
        
        if (!confirmed) {
            event.target.value = ''; // Reset file input
            return;
        }
        
        // Show progress
        const progressDiv = document.getElementById('csv-upload-progress');
        const progressBar = document.getElementById('csv-progress-bar');
        const progressText = document.getElementById('csv-progress-text');
        
        if (progressDiv) progressDiv.classList.remove('hidden');
        if (progressBar) progressBar.style.width = '50%';
        if (progressText) progressText.textContent = 'Mengupload...';
        
        // Upload
        showLoading('Mengupload karyawan...');
        const result = await bulkAddEmployees(employees);
        hideLoading();
        
        // Hide progress
        if (progressDiv) progressDiv.classList.add('hidden');
        if (progressBar) progressBar.style.width = '0%';
        
        // Show result
        let message = `Upload selesai!\n\n`;
        message += `✅ Berhasil: ${result.success}\n`;
        message += `❌ Gagal: ${result.failed}\n`;
        
        if (result.errors && result.errors.length > 0) {
            message += `\nKesalahan:\n`;
            result.errors.slice(0, 5).forEach(err => {
                message += `- ${err.employee_id} (${err.name}): ${err.error}\n`;
            });
            if (result.errors.length > 5) {
                message += `... dan ${result.errors.length - 5} kesalahan lainnya`;
            }
        }
        
        alert(message);
        
        if (result.success > 0) {
            showNotification(`${result.success} karyawan berhasil ditambahkan!`, 'success');
            await loadAllEmployeesData();
        } else {
            showNotification('Tidak ada karyawan yang berhasil ditambahkan', 'error');
        }
        
    } catch (error) {
        hideLoading();
        errorLog('CSV upload failed', error);
        showNotification('Gagal mengupload CSV: ' + getErrorMessage(error), 'error');
    } finally {
        // Reset file input
        event.target.value = '';
        const fileInfo = document.getElementById('csv-file-info');
        if (fileInfo) {
            fileInfo.classList.add('hidden');
        }
    }
}

/**
 * Parse CSV text to employee array
 */
function parseCSV(text) {
    const lines = text.split('\n').map(line => line.trim()).filter(line => line);
    const employees = [];
    const validRoles = ['Rider Dedicated', 'Rider Plus', 'Rider Mitra', 'Driver Dedicated', 'Driver Mitra'];
    
    // Skip header (first line)
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        
        // Simple CSV parsing (handles basic cases)
        const parts = line.split(',').map(p => p.trim());
        
        if (parts.length < 3) continue; // Skip invalid lines
        
        const employeeId = parts[0];
        const name = parts[1];
        let role = parts[2];
        
        // Validate role
        if (!validRoles.includes(role)) {
            // Try to match partial role names
            if (role.toLowerCase().includes('rider dedicated')) role = 'Rider Dedicated';
            else if (role.toLowerCase().includes('rider plus')) role = 'Rider Plus';
            else if (role.toLowerCase().includes('rider mitra')) role = 'Rider Mitra';
            else if (role.toLowerCase().includes('driver dedicated')) role = 'Driver Dedicated';
            else if (role.toLowerCase().includes('driver mitra')) role = 'Driver Mitra';
            else role = 'Rider Dedicated'; // Default
        }
        
        if (employeeId && name) {
            employees.push({
                employee_id: employeeId,
                name: name,
                role: role
            });
        }
    }
    
    return employees;
}

/**
 * Handle sync employees button click
 */
async function handleSyncEmployees() {
    try {
        const confirmed = confirm(
            'Sinkronkan Data Karyawan dengan Karyawan Terdaftar?\n\n' +
            'Proses ini akan:\n' +
            '- Match berdasarkan Employee ID\n' +
            '- Update nama di "Karyawan Terdaftar" sesuai "Data Karyawan"\n' +
            '- Update status enrolled di "Data Karyawan"\n' +
            '- Link kedua tabel\n\n' +
            'Lanjutkan?'
        );
        
        if (!confirmed) return;
        
        showLoading('Sinkronisasi data...');
        
        const result = await syncEmployeesWithUsers();
        
        hideLoading();
        
        let message = `Sinkronisasi selesai!\n\n`;
        message += `✅ Matched: ${result.matched} karyawan\n`;
        message += `📝 Nama diupdate: ${result.nameUpdated}\n`;
        message += `🔗 Linked: ${result.linkedEmployees}\n`;
        
        if (result.errors && result.errors.length > 0) {
            message += `\n⚠️ Errors: ${result.errors.length}\n`;
            result.errors.forEach(err => {
                message += `- ${err.employee_id}: ${err.error}\n`;
            });
        }
        
        alert(message);
        showNotification(`Sinkronisasi berhasil: ${result.matched} matched, ${result.nameUpdated} names updated`, 'success');
        
        // Reload employee data
        await loadAllEmployeesData();
        
    } catch (error) {
        hideLoading();
        errorLog('Sync failed', error);
        showNotification('Gagal sinkronisasi: ' + getErrorMessage(error), 'error');
    }
}

// ============================================
// ROSTER SCHEDULE MANAGEMENT
// ============================================

let rosterDateInput;
let selectedEmployees = {}; // Track selected employees by role
let allEmployeesCache = []; // Cache all employees
let currentRosterAttendanceData = null; // Store roster attendance data for modal

// ============================================
// OFF SCHEDULE STATE
// ============================================

let offScheduleRoleFilter, refreshOffScheduleBtn;
let offScheduleData = []; // All off schedule entries
let currentOffDay = null; // Currently selected day for adding employee
let currentDistrict = ''; // Track current district being edited

/**
 * Initialize roster tab elements
 */
function initRosterTab() {
    rosterTab = document.getElementById('roster-tab');
    rosterDateInput = document.getElementById('roster-date');
    
    const loadDataBtn = document.getElementById('load-roster-data-btn');
    const copyYesterdayBtn = document.getElementById('copy-yesterday-btn');
    const exportImageBtn = document.getElementById('export-image-btn');
    const saveRosterBtn = document.getElementById('save-roster-btn');
    const addEmployeeBtns = document.querySelectorAll('.add-employee-btn');
    const closeModalBtn = document.getElementById('close-modal-btn');
    const modal = document.getElementById('employee-select-modal');
    
    // Roster Pending Card Click Listener
    const rosterPendingCard = document.getElementById('roster-pending-card');
    if (rosterPendingCard) {
        rosterPendingCard.addEventListener('click', showRosterPendingModal);
    }
    
    // Roster Pending Modal Close Listeners
    const closeRosterPendingModal = document.getElementById('close-roster-pending-modal');
    const closeRosterPendingModalBtn = document.getElementById('close-roster-pending-modal-btn');
    if (closeRosterPendingModal) {
        closeRosterPendingModal.addEventListener('click', hideRosterPendingModal);
    }
    if (closeRosterPendingModalBtn) {
        closeRosterPendingModalBtn.addEventListener('click', hideRosterPendingModal);
    }
    
    // Set default date (tomorrow in WIB)
    if (rosterDateInput) {
        const todayWIB = getTodayWIB(); // YYYY-MM-DD in WIB
        const parts = todayWIB.split('-');
        const todayDate = new Date(Date.UTC(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2])));
        todayDate.setUTCDate(todayDate.getUTCDate() + 1);
        const y = todayDate.getUTCFullYear();
        const m = String(todayDate.getUTCMonth() + 1).padStart(2, '0');
        const d = String(todayDate.getUTCDate()).padStart(2, '0');
        rosterDateInput.value = `${y}-${m}-${d}`;
        
        // Auto-load roster when date changes
        rosterDateInput.addEventListener('change', async () => {
            await handleLoadRosterData();
        });
        
        // DON'T auto-load on init - use lazy loading when tab is clicked
        // Data will be loaded by switchTab() when roster tab is first opened
    }
    
    // Load data button (keep for manual refresh)
    if (loadDataBtn) {
        loadDataBtn.addEventListener('click', handleLoadRosterData);
    }
    
    // Copy yesterday button
    if (copyYesterdayBtn) {
        copyYesterdayBtn.addEventListener('click', handleCopyYesterday);
    }
    
    // Copy from custom date button
    const copyCustomDateBtn = document.getElementById('copy-custom-date-btn');
    if (copyCustomDateBtn) {
        copyCustomDateBtn.addEventListener('click', handleCopyCustomDate);
    }
    
    // Export to image button
    if (exportImageBtn) {
        exportImageBtn.addEventListener('click', handleExportToImage);
    }
    
    // Save roster button
    if (saveRosterBtn) {
        saveRosterBtn.addEventListener('click', handleSaveRoster);
    }
    
    // Add employee buttons
    addEmployeeBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            const role = e.target.getAttribute('data-role');
            const district = e.target.getAttribute('data-district');
            openEmployeeModal(role, district);
        });
    });
    
    // Close modal
    if (closeModalBtn) {
        closeModalBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
        });
    }
    
    // Cancel modal button
    const cancelModalBtn = document.getElementById('cancel-modal-btn');
    if (cancelModalBtn) {
        cancelModalBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
        });
    }
    
    // Add selected employees button (in modal footer)
    const addSelectedEmployeesBtn = document.getElementById('add-selected-employees-btn');
    if (addSelectedEmployeesBtn) {
        addSelectedEmployeesBtn.addEventListener('click', () => {
            // Get current role and district from modal state
            const modalTitle = modal.querySelector('h3');
            if (!modalTitle) return;
            
            // Parse role and district from title like "Pilih Karyawan - Rider Dedicated (SOKO)"
            const titleText = modalTitle.textContent;
            const match = titleText.match(/Pilih Karyawan - (.+) \((.+)\)/);
            
            if (match) {
                const role = match[1].trim();
                const district = match[2].trim();
                addSelectedEmployees(role, district);
            } else {
                console.error('[Roster] Could not parse role/district from modal title:', titleText);
                showNotification('Error: Tidak dapat mendeteksi role/district', 'error');
            }
        });
    }

    
    // Disable close modal on outside click (removed for better UX)
    // Users must explicitly click X or "Tambahkan yang Dipilih" button
    
    // Load all employees
    loadAllEmployeesForRoster();
    
    // Initialize empty roster with districts
    selectedEmployees = {
        'Rider Dedicated': { 'SOKO': [] },
        'Driver Dedicated': { 'SOKO': [] },
        'Driver Mitra': { 'SOKO': [] },
        'Rider Plus': { 'SOKO': [] },
        'Rider Mitra': { 'SOKO': [] }
    };
}

/**
 * Load all employees for roster
 */
async function loadAllEmployeesForRoster() {
    try {
        allEmployeesCache = await getAllEmployeesData();
        debugLog(`Loaded ${allEmployeesCache.length} employees for roster`);
    } catch (error) {
        errorLog('Failed to load employees for roster', error);
        showNotification('Gagal memuat data karyawan', 'error');
    }
}

/**
 * Open employee selection modal
 */
function openEmployeeModal(role, district) {
    currentDistrict = district; // Store the district
    const modal = document.getElementById('employee-select-modal');
    const modalList = document.getElementById('modal-employee-list');
    const searchInput = document.getElementById('modal-search-employee');
    const modalTitle = modal.querySelector('h3');
    
    if (!modal || !modalList) return;
    
    // Update modal title with district
    if (modalTitle) {
        modalTitle.textContent = `Pilih Karyawan - ${role} (${district})`;
    }
    
    // Filter employees by role
    let filteredEmployees = allEmployeesCache;
    filteredEmployees = allEmployeesCache.filter(emp => emp.role === role);
    
    // Render employee checkboxes
    modalList.innerHTML = '';
    if (filteredEmployees.length === 0) {
        modalList.innerHTML = '<p class="text-gray-500 text-center py-4">Tidak ada karyawan dengan role ini</p>';
    } else {
        filteredEmployees.forEach(emp => {
            const isSelected = isEmployeeInRoster(emp.employee_id);
            const div = document.createElement('div');
            div.className = 'flex items-center gap-3 p-2 hover:bg-gray-50 rounded';
            div.innerHTML = `
                <input type="checkbox" 
                       id="emp-${emp.employee_id}" 
                       value="${emp.employee_id}"
                       data-name="${escapeHtml(emp.name)}"
                       data-role="${escapeHtml(emp.role)}"
                       ${isSelected ? 'checked disabled' : ''}
                       class="w-4 h-4">
                <label for="emp-${emp.employee_id}" class="flex-1 cursor-pointer">
                    <span class="font-medium">${escapeHtml(emp.name)}</span>
                    <span class="text-sm text-gray-500">(${escapeHtml(emp.employee_id)})</span>
                </label>
            `;
            modalList.appendChild(div);
        });
    }
    
    // Add button
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'w-full mt-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg';
    addBtn.textContent = '✅ Tambahkan yang Dipilih';
    addBtn.onclick = () => addSelectedEmployees(role, district);
    modalList.appendChild(addBtn);
    
    // Search functionality
    if (searchInput) {
        searchInput.value = '';
        searchInput.oninput = (e) => {
            const query = e.target.value.toLowerCase();
            modalList.querySelectorAll('div').forEach(div => {
                const text = div.textContent.toLowerCase();
                div.style.display = text.includes(query) ? 'flex' : 'none';
            });
        };
    }
    
    // Show modal
    modal.classList.remove('hidden');
}

/**
 * Check if employee already in roster
 */
function isEmployeeInRoster(employeeId) {
    for (const role in selectedEmployees) {
        if (typeof selectedEmployees[role] === 'object' && !Array.isArray(selectedEmployees[role])) {
            // New structure with districts
            for (const district in selectedEmployees[role]) {
                if (selectedEmployees[role][district].some(emp => emp.employee_id === employeeId)) {
                    return true;
                }
            }
        } else if (Array.isArray(selectedEmployees[role])) {
            // Old structure (backward compatibility)
            if (selectedEmployees[role].some(emp => emp.employee_id === employeeId)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Add selected employees to roster
 */
async function addSelectedEmployees(targetRole, targetDistrict) {
    const modal = document.getElementById('employee-select-modal');
    const checkboxes = modal.querySelectorAll('input[type="checkbox"]:checked:not(:disabled)');
    
    // Get selected date from roster
    const rosterDate = rosterDateInput ? rosterDateInput.value : null;
    
    if (!rosterDate) {
        showNotification('Pilih tanggal roster terlebih dahulu', 'error');
        return;
    }
    
    // Array to hold employees that need confirmation
    const employeesNeedingConfirmation = [];
    const employeesToAdd = [];
    
    // Check each employee for off schedule
    for (const cb of checkboxes) {
        const employeeId = cb.value;
        const name = cb.getAttribute('data-name');
        const role = cb.getAttribute('data-role');
        
        const empData = {
            employeeId,
            name,
            role,
            targetDistrict
        };
        
        try {
            // Check if employee has off schedule on this date
            const offCheck = await checkEmployeeOffOnDate(employeeId, rosterDate);
            
            if (offCheck && offCheck.is_off) {
                // Employee has off schedule on this date
                employeesNeedingConfirmation.push(empData);
            } else {
                // Employee OK to add
                employeesToAdd.push(empData);
            }
        } catch (error) {
            // If check fails, proceed without confirmation
            console.error('Failed to check off schedule:', error);
            employeesToAdd.push(empData);
        }
    }
    
    // If no confirmation needed, add all directly
    if (employeesNeedingConfirmation.length === 0) {
        addEmployeesToRoster(employeesToAdd, targetRole, targetDistrict);
        modal.classList.add('hidden');
        showNotification(`${employeesToAdd.length} karyawan ditambahkan ke ${targetDistrict}`, 'success');
        return;
    }
    
    // Show confirmation modal for employees with off schedule
    showOffScheduleConfirmation(employeesNeedingConfirmation, employeesToAdd, targetRole, targetDistrict, modal);
}

/**
 * Show confirmation modal for employees with off schedule
 */
function showOffScheduleConfirmation(employeesWithOff, employeesOk, targetRole, targetDistrict, employeeModal) {
    // Create confirmation modal HTML if it doesn't exist
    let confirmModal = document.getElementById('off-schedule-confirm-modal');
    
    if (!confirmModal) {
        confirmModal = document.createElement('div');
        confirmModal.id = 'off-schedule-confirm-modal';
        confirmModal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 hidden';
        confirmModal.innerHTML = `
            <div class="bg-white rounded-lg shadow-xl max-w-md w-full mx-4">
                <div class="p-6">
                    <h3 class="text-xl font-bold text-gray-900 mb-4">⚠️ Peringatan Jadwal Off</h3>
                    <div id="off-schedule-confirm-content" class="mb-6"></div>
                    <div class="flex gap-3 justify-end">
                        <button id="off-schedule-confirm-no" 
                                class="px-4 py-2 bg-gray-300 hover:bg-gray-400 text-gray-800 font-semibold rounded-lg transition">
                            Tidak
                        </button>
                        <button id="off-schedule-confirm-yes" 
                                class="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white font-semibold rounded-lg transition">
                            Ya, Tetap Masukkan
                        </button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(confirmModal);
    }
    
    // Build confirmation message
    const content = document.getElementById('off-schedule-confirm-content');
    const employeeNames = employeesWithOff.map(e => `<strong>${escapeHtml(e.name)}</strong>`).join(', ');
    
    content.innerHTML = `
        <p class="text-gray-700 mb-3">
            Karyawan berikut memiliki jadwal off pada hari ini:
        </p>
        <div class="bg-yellow-50 border border-yellow-300 rounded p-3 mb-3">
            <p class="text-sm">${employeeNames}</p>
        </div>
        <p class="text-gray-700 font-semibold">
            Yakin tetap ingin memasukkan ke roster?
        </p>
    `;
    
    // Handle button clicks
    const yesBtn = document.getElementById('off-schedule-confirm-yes');
    const noBtn = document.getElementById('off-schedule-confirm-no');
    
    yesBtn.onclick = () => {
        // Add all employees (including those with off schedule)
        const allEmployees = [...employeesOk, ...employeesWithOff];
        addEmployeesToRoster(allEmployees, targetRole, targetDistrict);
        confirmModal.classList.add('hidden');
        if (employeeModal) employeeModal.classList.add('hidden');
        showNotification(`${allEmployees.length} karyawan ditambahkan ke ${targetDistrict} (termasuk ${employeesWithOff.length} dengan jadwal off)`, 'success');
    };
    
    noBtn.onclick = () => {
        // Add only employees without off schedule
        if (employeesOk.length > 0) {
            addEmployeesToRoster(employeesOk, targetRole, targetDistrict);
            showNotification(`${employeesOk.length} karyawan ditambahkan ke ${targetDistrict}`, 'success');
        }
        confirmModal.classList.add('hidden');
        if (employeeModal) employeeModal.classList.add('hidden');
    };
    
    // Show confirmation modal
    confirmModal.classList.remove('hidden');
}

/**
 * Helper function to add employees to roster data structure
 */
function addEmployeesToRoster(employees, targetRole, targetDistrict) {
    employees.forEach(emp => {
        const role = emp.role;
        
        // Initialize structure if needed
        if (!selectedEmployees[role]) {
            selectedEmployees[role] = { 'SOKO': [] };
        }
        
        // Ensure district structure exists
        if (typeof selectedEmployees[role] === 'object' && !selectedEmployees[role][targetDistrict]) {
            selectedEmployees[role][targetDistrict] = [];
        }
        
        // Add to the specific district
        if (typeof selectedEmployees[role] === 'object' && selectedEmployees[role][targetDistrict]) {
            selectedEmployees[role][targetDistrict].push({
                employee_id: emp.employeeId,
                name: emp.name,
                role: role,
                district: targetDistrict
            });
        }
    });
    
    // Update UI
    renderRosterColumns();
    updateSummary();
}

/**
 * Render roster columns with names
 */
function renderRosterColumns() {
    const districts = ['SOKO'];
    
    // Rider Dedicated
    districts.forEach(district => {
        const listId = `dedicated-${district.toLowerCase()}-list`;
        const listElem = document.getElementById(listId);
        if (listElem) {
            const employees = selectedEmployees['Rider Dedicated']?.[district] || [];
            listElem.innerHTML = renderEmployeeNames(employees, district);
        }
    });
    
    // Update Rider Dedicated count
    const dedicatedCount = document.getElementById('dedicated-count');
    if (dedicatedCount) {
        const total = districts.reduce((sum, d) => sum + (selectedEmployees['Rider Dedicated']?.[d]?.length || 0), 0);
        dedicatedCount.textContent = total;
    }
    
    // Driver Dedicated
    districts.forEach(district => {
        const listId = `driver-dedicated-${district.toLowerCase()}-list`;
        const listElem = document.getElementById(listId);
        if (listElem) {
            const employees = selectedEmployees['Driver Dedicated']?.[district] || [];
            listElem.innerHTML = renderEmployeeNames(employees, district);
        }
    });

    // Update Driver Dedicated count
    const driverDedicatedCount = document.getElementById('driver-dedicated-count');
    if (driverDedicatedCount) {
        const total = districts.reduce((sum, d) => sum + (selectedEmployees['Driver Dedicated']?.[d]?.length || 0), 0);
        driverDedicatedCount.textContent = total;
    }

    // Driver Mitra
    districts.forEach(district => {
        const listId = `driver-mitra-${district.toLowerCase()}-list`;
        const listElem = document.getElementById(listId);
        if (listElem) {
            const employees = selectedEmployees['Driver Mitra']?.[district] || [];
            listElem.innerHTML = renderEmployeeNames(employees, district);
        }
    });

    // Update Driver Mitra count
    const driverMitraCount = document.getElementById('driver-mitra-count');
    if (driverMitraCount) {
        const total = districts.reduce((sum, d) => sum + (selectedEmployees['Driver Mitra']?.[d]?.length || 0), 0);
        driverMitraCount.textContent = total;
    }
    
    // Rider Plus
    districts.forEach(district => {
        const listId = `plus-${district.toLowerCase()}-list`;
        const listElem = document.getElementById(listId);
        if (listElem) {
            const employees = selectedEmployees['Rider Plus']?.[district] || [];
            listElem.innerHTML = renderEmployeeNames(employees, district);
        }
    });
    
    // Update Rider Plus count
    const plusCount = document.getElementById('plus-count');
    if (plusCount) {
        const total = districts.reduce((sum, d) => sum + (selectedEmployees['Rider Plus']?.[d]?.length || 0), 0);
        plusCount.textContent = total;
    }
    
    // Rider Mitra
    districts.forEach(district => {
        const listId = `mitra-${district.toLowerCase()}-list`;
        const listElem = document.getElementById(listId);
        if (listElem) {
            const employees = selectedEmployees['Rider Mitra']?.[district] || [];
            listElem.innerHTML = renderEmployeeNames(employees, district);
        }
    });
    
    // Update Rider Mitra count
    const mitraCount = document.getElementById('mitra-count');
    if (mitraCount) {
        const total = districts.reduce((sum, d) => sum + (selectedEmployees['Rider Mitra']?.[d]?.length || 0), 0);
        mitraCount.textContent = total;
    }
}

/**
 * Render employee names as HTML
 */
function renderEmployeeNames(employees, district) {
    if (employees.length === 0) {
        return '<p class="text-xs text-gray-400 text-center py-2">Kosong</p>';
    }
    
    return employees.map(emp => `
        <div class="flex items-center justify-between py-1 px-1 hover:bg-white hover:bg-opacity-70 rounded text-xs">
            <span class="font-medium flex-1 break-words pr-1">${escapeHtml(emp.name)}</span>
            <button class="roster-delete-btn text-red-500 hover:text-red-700 ml-1 flex-shrink-0" onclick="removeFromRoster('${emp.employee_id}', '${emp.role}', '${district || emp.district}')">
                ✕
            </button>
        </div>
    `).join('');
}

/**
 * Remove employee from roster
 */
function removeFromRoster(employeeId, role, district) {
    if (!role || !district) {
        // Fallback: search all roles and districts
        for (const r in selectedEmployees) {
            if (typeof selectedEmployees[r] === 'object' && !Array.isArray(selectedEmployees[r])) {
                for (const d in selectedEmployees[r]) {
                    selectedEmployees[r][d] = selectedEmployees[r][d].filter(emp => emp.employee_id !== employeeId);
                }
            } else if (Array.isArray(selectedEmployees[r])) {
                selectedEmployees[r] = selectedEmployees[r].filter(emp => emp.employee_id !== employeeId);
            }
        }
    } else {
        // Remove from specific role and district
        if (selectedEmployees[role] && selectedEmployees[role][district]) {
            selectedEmployees[role][district] = selectedEmployees[role][district].filter(emp => emp.employee_id !== employeeId);
        }
    }
    
    renderRosterColumns();
    updateSummary();
}

/**
 * Update summary cards
 */
function updateSummary(attendanceData = null) {
    const totalElem = document.getElementById('summary-total');
    const clockedElem = document.getElementById('summary-clocked');
    const pendingElem = document.getElementById('summary-pending');
    const ded2whElem = document.getElementById('summary-ded2wh');
    const ded4whElem = document.getElementById('summary-ded4wh');
    
    let total = 0;
    let ded2wh = 0;
    let ded4wh = 0;
    
    const districts = ['SOKO'];
    
    // Count all employees
    for (const role in selectedEmployees) {
        if (typeof selectedEmployees[role] === 'object' && !Array.isArray(selectedEmployees[role])) {
            // New structure with districts
            districts.forEach(district => {
                const count = selectedEmployees[role][district]?.length || 0;
                total += count;
                
                if (role === 'Rider Dedicated') {
                    ded2wh += count;
                } else if (role === 'Driver Dedicated' || role === 'Driver Mitra') {
                    ded4wh += count;
                }
            });
        } else if (Array.isArray(selectedEmployees[role])) {
            // Old structure (backward compatibility)
            total += selectedEmployees[role].length;
            if (role === 'Rider Dedicated') {
                ded2wh += selectedEmployees[role].length;
            } else if (role === 'Driver Dedicated' || role === 'Driver Mitra') {
                ded4wh += selectedEmployees[role].length;
            }
        }
    }
    
    if (totalElem) totalElem.textContent = total;
    if (ded2whElem) ded2whElem.textContent = ded2wh;
    if (ded4whElem) ded4whElem.textContent = ded4wh;
    
    // Update attendance data if provided
    if (attendanceData && attendanceData.summary) {
        if (clockedElem) clockedElem.textContent = attendanceData.summary.clocked_in || 0;
        if (pendingElem) pendingElem.textContent = attendanceData.summary.not_clocked_in || 0;
    } else {
        // Default: assume no one has clocked in yet
        if (clockedElem) clockedElem.textContent = '0';
        if (pendingElem) pendingElem.textContent = total;
    }
}



/**
 * Handle export roster to image
 */
async function handleExportToImage() {
    const date = rosterDateInput.value;
    if (!date) {
        showNotification('Pilih tanggal terlebih dahulu', 'error');
        return;
    }
    
    // Check if roster has data
    let hasData = false;
    const districts = ['SOKO'];
    for (const role in selectedEmployees) {
        if (typeof selectedEmployees[role] === 'object' && !Array.isArray(selectedEmployees[role])) {
            districts.forEach(district => {
                if (selectedEmployees[role][district] && selectedEmployees[role][district].length > 0) {
                    hasData = true;
                }
            });
        }
    }
    
    if (!hasData) {
        showNotification('Tidak ada roster untuk di-export. Silakan load atau buat roster terlebih dahulu.', 'error');
        return;
    }
    
    try {
        showLoading('Membuat image...');
        
        const container = document.getElementById('roster-export-container');
        const header = document.getElementById('roster-export-header');
        const dateElement = document.getElementById('roster-export-date');
        
        // Hide delete buttons and add buttons for export
        const deleteButtons = container.querySelectorAll('.roster-delete-btn');
        const addButtons = container.querySelectorAll('.add-employee-btn');
        
        deleteButtons.forEach(btn => btn.style.display = 'none');
        addButtons.forEach(btn => btn.style.display = 'none');
        
        // Show header for export
        if (header) header.style.display = 'block';
        
        // Format date for display
        const dateObj = new Date(date);
        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        const formattedDate = dateObj.toLocaleDateString('id-ID', options);
        if (dateElement) dateElement.textContent = formattedDate;
        
        // Wait a bit for rendering
        await new Promise(resolve => setTimeout(resolve, 200));
        
        // Capture with html2canvas
        const canvas = await html2canvas(container, {
            backgroundColor: '#ffffff',
            scale: 2, // Higher quality
            logging: false,
            useCORS: true,
            allowTaint: true,
            windowWidth: container.scrollWidth,
            windowHeight: container.scrollHeight
        });
        
        // Show buttons back
        deleteButtons.forEach(btn => btn.style.display = '');
        addButtons.forEach(btn => btn.style.display = '');
        
        // Hide header after export
        if (header) header.style.display = 'none';
        
        // Convert to blob and download
        canvas.toBlob((blob) => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            const filename = `Roster_SPX_Soko_${date.replace(/-/g, '')}.png`;
            
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            
            hideLoading();
            showNotification(`✅ Roster berhasil di-export: ${filename}`, 'success');
        });
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to export roster to image', error);
        showNotification('Gagal export roster: ' + error.message, 'error');
        
        // Make sure to restore buttons if error occurs
        const container = document.getElementById('roster-export-container');
        const deleteButtons = container.querySelectorAll('.roster-delete-btn');
        const addButtons = container.querySelectorAll('.add-employee-btn');
        deleteButtons.forEach(btn => btn.style.display = '');
        addButtons.forEach(btn => btn.style.display = '');
    }
}

/**
 * Handle copy roster from yesterday
 */
async function handleCopyYesterday() {
    const currentDate = rosterDateInput.value;
    if (!currentDate) {
        showNotification('Pilih tanggal terlebih dahulu', 'error');
        return;
    }
    
    // Calculate yesterday's date
    const selectedDate = new Date(currentDate + 'T00:00:00+07:00');
    selectedDate.setDate(selectedDate.getDate() - 1);
    const yesterdayDate = selectedDate.toISOString().split('T')[0];
    
    // Call common copy function
    await copyRosterFromDate(yesterdayDate, currentDate);
}

/**
 * Handle copy roster from custom date - show date picker modal
 */
async function handleCopyCustomDate() {
    const currentDate = rosterDateInput.value;
    if (!currentDate) {
        showNotification('Pilih tanggal tujuan terlebih dahulu', 'error');
        return;
    }
    
    // Set max date to today (can't copy from future)
    const today = getTodayWIB();
    copySourceDateInput.max = today;
    copySourceDateInput.value = ''; // Clear previous selection
    
    // Show target date
    copyTargetDateDisplay.textContent = `Akan di-copy ke: ${currentDate}`;
    
    // Show modal
    copyRosterDateModal.classList.remove('hidden');
    
    // Auto-focus on date input
    setTimeout(() => {
        copySourceDateInput.focus();
    }, 100);
}

/**
 * Copy roster from source date to target date (common function)
 */
async function copyRosterFromDate(sourceDate, targetDate) {
    // Confirm action
    const confirmed = confirm(
        `📋 KONFIRMASI COPY ROSTER\n\n` +
        `Dari tanggal: ${sourceDate}\n` +
        `Ke tanggal: ${targetDate}\n\n` +
        `Roster yang ada di ${targetDate} akan ditimpa (replaced).\n\n` +
        `Lanjutkan?`
    );
    
    if (!confirmed) return;
    
    try {
        showLoading(`Memuat roster ${sourceDate}...`);
        const response = await checkRosterAttendance(sourceDate);
        
        // Extract roster data from response
        const roster = response.data?.rostered || [];
        
        if (roster.length === 0) {
            hideLoading();
            showNotification(`Tidak ada roster di tanggal ${sourceDate}`, 'info');
            return;
        }
        
        // Clear current selection
        const districts = ['SOKO'];
        selectedEmployees = {
            'Rider Dedicated': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Driver Dedicated': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Driver Mitra': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Rider Plus': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Rider Mitra': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] }
        };
        
        // Populate from source roster
        roster.forEach(item => {
            const role = item.role;
            // Get district from API response (already saved in database)
            const district = item.district || 'SOKO';
            
            console.log(`[Copy Roster] ${item.employee_name} (${item.employee_id}) - Role: ${role}, District: ${district}`);
            
            if (!selectedEmployees[role]) {
                selectedEmployees[role] = { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] };
            }
            
            if (!selectedEmployees[role][district]) {
                selectedEmployees[role][district] = [];
            }
            
            selectedEmployees[role][district].push({
                employee_id: item.employee_id,
                name: item.employee_name,
                role: role,
                district: district
            });
        });
        
        hideLoading();
        renderRosterColumns();
        updateSummary();
        
        showNotification(
            `✅ Roster berhasil di-copy dari ${sourceDate}: ${roster.length} karyawan\n\n` +
            `Jangan lupa klik "💾 Simpan Roster" untuk menyimpan!`,
            'success'
        );
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to copy roster', error);
        showNotification('Gagal copy roster: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle save roster
 */
async function handleSaveRoster() {
    const date = rosterDateInput.value;
    if (!date) {
        showNotification('Pilih tanggal terlebih dahulu', 'error');
        return;
    }
    
    // Collect all employee data with district info
    const employeeData = [];
    const districts = ['SOKO'];
    
    for (const role in selectedEmployees) {
        if (typeof selectedEmployees[role] === 'object' && !Array.isArray(selectedEmployees[role])) {
            // New structure with districts
            districts.forEach(district => {
                if (selectedEmployees[role][district]) {
                    selectedEmployees[role][district].forEach(emp => {
                        employeeData.push({
                            employee_id: emp.employee_id,
                            district: district
                        });
                    });
                }
            });
        } else if (Array.isArray(selectedEmployees[role])) {
            // Old structure (backward compatibility) - default to SOKO
            selectedEmployees[role].forEach(emp => {
                employeeData.push({
                    employee_id: emp.employee_id,
                    district: 'SOKO'
                });
            });
        }
    }
    
    if (employeeData.length === 0) {
        alert('⚠️ ROSTER KOSONG!\n\nBelum ada karyawan yang dipilih untuk roster.\n\nSilakan klik tombol "Tambah Karyawan" untuk memilih karyawan terlebih dahulu.');
        showNotification('Belum ada karyawan yang dipilih', 'error');
        return;
    }
    
    // Confirmation before save
    if (!confirm(`📋 KONFIRMASI SIMPAN ROSTER\n\nTanggal: ${date}\nJumlah karyawan: ${employeeData.length}\n\nApakah Anda yakin ingin menyimpan roster ini?\n\n(Data lama untuk tanggal ini akan diganti)`)) {
        console.log('[Roster Save] Cancelled by user');
        return;
    }
    
    try {
        showLoading('Menyimpan roster...');
        
        // Step 1: Delete existing roster for this date (REPLACE mode)
        try {
            await deleteRosterByDate(date);
            debugLog(`Deleted existing roster for ${date}`);
        } catch (deleteError) {
            // Continue even if delete fails (might be no existing roster)
            debugLog('No existing roster to delete or delete failed:', deleteError);
        }
        
        // Step 2: Save new roster with district data
        console.log('[Roster Save] Sending to API:', { date, employeeCount: employeeData.length, employees: employeeData });
        const saveResponse = await createRosterSchedule(date, employeeData);
        console.log('[Roster Save] API Response:', saveResponse);
        
        // Step 3: Fetch attendance data and update summary cards
        try {
            const response = await checkRosterAttendance(date);
            updateSummary(response); // Update with real attendance data
        } catch (attendanceError) {
            // If attendance check fails, update summary without attendance data
            debugLog('Failed to fetch attendance data:', attendanceError);
            updateSummary();
        }
        
        hideLoading();
        console.log('[Roster Save] ✅ SUCCESS - Roster saved to database');
        
        // Hide unsaved warning
        const warning = document.getElementById('unsaved-changes-warning');
        if (warning) warning.classList.add('hidden');
        
        // Show prominent success message
        showNotification(`✅ ROSTER TERSIMPAN KE DATABASE!\n${employeeData.length} karyawan untuk tanggal ${date}`, 'success');
        
        // Also show alert for extra confirmation
        alert(`✅ BERHASIL!\n\nRoster telah tersimpan ke database:\n• Tanggal: ${date}\n• Jumlah karyawan: ${employeeData.length}\n\nData sudah aman dan akan muncul di semua device.`);
    } catch (error) {
        hideLoading();
        errorLog('Failed to save roster', error);
        showNotification('Gagal menyimpan roster: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle load roster data
 */
async function handleLoadRosterData() {
    const date = rosterDateInput.value;
    if (!date) {
        showNotification('Pilih tanggal terlebih dahulu', 'error');
        return;
    }
    
    try {
        showLoading('Memuat roster...');
        const response = await checkRosterAttendance(date);
        hideLoading();
        
        // Extract roster data from response
        const roster = response.data?.rostered || [];
        
        // Clear current selection
        const districts = ['SOKO'];
        selectedEmployees = {
            'Rider Dedicated': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Driver Dedicated': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Driver Mitra': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Rider Plus': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Rider Mitra': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] }
        };
        
        if (roster.length === 0) {
            // No roster found - just show empty columns (no notification)
            renderRosterColumns();
            updateSummary();
            currentRosterAttendanceData = response; // Store for modal
            debugLog('No roster found for date:', date);
            return;
        }
        
        // Populate from loaded data
        roster.forEach(item => {
            const role = item.role;
            // Get district from database (district column)
            const district = item.district || 'SOKO'; // Fallback to SOKO if null
            
            if (!selectedEmployees[role]) {
                selectedEmployees[role] = { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] };
            }
            
            if (!selectedEmployees[role][district]) {
                selectedEmployees[role][district] = [];
            }
            
            selectedEmployees[role][district].push({
                employee_id: item.employee_id,
                name: item.employee_name,
                role: role,
                district: district
            });
        });
        
        renderRosterColumns();
        updateSummary(response); // Pass attendance data to updateSummary
        currentRosterAttendanceData = response; // Store for modal
        
        showNotification(`Roster dimuat: ${roster.length} karyawan`, 'success');
    } catch (error) {
        hideLoading();
        errorLog('Failed to load roster', error);
        
        // Even on error, show empty columns
        const districts = ['SOKO'];
        selectedEmployees = {
            'Rider Dedicated': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Driver Dedicated': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Driver Mitra': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Rider Plus': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] },
            'Rider Mitra': { 'SOKO': [], 'RENGEL': [], 'GRABAGAN': [] }
        };
        renderRosterColumns();
        updateSummary();
        
        showNotification('Gagal memuat roster: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Show roster pending modal (Belum Clock In)
 */
function showRosterPendingModal() {
    if (!currentRosterAttendanceData || !currentRosterAttendanceData.data || !currentRosterAttendanceData.data.not_clocked_in) {
        showNotification('Data roster belum tersedia. Silakan load roster terlebih dahulu.', 'error');
        return;
    }
    
    const modal = document.getElementById('roster-pending-modal');
    if (!modal) return;
    
    const pendingEmployees = currentRosterAttendanceData.data.not_clocked_in || [];
    const pendingCount = document.getElementById('roster-pending-count');
    const pendingList = document.getElementById('roster-pending-list');
    const dateLabel = document.getElementById('roster-pending-date-label');
    
    // Update date label
    if (dateLabel && rosterDateInput) {
        const selectedDate = new Date(rosterDateInput.value);
        const formattedDate = selectedDate.toLocaleDateString('id-ID', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
        dateLabel.textContent = `Tanggal: ${formattedDate}`;
    }
    
    // Update count
    if (pendingCount) {
        pendingCount.textContent = pendingEmployees.length;
    }
    
    // Render table
    if (pendingList) {
        renderRosterPendingList(pendingEmployees);
    }
    
    // Setup search
    setupRosterPendingSearch(pendingEmployees);
    
    // Show modal
    modal.classList.remove('hidden');
}

/**
 * Hide roster pending modal
 */
function hideRosterPendingModal() {
    const modal = document.getElementById('roster-pending-modal');
    if (modal) {
        modal.classList.add('hidden');
    }
}

/**
 * Setup search for roster pending modal
 */
function setupRosterPendingSearch(employees) {
    const searchInput = document.getElementById('search-roster-pending');
    
    if (!searchInput) return;
    
    // Clear previous value
    searchInput.value = '';
    
    // Remove previous event listeners by cloning
    const newSearchInput = searchInput.cloneNode(true);
    searchInput.parentNode.replaceChild(newSearchInput, searchInput);
    
    newSearchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        
        if (!query) {
            // Re-render all employees
            renderRosterPendingList(employees);
            return;
        }
        
        // Filter employees
        const filtered = employees.filter(emp => {
            const name = (emp.employee_name || '').toLowerCase();
            const id = (emp.employee_id || '').toLowerCase();
            const role = (emp.role || '').toLowerCase();
            
            return name.includes(query) || id.includes(query) || role.includes(query);
        });
        
        // Render filtered list
        renderRosterPendingList(filtered);
    });
}

/**
 * Render roster pending list
 */
function renderRosterPendingList(employees) {
    const pendingList = document.getElementById('roster-pending-list');
    if (!pendingList) return;
    
    pendingList.innerHTML = '';
    
    if (employees.length === 0) {
        pendingList.innerHTML = `
            <tr>
                <td colspan="5" class="px-4 py-8 text-center text-gray-500">
                    <svg class="w-12 h-12 mx-auto mb-4 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                    </svg>
                    Semua karyawan roster sudah clock in! 🎉
                </td>
            </tr>
        `;
        return;
    }
    
    employees.forEach((emp, index) => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        row.innerHTML = `
            <td class="px-4 py-3 text-sm text-gray-900 text-center">${index + 1}</td>
            <td class="px-4 py-3 text-sm font-medium text-gray-900">${escapeHtml(emp.employee_id)}</td>
            <td class="px-4 py-3 text-sm text-gray-900">${escapeHtml(emp.employee_name)}</td>
            <td class="px-4 py-3 text-sm text-gray-600">${escapeHtml(emp.role || '-')}</td>
            <td class="px-4 py-3">
                <span class="px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">
                    ✗ Belum Clock In
                </span>
            </td>
        `;
        pendingList.appendChild(row);
    });
}

/**
 * Handle load roster (Legacy table view - kept for backward compatibility)
 */
async function handleLoadRoster() {
    const date = viewRosterDateInput.value;
    
    if (!date) {
        showNotification('Pilih tanggal!', 'error');
        return;
    }
    
    try {
        showLoading('Memuat roster...');
        
        const roster = await getRosterSchedule(date, true);
        
        hideLoading();
        
        renderRosterTable(roster, date);
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to load roster', error);
        showNotification('Gagal memuat roster: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Render roster table with attendance status
 */
function renderRosterTable(data, date) {
    if (!rosterTableBody) return;
    
    rosterTableBody.innerHTML = '';
    
    if (data.length === 0) {
        rosterTableBody.innerHTML = `
            <tr>
                <td colspan="6" class="px-6 py-8 text-center text-gray-500">
                    Tidak ada roster untuk tanggal ${date}
                </td>
            </tr>
        `;
        
        if (rosterSummary) rosterSummary.classList.add('hidden');
        return;
    }
    
    // Update summary
    const clockedInCount = data.filter(r => r.attendance_status === 'clocked_in').length;
    const notClockedCount = data.length - clockedInCount;
    
    if (rosterTotal) rosterTotal.textContent = data.length;
    if (rosterClockedIn) rosterClockedIn.textContent = clockedInCount;
    if (rosterNotClocked) rosterNotClocked.textContent = notClockedCount;
    if (rosterSummary) rosterSummary.classList.remove('hidden');
    
    // Render rows
    data.forEach(roster => {
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        
        const statusBadge = roster.attendance_status === 'clocked_in'
            ? '<span class="px-2 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800">✓ Sudah Clock In</span>'
            : '<span class="px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">✗ Belum Clock In</span>';
        
        const clockInTime = roster.clock_in_time 
            ? formatTime(roster.clock_in_time)
            : '-';
        
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm font-medium text-gray-900">${escapeHtml(roster.employee_id)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm font-medium text-gray-900">${escapeHtml(roster.employee_name)}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="text-sm text-gray-900">${escapeHtml(roster.role || '-')}</span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                ${statusBadge}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600">
                ${clockInTime}
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm font-medium">
                <button class="text-red-600 hover:text-red-900 delete-roster-btn" 
                        data-id="${roster.roster_id}" 
                        data-name="${escapeHtml(roster.employee_name)}">
                    Hapus
                </button>
            </td>
        `;
        
        const deleteBtn = row.querySelector('.delete-roster-btn');
        deleteBtn.addEventListener('click', async () => {
            if (confirm(`Hapus ${roster.employee_name} dari roster?`)) {
                try {
                    showLoading('Menghapus dari roster...');
                    await deleteRosterEntry(roster.roster_id);
                    hideLoading();
                    showNotification('Berhasil dihapus dari roster', 'success');
                    await handleLoadRoster();
                } catch (error) {
                    hideLoading();
                    errorLog('Failed to delete roster', error);
                    showNotification('Gagal menghapus: ' + getErrorMessage(error), 'error');
                }
            }
        });
        
        rosterTableBody.appendChild(row);
    });
}


// ============================================
// OFF SCHEDULE TAB LOGIC
// ============================================

/**
 * Initialize off schedule tab elements
 */
async function initOffScheduleTab() {
    offScheduleTab = document.getElementById('off-schedule-tab');
    offScheduleRoleFilter = document.getElementById('off-schedule-role-filter');
    refreshOffScheduleBtn = document.getElementById('refresh-off-schedule-btn');
    
    if (!offScheduleTab) {
        console.warn('[OffSchedule] Tab element not found');
        return;
    }
    
    console.log('[OffSchedule] Initializing off schedule tab');
    
    // Role filter change event
    if (offScheduleRoleFilter) {
        offScheduleRoleFilter.addEventListener('change', () => {
            renderOffScheduleGrid();
        });
    }
    
    // Refresh button
    if (refreshOffScheduleBtn) {
        refreshOffScheduleBtn.addEventListener('click', loadOffScheduleData);
    }
    
    // Add employee buttons (for each day)
    const addOffEmployeeBtns = offScheduleTab.querySelectorAll('.add-off-employee-btn');
    console.log(`[OffSchedule] Found ${addOffEmployeeBtns.length} add buttons`);
    
    addOffEmployeeBtns.forEach(btn => {
        btn.addEventListener('click', async (e) => {
            const day = parseInt(e.target.getAttribute('data-day'));
            console.log(`[OffSchedule] Add button clicked for day ${day}`);
            
            // Ensure employees are loaded before opening modal
            if (!allEmployeesCache || allEmployeesCache.length === 0) {
                showLoading('Memuat data karyawan...');
                await loadAllEmployeesForRoster();
                hideLoading();
            }
            
            openOffEmployeeModal(day);
        });
    });
    
    // DON'T auto-load on init - use lazy loading when tab is clicked
    // Data will be loaded by switchTab() when off-schedule tab is first opened
}

/**
 * Load off schedule data from API
 */
async function loadOffScheduleData() {
    try {
        showLoading('Memuat jadwal off...');
        
        offScheduleData = await getOffSchedules();
        
        renderOffScheduleGrid();
        
        hideLoading();
        debugLog(`Loaded ${offScheduleData.length} off schedule entries`);
    } catch (error) {
        hideLoading();
        errorLog('Failed to load off schedule', error);
        showNotification('Gagal memuat jadwal off: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Render off schedule grid (7 days)
 */
function renderOffScheduleGrid() {
    const roleFilter = offScheduleRoleFilter ? offScheduleRoleFilter.value : 'all';
    
    // Filter data by role if selected
    let filteredData = offScheduleData;
    if (roleFilter !== 'all') {
        filteredData = offScheduleData.filter(item => item.role === roleFilter);
    }
    
    // Day names mapping
    const dayIds = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    
    // Clear all day lists first
    dayIds.forEach((dayId, index) => {
        const listId = `off-${dayId}-list`;
        const listElement = document.getElementById(listId);
        if (listElement) {
            listElement.innerHTML = '';
        }
    });
    
    // Populate each day
    for (let day = 1; day <= 7; day++) {
        const dayData = filteredData.filter(item => item.day_of_week === day);
        const dayId = dayIds[day - 1];
        const listId = `off-${dayId}-list`;
        const listElement = document.getElementById(listId);
        
        if (!listElement) continue;
        
        if (dayData.length === 0) {
            listElement.innerHTML = '<p class="text-gray-400 text-center py-4 text-xs italic">Belum ada</p>';
        } else {
            listElement.innerHTML = dayData.map(item => `
                <div class="bg-white border border-gray-300 rounded p-2 shadow-sm">
                    <div class="flex justify-between items-start gap-2">
                        <div class="flex-1 min-w-0">
                            <p class="font-semibold text-gray-800 text-xs truncate" title="${escapeHtml(item.employee_name)}">${escapeHtml(item.employee_name)}</p>
                            <p class="text-gray-600 text-xs">${escapeHtml(item.employee_id)}</p>
                            <p class="text-gray-500 text-xs italic">${escapeHtml(item.role)}</p>
                        </div>
                        <button onclick="handleRemoveFromOffDay('${item.id}', '${escapeHtml(item.employee_name)}')" 
                                class="text-red-600 hover:text-red-800 font-bold text-lg leading-none" 
                                title="Hapus dari jadwal off">
                            ×
                        </button>
                    </div>
                </div>
            `).join('');
        }
    }
}

/**
 * Open employee modal for selecting off day employees
 */
function openOffEmployeeModal(day) {
    currentOffDay = day;
    
    const modal = document.getElementById('employee-select-modal');
    const modalList = document.getElementById('modal-employee-list');
    const searchInput = document.getElementById('modal-search-employee');
    const modalTitle = modal ? modal.querySelector('h3') : null;
    const addSelectedBtn = document.getElementById('add-selected-employees-btn');
    
    console.log('[OffSchedule] Opening modal, elements found:', {
        modal: !!modal,
        modalList: !!modalList,
        searchInput: !!searchInput,
        addSelectedBtn: !!addSelectedBtn,
        allEmployeesCache: allEmployeesCache.length
    });
    
    if (!modal || !modalList) {
        console.error('[OffSchedule] Modal elements not found!');
        showNotification('Error: Modal tidak ditemukan. Coba refresh halaman.', 'error');
        return;
    }
    
    // Day names for display
    const dayNames = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
    
    // Update modal title
    if (modalTitle) {
        modalTitle.textContent = `Pilih Karyawan Off - ${dayNames[day - 1]}`;
    }
    
    // Filter by role if selected
    const roleFilter = offScheduleRoleFilter ? offScheduleRoleFilter.value : 'all';
    let availableEmployees = allEmployeesCache;
    
    if (roleFilter !== 'all') {
        availableEmployees = availableEmployees.filter(emp => emp.role === roleFilter);
    }
    
    // Filter: only show employees not already in this day's off schedule
    const alreadyOffIds = offScheduleData
        .filter(item => item.day_of_week === day)
        .map(item => item.employee_id);
    
    availableEmployees = availableEmployees.filter(emp => !alreadyOffIds.includes(emp.employee_id));
    
    console.log('[OffSchedule] Available employees:', availableEmployees.length);
    
    // Render employee list
    if (availableEmployees.length === 0) {
        modalList.innerHTML = '<p class="text-gray-500 text-center py-8">Semua karyawan sudah ada di jadwal off hari ini</p>';
    } else {
        modalList.innerHTML = availableEmployees.map(emp => `
            <label class="flex items-center space-x-3 p-3 hover:bg-gray-100 rounded cursor-pointer">
                <input type="checkbox" value="${emp.employee_id}" 
                       data-name="${escapeHtml(emp.name)}" 
                       data-role="${escapeHtml(emp.role)}"
                       class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500">
                <div class="flex-1">
                    <p class="font-medium text-gray-900">${escapeHtml(emp.name)}</p>
                    <p class="text-sm text-gray-600">${escapeHtml(emp.employee_id)} • ${escapeHtml(emp.role)}</p>
                </div>
            </label>
        `).join('');
    }
    
    // Search functionality
    if (searchInput) {
        searchInput.value = '';
        searchInput.oninput = () => {
            const term = searchInput.value.toLowerCase();
            const labels = modalList.querySelectorAll('label');
            labels.forEach(label => {
                const text = label.textContent.toLowerCase();
                label.style.display = text.includes(term) ? '' : 'none';
            });
        };
    }
    
    // Update button click handler
    if (addSelectedBtn) {
        addSelectedBtn.onclick = () => handleAddToOffDay(day);
    }
    
    // Show modal
    console.log('[OffSchedule] Showing modal...');
    modal.classList.remove('hidden');
}

/**
 * Handle adding employees to off day
 */
async function handleAddToOffDay(day) {
    const modalList = document.getElementById('modal-employee-list');
    const modal = document.getElementById('employee-select-modal');
    
    if (!modalList) return;
    
    const checkboxes = modalList.querySelectorAll('input[type="checkbox"]:checked');
    
    if (checkboxes.length === 0) {
        showNotification('Pilih minimal 1 karyawan', 'error');
        return;
    }
    
    // Collect selected employee IDs and names
    const selectedEmployees = Array.from(checkboxes).map(cb => ({
        id: cb.value,
        name: cb.getAttribute('data-name')
    }));
    
    // Check for duplicates (employees already scheduled off on other days in the same week)
    const duplicates = [];
    for (const emp of selectedEmployees) {
        // Find all off days for this employee
        const existingOffDays = offScheduleData.filter(item => 
            item.employee_id === emp.id
        );
        
        if (existingOffDays.length > 0) {
            const dayNames = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
            const otherDays = existingOffDays
                .filter(item => item.day_of_week !== day)
                .map(item => dayNames[item.day_of_week - 1]);
            
            if (otherDays.length > 0) {
                duplicates.push({
                    name: emp.name,
                    days: otherDays
                });
            }
        }
    }
    
    // Show warning if duplicates found
    if (duplicates.length > 0) {
        const dayNames = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
        const currentDay = dayNames[day - 1];
        
        let warningMessage = `⚠️ PERINGATAN: Karyawan berikut sudah memiliki jadwal off di hari lain dalam minggu ini:\n\n`;
        duplicates.forEach(dup => {
            warningMessage += `• ${dup.name} → Off di: ${dup.days.join(', ')}\n`;
        });
        warningMessage += `\nApakah Anda yakin ingin menambahkan mereka juga ke hari ${currentDay}?`;
        
        if (!confirm(warningMessage)) {
            return; // User cancelled
        }
    }
    
    try {
        showLoading('Menyimpan jadwal off...');
        
        const employeeIds = selectedEmployees.map(emp => emp.id);
        
        // Create off schedule entries (one employee at a time for this day)
        for (const employeeId of employeeIds) {
            try {
                await createOffSchedule(employeeId, [day]);
            } catch (error) {
                console.error(`Failed to add ${employeeId} to off schedule:`, error);
            }
        }
        
        // Reload data
        await loadOffScheduleData();
        
        // Close modal
        if (modal) {
            modal.classList.add('hidden');
        }
        
        hideLoading();
        showNotification(`${employeeIds.length} karyawan ditambahkan ke jadwal off`, 'success');
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to add to off schedule', error);
        showNotification('Gagal menambahkan: ' + getErrorMessage(error), 'error');
    }
}

/**
 * Handle removing employee from off day
 */
async function handleRemoveFromOffDay(offScheduleId, employeeName) {
    if (!confirm(`Hapus ${employeeName} dari jadwal off?`)) {
        return;
    }
    
    try {
        showLoading('Menghapus...');
        
        await deleteOffSchedule(offScheduleId);
        
        // Reload data
        await loadOffScheduleData();
        
        hideLoading();
        showNotification(`${employeeName} dihapus dari jadwal off`, 'success');
        
    } catch (error) {
        hideLoading();
        errorLog('Failed to remove from off schedule', error);
        showNotification('Gagal menghapus: ' + getErrorMessage(error), 'error');
    }
}

// Make function global for onclick handlers
window.handleRemoveFromOffDay = handleRemoveFromOffDay;
