/**
 * Roster Schedule Handlers
 * Handles roster scheduling and attendance tracking
 */

import {
    insertRoster,
    getRosterByDate,
    getRosterByDateRange,
    deleteRoster,
    deleteRosterByDateAndEmployee,
    deleteRosterByDate,
    getRosterWithAttendance,
    isEmployeeRostered,
    getEmployeeByEmployeeId,
    getAllEmployees
} from '../db/queries.js';

import {
    corsResponse,
    corsErrorResponse
} from '../utils/cors.js';

import { getCurrentISOTimestamp, getTodayDateString } from '../utils/time.js';

/**
 * Generate UUID v4
 */
function generateUUID() {
    return crypto.randomUUID();
}

/**
 * POST /api/roster
 * Create roster for a specific date
 * Supports multiple employees in one request
 * 
 * Body: { date: "YYYY-MM-DD", employee_ids: ["123", "456"] }
 * 
 * @param {Request} request 
 * @param {Object} env 
 * @returns {Response}
 */
async function createRoster(request, env) {
    try {
        let payload;
        try {
            payload = await request.json();
        } catch (error) {
            return corsErrorResponse(request, 'Invalid JSON payload', 400);
        }
        
        const { date, employee_ids, employee_data } = payload;
        
        // Support both old format (employee_ids) and new format (employee_data with district)
        let employeeList = [];
        
        if (employee_data && Array.isArray(employee_data) && employee_data.length > 0) {
            // New format: [{ employee_id, district }]
            employeeList = employee_data;
        } else if (employee_ids && Array.isArray(employee_ids) && employee_ids.length > 0) {
            // Old format: ["123", "456"] - default to RENGEL district
            employeeList = employee_ids.map(id => ({ employee_id: id, district: 'RENGEL' }));
        } else {
            return corsErrorResponse(
                request,
                'Missing required fields: date (YYYY-MM-DD), employee_data (array) or employee_ids (array)',
                400
            );
        }
        
        // Validate date
        if (!date) {
            return corsErrorResponse(request, 'Missing required field: date (YYYY-MM-DD)', 400);
        }
        
        // Validate date format (YYYY-MM-DD)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return corsErrorResponse(
                request,
                'Invalid date format. Use YYYY-MM-DD',
                400
            );
        }
        
        const created_at = getCurrentISOTimestamp();
        const results = {
            success: [],
            failed: [],
            skipped: []
        };
        
        // BATCH OPTIMIZATION: Fetch all employees and existing roster in 2 queries instead of N queries
        // This reduces subrequests from 3*N to 2 + N (for Cloudflare Workers 50 subrequest limit)
        
        try {
            // 1. Fetch all employees in one query
            const allEmployees = await getAllEmployees(env.DB);
            const employeeMap = {};
            allEmployees.forEach(emp => {
                employeeMap[emp.employee_id] = emp;
            });
            
            // 2. Fetch all existing roster entries for this date in one query
            const existingRoster = await getRosterByDate(env.DB, date);
            const existingEmployeeIds = new Set(existingRoster.map(r => r.employee_id));
            
            // 3. Prepare INSERT operations (validate first, then batch insert)
            const insertPromises = [];
            const validEmployees = [];
            
            for (const empData of employeeList) {
                const employee_id = empData.employee_id;
                const district = empData.district || 'RENGEL';
                
                // Check if employee exists (from batch)
                const employee = employeeMap[employee_id];
                if (!employee) {
                    results.failed.push({
                        employee_id,
                        reason: 'Employee not found'
                    });
                    continue;
                }
                
                // Check if already rostered (from batch)
                if (existingEmployeeIds.has(employee_id)) {
                    results.skipped.push({
                        employee_id,
                        name: employee.name,
                        reason: 'Already rostered for this date'
                    });
                    continue;
                }
                
                // Prepare roster data
                const rosterData = {
                    id: generateUUID(),
                    date,
                    employee_id,
                    employee_name: employee.name,
                    district,
                    created_at,
                    created_by: null
                };
                
                validEmployees.push({
                    employee_id,
                    name: employee.name,
                    district
                });
                
                // Add INSERT promise (will execute in parallel)
                insertPromises.push(
                    insertRoster(env.DB, rosterData)
                        .then(() => ({
                            success: true,
                            employee_id,
                            name: employee.name,
                            district
                        }))
                        .catch(error => ({
                            success: false,
                            employee_id,
                            error: error.message
                        }))
                );
            }
            
            // 4. Execute all INSERTs in parallel
            if (insertPromises.length > 0) {
                console.log(`[Roster] Executing ${insertPromises.length} INSERT operations in parallel...`);
                const insertResults = await Promise.all(insertPromises);
                
                // Process results
                insertResults.forEach(result => {
                    if (result.success) {
                        results.success.push({
                            employee_id: result.employee_id,
                            name: result.name,
                            district: result.district
                        });
                        console.log(`[Roster] Added to roster: ${result.employee_id} - ${result.name} (${result.district}) on ${date}`);
                    } else {
                        results.failed.push({
                            employee_id: result.employee_id,
                            reason: result.error
                        });
                        console.error(`[Roster] Failed to add ${result.employee_id}:`, result.error);
                    }
                });
            }
        } catch (batchError) {
            console.error('[Roster] Batch query failed:', batchError);
            return corsErrorResponse(
                request,
                `Failed to fetch employee data: ${batchError.message}`,
                500
            );
        }
        
        // Check if any employees were successfully added
        if (results.success.length === 0 && employeeList.length > 0) {
            // All failed - return error
            console.error('[Roster] All roster entries failed!', {
                total: employeeList.length,
                failed: results.failed.length,
                skipped: results.skipped.length
            });
            
            return corsErrorResponse(
                request,
                `Failed to save roster: ${results.failed.length} failed, ${results.skipped.length} already exist. No new entries added.`,
                400
            );
        }
        
        console.log(`[Roster] Roster save completed:`, {
            date,
            total: employeeList.length,
            success: results.success.length,
            skipped: results.skipped.length,
            failed: results.failed.length
        });
        
        return corsResponse(request, {
            success: true,
            message: `Roster created: ${results.success.length} added, ${results.skipped.length} skipped, ${results.failed.length} failed`,
            data: {
                date,
                total_requested: employeeList.length,
                added: results.success,
                skipped: results.skipped,
                failed: results.failed
            }
        }, 201);
        
    } catch (error) {
        console.error('[Roster] Create roster failed:', error);
        
        // Check if it's a D1 limit error
        if (error.message && error.message.includes('exceeded D1')) {
            return corsErrorResponse(
                request,
                'Database limit exceeded. Please try again tomorrow after midnight UTC (07:00 WIB).',
                503 // Service Unavailable
            );
        }
        
        return corsErrorResponse(
            request,
            error.message || 'Failed to create roster',
            500
        );
    }
}

/**
 * GET /api/roster?date=YYYY-MM-DD
 * Get roster for a specific date (with attendance status)
 * 
 * @param {Request} request 
 * @param {Object} env 
 * @returns {Response}
 */
async function getRoster(request, env) {
    try {
        const url = new URL(request.url);
        const date = url.searchParams.get('date');
        const start_date = url.searchParams.get('start_date');
        const end_date = url.searchParams.get('end_date');
        const with_attendance = url.searchParams.get('with_attendance') === 'true';
        
        let roster;
        
        if (date) {
            // Single date query
            if (with_attendance) {
                roster = await getRosterWithAttendance(env.DB, date);
            } else {
                roster = await getRosterByDate(env.DB, date);
            }
        } else if (start_date && end_date) {
            // Date range query
            roster = await getRosterByDateRange(env.DB, start_date, end_date);
        } else {
            // Default: today's roster
            const today = getTodayDateString();
            if (with_attendance) {
                roster = await getRosterWithAttendance(env.DB, today);
            } else {
                roster = await getRosterByDate(env.DB, today);
            }
        }
        
        console.log(`[Roster] Retrieved ${roster.length} roster entries`);
        
        return corsResponse(request, {
            success: true,
            count: roster.length,
            data: roster
        });
        
    } catch (error) {
        console.error('[Roster] Get roster failed:', error);
        return corsErrorResponse(
            request,
            error.message || 'Failed to retrieve roster',
            500
        );
    }
}

/**
 * DELETE /api/roster/:roster_id
 * Delete a specific roster entry by ID
 * 
 * @param {Request} request 
 * @param {Object} env 
 * @param {string} rosterId 
 * @returns {Response}
 */
async function removeRoster(request, env, rosterId) {
    try {
        await deleteRoster(env.DB, rosterId);
        
        console.log(`[Roster] Deleted roster entry: ${rosterId}`);
        
        return corsResponse(request, {
            success: true,
            message: 'Roster entry deleted successfully'
        });
        
    } catch (error) {
        console.error('[Roster] Delete roster failed:', error);
        return corsErrorResponse(
            request,
            error.message || 'Failed to delete roster entry',
            500
        );
    }
}

/**
 * DELETE /api/roster/by-date-employee
 * Delete roster entry by date and employee_id
 * Body: { date: "YYYY-MM-DD", employee_id: "123" }
 * 
 * @param {Request} request 
 * @param {Object} env 
 * @returns {Response}
 */
async function removeRosterByDateEmployee(request, env) {
    try {
        let payload;
        try {
            payload = await request.json();
        } catch (error) {
            return corsErrorResponse(request, 'Invalid JSON payload', 400);
        }
        
        const { date, employee_id } = payload;
        
        if (!date || !employee_id) {
            return corsErrorResponse(
                request,
                'Missing required fields: date, employee_id',
                400
            );
        }
        
        await deleteRosterByDateAndEmployee(env.DB, date, employee_id);
        
        console.log(`[Roster] Deleted roster: ${employee_id} on ${date}`);
        
        return corsResponse(request, {
            success: true,
            message: 'Roster entry deleted successfully'
        });
        
    } catch (error) {
        console.error('[Roster] Delete roster by date/employee failed:', error);
        return corsErrorResponse(
            request,
            error.message || 'Failed to delete roster entry',
            500
        );
    }
}

/**
 * GET /api/roster/check-attendance?date=YYYY-MM-DD
 * Get list of employees who are rostered but haven't clocked in yet
 * 
 * @param {Request} request 
 * @param {Object} env 
 * @returns {Response}
 */
async function checkAttendance(request, env) {
    try {
        const url = new URL(request.url);
        const date = url.searchParams.get('date') || getTodayDateString();
        
        const roster = await getRosterWithAttendance(env.DB, date);
        
        // Filter: only those who haven't clocked in
        const notClockedIn = roster.filter(r => r.attendance_status === 'not_clocked_in');
        const clockedIn = roster.filter(r => r.attendance_status === 'clocked_in');
        
        console.log(`[Roster] Attendance check for ${date}: ${clockedIn.length}/${roster.length} clocked in`);
        
        return corsResponse(request, {
            success: true,
            date,
            summary: {
                total_rostered: roster.length,
                clocked_in: clockedIn.length,
                not_clocked_in: notClockedIn.length
            },
            data: {
                rostered: roster,
                not_clocked_in: notClockedIn,
                clocked_in: clockedIn
            }
        });
        
    } catch (error) {
        console.error('[Roster] Check attendance failed:', error);
        return corsErrorResponse(
            request,
            error.message || 'Failed to check attendance',
            500
        );
    }
}

/**
 * DELETE /api/roster/by-date?date=YYYY-MM-DD
 * Delete all roster entries for a specific date
 * 
 * @param {Request} request 
 * @param {Object} env 
 * @returns {Response}
 */
async function removeRosterByDate(request, env) {
    try {
        const url = new URL(request.url);
        const date = url.searchParams.get('date');
        
        if (!date) {
            return corsErrorResponse(request, 'Missing required parameter: date', 400);
        }
        
        // Validate date format
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return corsErrorResponse(request, 'Invalid date format. Use YYYY-MM-DD', 400);
        }
        
        const result = await deleteRosterByDate(env.DB, date);
        
        console.log(`[Roster] Deleted all roster entries for ${date}: ${result.meta.changes} entries`);
        
        return corsResponse(request, {
            success: true,
            message: `Deleted ${result.meta.changes} roster entries for ${date}`,
            data: {
                date,
                deleted_count: result.meta.changes
            }
        });
        
    } catch (error) {
        console.error('[Roster] Delete roster by date failed:', error);
        return corsErrorResponse(
            request,
            error.message || 'Failed to delete roster by date',
            500
        );
    }
}

export {
    createRoster,
    getRoster,
    removeRoster,
    removeRosterByDateEmployee,
    removeRosterByDate,
    checkAttendance
};
