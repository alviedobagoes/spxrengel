/**
 * Database Query Helpers
 * Reusable prepared statement functions for Cloudflare D1
 */

// ============================================
// USER QUERIES
// ============================================

/**
 * Insert a new user into the database
 * @param {D1Database} db - D1 database binding
 * @param {Object} userData - User data object
 * @param {string} userData.id - UUID
 * @param {string} userData.employee_id - SPX-XXX format
 * @param {string} userData.name - Full name
 * @param {string} userData.role - 'admin' or 'employee'
 * @param {string} userData.face_descriptor - JSON stringified array
 * @param {string} userData.photo_url - R2 URL
 * @param {string} userData.created_at - ISO 8601 timestamp
 * @returns {Promise<Object>} Result object
 */
async function insertUser(db, userData) {
    const stmt = db.prepare(
        `INSERT INTO users (id, employee_id, name, role, face_descriptor, photo_url, created_at) 
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    
    return await stmt
        .bind(
            userData.id,
            userData.employee_id,
            userData.name,
            userData.role || 'employee',
            userData.face_descriptor,
            userData.photo_url,
            userData.created_at
        )
        .run();
}

/**
 * Get user by ID
 * @param {D1Database} db 
 * @param {string} userId - User UUID
 * @returns {Promise<Object|null>} User object or null
 */
async function getUserById(db, userId) {
    const stmt = db.prepare(`SELECT * FROM users WHERE id = ?`);
    const result = await stmt.bind(userId).first();
    return result;
}

/**
 * Get user by employee ID
 * @param {D1Database} db 
 * @param {string} employeeId - Employee ID (SPX-XXX)
 * @returns {Promise<Object|null>} User object or null
 */
async function getUserByEmployeeId(db, employeeId) {
    const stmt = db.prepare(`SELECT * FROM users WHERE employee_id = ?`);
    const result = await stmt.bind(employeeId).first();
    return result;
}

/**
 * Get all users (without face descriptors for performance)
 * @param {D1Database} db 
 * @returns {Promise<Array>} Array of user objects
 */
async function getAllUsers(db) {
    const stmt = db.prepare(
        `SELECT id, employee_id, name, role, photo_url, created_at, updated_at 
         FROM users 
         ORDER BY created_at DESC
         LIMIT 1000`
    );
    const result = await stmt.all();
    return result.results || [];
}

/**
 * Get all face descriptors (for scanner matching)
 * @param {D1Database} db 
 * @returns {Promise<Array>} Array of objects with id, employee_id, name, face_descriptor
 */
async function getAllFaceDescriptors(db) {
    const stmt = db.prepare(
        `SELECT id, employee_id, name, face_descriptor 
         FROM users 
         ORDER BY name ASC
         LIMIT 1000`
    );
    const result = await stmt.all();
    return result.results || [];
}

/**
 * Delete user by ID (cascade will delete attendance logs)
 * @param {D1Database} db 
 * @param {string} userId - User UUID
 * @returns {Promise<Object>} Result object
 */
async function deleteUser(db, userId) {
    const stmt = db.prepare(`DELETE FROM users WHERE id = ?`);
    return await stmt.bind(userId).run();
}

/**
 * Update user data
 * @param {D1Database} db 
 * @param {string} userId 
 * @param {Object} updates - Fields to update
 * @returns {Promise<Object>} Result object
 */
async function updateUser(db, userId, updates) {
    const fields = [];
    const values = [];
    
    if (updates.name) {
        fields.push('name = ?');
        values.push(updates.name);
    }
    if (updates.role) {
        fields.push('role = ?');
        values.push(updates.role);
    }
    if (updates.face_descriptor) {
        fields.push('face_descriptor = ?');
        values.push(updates.face_descriptor);
    }
    if (updates.photo_url) {
        fields.push('photo_url = ?');
        values.push(updates.photo_url);
    }
    
    fields.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(userId);
    
    const stmt = db.prepare(
        `UPDATE users SET ${fields.join(', ')} WHERE id = ?`
    );
    
    return await stmt.bind(...values).run();
}

// ============================================
// ATTENDANCE QUERIES
// ============================================

/**
 * Insert attendance log
 * @param {D1Database} db 
 * @param {Object} logData 
 * @param {string} logData.id - UUID
 * @param {string} logData.user_id - User UUID
 * @param {string} logData.employee_id - Employee ID
 * @param {string} logData.name - Employee name
 * @param {string} logData.scan_type - 'IN' or 'OUT'
 * @param {string} logData.timestamp - ISO 8601 server timestamp
 * @param {string} logData.capture_url - R2 URL
 * @param {string} logData.created_at - ISO 8601 timestamp
 * @returns {Promise<Object>} Result object
 */
async function insertAttendanceLog(db, logData) {
    const stmt = db.prepare(
        `INSERT INTO attendance_logs (id, user_id, employee_id, name, scan_type, timestamp, capture_url, created_at) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    
    return await stmt
        .bind(
            logData.id,
            logData.user_id,
            logData.employee_id,
            logData.name,
            logData.scan_type,
            logData.timestamp,
            logData.capture_url,
            logData.created_at
        )
        .run();
}

/**
 * Get today's attendance for a specific user
 * Uses WIB (UTC+7) timezone for date matching
 * 
 * @param {D1Database} db 
 * @param {string} userId - User UUID
 * @returns {Promise<Array>} Array of attendance logs for today
 */
async function getTodayAttendance(db, userId) {
    // Get current date in WIB timezone
    const now = new Date();
    const wibTime = new Date(now.getTime() + (7 * 60 * 60 * 1000));
    const today = wibTime.toISOString().split('T')[0]; // YYYY-MM-DD in WIB
    
    console.log(`[getTodayAttendance] Checking for user: ${userId}`);
    console.log(`[getTodayAttendance] WIB Today date: ${today}`);
    console.log(`[getTodayAttendance] Query: SELECT * FROM attendance_logs WHERE user_id = ? AND substr(timestamp, 1, 10) = ?`);
    
    // Extract date from timestamp using substr (first 10 characters = YYYY-MM-DD)
    const stmt = db.prepare(
        `SELECT * FROM attendance_logs 
         WHERE user_id = ? AND substr(timestamp, 1, 10) = ? 
         ORDER BY timestamp ASC`
    );
    
    const result = await stmt.bind(userId, today).all();
    console.log(`[getTodayAttendance] Query result count: ${result.results ? result.results.length : 0}`);
    
    if (result.results && result.results.length > 0) {
        console.log(`[getTodayAttendance] First record timestamp: ${result.results[0].timestamp}`);
        console.log(`[getTodayAttendance] First record timestamp substr(1,10): ${result.results[0].timestamp.substring(0, 10)}`);
    }
    
    return result.results || [];
}

/**
 * Get all attendance logs for today
 * Uses WIB (UTC+7) timezone for date matching
 * Joins with users table to get role information
 * Limited to 500 most recent records for performance
 * 
 * @param {D1Database} db 
 * @returns {Promise<Array>} Array of all today's logs (max 500)
 */
async function getAllTodayLogs(db) {
    // Get current date in WIB timezone
    const now = new Date();
    const wibTime = new Date(now.getTime() + (7 * 60 * 60 * 1000));
    const today = wibTime.toISOString().split('T')[0]; // YYYY-MM-DD in WIB
    
    console.log(`[getAllTodayLogs] Current UTC time: ${now.toISOString()}`);
    console.log(`[getAllTodayLogs] WIB time: ${wibTime.toISOString()}`);
    console.log(`[getAllTodayLogs] Today (WIB): ${today}`);
    console.log(`[getAllTodayLogs] Query: WHERE substr(timestamp, 1, 10) = '${today}'`);
    
    const stmt = db.prepare(
        `SELECT 
            attendance_logs.*,
            users.role
         FROM attendance_logs 
         LEFT JOIN users ON attendance_logs.user_id = users.id
         WHERE substr(attendance_logs.timestamp, 1, 10) = ? 
         ORDER BY attendance_logs.timestamp DESC
         LIMIT 500`
    );
    
    const result = await stmt.bind(today).all();
    console.log(`[getAllTodayLogs] Found ${result.results ? result.results.length : 0} records`);
    
    if (result.results && result.results.length > 0) {
        console.log(`[getAllTodayLogs] Sample timestamps:`);
        result.results.slice(0, 3).forEach(r => {
            console.log(`  - ${r.name}: ${r.timestamp} (date part: ${r.timestamp.substring(0, 10)})`);
        });
    }
    
    return result.results || [];
}

/**
 * Get attendance logs within date range
 * Uses substr for date extraction to work with WIB timestamps
 * Joins with users table to get role information
 * Limited to 1000 most recent records for performance
 * 
 * @param {D1Database} db 
 * @param {string} startDate - YYYY-MM-DD
 * @param {string} endDate - YYYY-MM-DD
 * @returns {Promise<Array>} Array of logs (max 1000)
 */
async function getAttendanceByDateRange(db, startDate, endDate) {
    const stmt = db.prepare(
        `SELECT 
            attendance_logs.*,
            users.role
         FROM attendance_logs 
         LEFT JOIN users ON attendance_logs.user_id = users.id
         WHERE substr(attendance_logs.timestamp, 1, 10) >= ? 
           AND substr(attendance_logs.timestamp, 1, 10) <= ? 
         ORDER BY attendance_logs.timestamp DESC
         LIMIT 1000`
    );
    
    const result = await stmt.bind(startDate, endDate).all();
    return result.results || [];
}

/**
 * Get all attendance history for a specific user
 * Limited to 200 most recent records for performance
 * 
 * @param {D1Database} db 
 * @param {string} userId - User UUID
 * @returns {Promise<Array>} Array of user's attendance logs (max 200)
 */
async function getUserAttendanceHistory(db, userId) {
    const stmt = db.prepare(
        `SELECT * FROM attendance_logs 
         WHERE user_id = ? 
         ORDER BY timestamp DESC
         LIMIT 200`
    );
    
    const result = await stmt.bind(userId).all();
    return result.results || [];
}

/**
 * Count attendance logs for user on specific date
 * @param {D1Database} db 
 * @param {string} userId 
 * @param {string} date - YYYY-MM-DD
 * @returns {Promise<number>} Count of logs
 */
async function countUserLogsOnDate(db, userId, date) {
    const stmt = db.prepare(
        `SELECT COUNT(*) as count FROM attendance_logs 
         WHERE user_id = ? AND substr(timestamp, 1, 10) = ?`
    );
    
    const result = await stmt.bind(userId, date).first();
    return result ? result.count : 0;
}

/**
 * Get user's last scan type for today
 * Uses WIB timezone
 * @param {D1Database} db 
 * @param {string} userId 
 * @returns {Promise<string|null>} 'IN', 'OUT', or null
 */
async function getLastScanTypeToday(db, userId) {
    // Get current date in WIB timezone
    const now = new Date();
    const wibTime = new Date(now.getTime() + (7 * 60 * 60 * 1000));
    const today = wibTime.toISOString().split('T')[0];
    
    const stmt = db.prepare(
        `SELECT scan_type FROM attendance_logs 
         WHERE user_id = ? AND substr(timestamp, 1, 10) = ? 
         ORDER BY timestamp DESC 
         LIMIT 1`
    );
    
    const result = await stmt.bind(userId, today).first();
    return result ? result.scan_type : null;
}

// ============================================
// HUB SETTINGS QUERIES
// ============================================

/**
 * Get hub location settings
 * @param {D1Database} db 
 * @returns {Promise<Object>} Hub settings object
 */
async function getHubSettings(db) {
    const stmt = db.prepare(
        `SELECT id, hub_name, latitude, longitude, radius_meters, updated_at, updated_by 
         FROM hub_settings 
         LIMIT 1`
    );
    const result = await stmt.first();
    return result;
}

/**
 * Update hub location settings
 * @param {D1Database} db 
 * @param {Object} settings - { latitude, longitude, radius_meters, hub_name, updated_by }
 * @returns {Promise<Object>} Result object
 */
async function updateHubSettings(db, settings) {
    const { latitude, longitude, radius_meters, hub_name, updated_by } = settings;
    
    // Get current hub id first (Supabase uses UUID, D1 uses integer 1)
    const current = await db.prepare(`SELECT id FROM hub_settings LIMIT 1`).first();
    const hubId = current?.id || '00000000-0000-0000-0000-000000000001';
    
    const stmt = db.prepare(
        `UPDATE hub_settings 
         SET latitude = ?, 
             longitude = ?, 
             radius_meters = ?,
             hub_name = ?,
             updated_at = ?,
             updated_by = ?
         WHERE id = ?`
    );
    
    return await stmt.bind(
        latitude,
        longitude,
        radius_meters || 500,
        hub_name || 'SPX Rengel Hub',
        new Date().toISOString(),
        updated_by || null,
        hubId
    ).run();
}

// ============================================
// EXPORTS (SINGLE EXPORT BLOCK)
// ============================================

export {
    // User queries
    insertUser,
    getUserById,
    getUserByEmployeeId,
    getAllUsers,
    getAllFaceDescriptors,
    deleteUser,
    updateUser,
    
    // Attendance queries
    insertAttendanceLog,
    getTodayAttendance,
    getAllTodayLogs,
    getAttendanceByDateRange,
    getUserAttendanceHistory,
    countUserLogsOnDate,
    getLastScanTypeToday,
    
    // Hub settings queries
    getHubSettings,
    updateHubSettings,
    
    // Employee queries
    insertEmployee,
    getAllEmployees,
    getEmployeeByEmployeeId,
    updateEmployee,
    deleteEmployee,
    bulkInsertEmployees,
    syncEmployeesWithUsers,
    
    // Roster schedule queries
    insertRoster,
    getRosterByDate,
    getRosterByDateRange,
    deleteRoster,
    deleteRosterByDateAndEmployee,
    deleteRosterByDate,
    getRosterWithAttendance,
    isEmployeeRostered,
    
    // Off schedule queries
    insertOffSchedule,
    getOffScheduleByEmployee,
    getAllOffSchedules,
    deleteOffSchedule,
    checkEmployeeOffOnDate,
    getOffSchedulesByDay
};

// ============================================
// EMPLOYEE QUERIES
// ============================================

/**
 * Insert a new employee (enrolled or not enrolled)
 * @param {D1Database} db 
 * @param {Object} employeeData 
 * @param {string} employeeData.id - UUID
 * @param {string} employeeData.employee_id - Employee ID
 * @param {string} employeeData.name - Full name
 * @param {string} employeeData.role - Role (rider, driver, admin, etc.)
 * @param {string} employeeData.phone - Phone number (optional)
 * @param {string} employeeData.enrolled_status - 'enrolled' or 'not_enrolled'
 * @param {string} employeeData.user_id - Link to users table if enrolled (nullable)
 * @param {string} employeeData.created_at - ISO 8601 timestamp
 * @returns {Promise<Object>} Result object
 */
async function insertEmployee(db, employeeData) {
    const validRoles = ['Rider Dedicated', 'Rider Plus', 'Rider Mitra', 'Driver Dedicated', 'Driver Mitra'];
    const role = employeeData.role || 'Rider Dedicated';
    
    if (!validRoles.includes(role)) {
        throw new Error(`Invalid role: ${role}. Must be one of: ${validRoles.join(', ')}`);
    }
    
    const stmt = db.prepare(
        `INSERT INTO employees (employee_id, name, role, enrolled_status, user_id, created_at) 
         VALUES (?, ?, ?, ?, ?, ?)`
    );
    
    return await stmt
        .bind(
            employeeData.employee_id,
            employeeData.name,
            role,
            employeeData.enrolled_status || 'not_enrolled',
            employeeData.user_id || null,
            employeeData.created_at
        )
        .run();
}

/**
 * Get all employees (enrolled + not enrolled)
 * Limited to 1000 most recent for performance
 * 
 * @param {D1Database} db 
 * @returns {Promise<Array>} Array of employee objects (max 1000)
 */
async function getAllEmployees(db) {
    const stmt = db.prepare(
        `SELECT * FROM employees ORDER BY created_at DESC LIMIT 1000`
    );
    const result = await stmt.all();
    return result.results || [];
}

/**
 * Get employee by employee_id
 * @param {D1Database} db 
 * @param {string} employeeId - Employee ID
 * @returns {Promise<Object|null>} Employee object or null
 */
async function getEmployeeByEmployeeId(db, employeeId) {
    const stmt = db.prepare(`SELECT * FROM employees WHERE employee_id = ?`);
    const result = await stmt.bind(employeeId).first();
    return result;
}

/**
 * Update employee data
 * @param {D1Database} db 
 * @param {string} employeeId - Employee ID
 * @param {Object} updates - Fields to update
 * @returns {Promise<Object>} Result object
 */
async function updateEmployee(db, employeeId, updates) {
    const validRoles = ['Rider Dedicated', 'Rider Plus', 'Rider Mitra', 'Driver Dedicated', 'Driver Mitra'];
    
    const fields = [];
    const values = [];
    
    if (updates.name) {
        fields.push('name = ?');
        values.push(updates.name);
    }
    if (updates.role) {
        if (!validRoles.includes(updates.role)) {
            throw new Error(`Invalid role: ${updates.role}. Must be one of: ${validRoles.join(', ')}`);
        }
        fields.push('role = ?');
        values.push(updates.role);
    }
    if (updates.enrolled_status) {
        fields.push('enrolled_status = ?');
        values.push(updates.enrolled_status);
    }
    if (updates.user_id !== undefined) {
        fields.push('user_id = ?');
        values.push(updates.user_id);
    }
    
    fields.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(employeeId);
    
    const stmt = db.prepare(
        `UPDATE employees SET ${fields.join(', ')} WHERE employee_id = ?`
    );
    
    return await stmt.bind(...values).run();
}

/**
 * Delete employee
 * @param {D1Database} db 
 * @param {string} employeeId - Employee ID
 * @returns {Promise<Object>} Result object
 */
async function deleteEmployee(db, employeeId) {
    const stmt = db.prepare(`DELETE FROM employees WHERE employee_id = ?`);
    return await stmt.bind(employeeId).run();
}

/**
 * Bulk insert employees (for CSV upload)
 * @param {D1Database} db 
 * @param {Array<Object>} employeesData - Array of employee objects
 * @returns {Promise<Object>} Result with success/failure counts
 */
async function bulkInsertEmployees(db, employeesData) {
    const validRoles = ['Rider Dedicated', 'Rider Plus', 'Rider Mitra', 'Driver Dedicated', 'Driver Mitra'];
    const results = {
        success: 0,
        failed: 0,
        errors: []
    };

    // Fetch all existing employee IDs in 1 query to avoid N+1 subrequest limit / timeouts
    const existingEmployees = await getAllEmployees(db);
    const existingIds = new Set(existingEmployees.map(e => String(e.employee_id)));
    const seenInBatch = new Set();
    const validRows = [];
    const now = new Date().toISOString();

    for (const employeeData of employeesData) {
        try {
            const empId = String(employeeData.employee_id || '').trim();
            if (!empId) {
                throw new Error('Employee ID is required');
            }

            // Validate role
            const role = employeeData.role || 'Rider Dedicated';
            if (!validRoles.includes(role)) {
                throw new Error(`Invalid role: ${role}`);
            }

            // Check if employee_id already exists in DB or current batch
            if (existingIds.has(empId) || seenInBatch.has(empId)) {
                throw new Error(`Employee ID ${empId} already exists`);
            }

            seenInBatch.add(empId);
            validRows.push({
                employee_id: empId,
                name: employeeData.name,
                role: role,
                enrolled_status: employeeData.enrolled_status || 'not_enrolled',
                user_id: null,
                created_at: now
            });
        } catch (error) {
            results.failed++;
            results.errors.push({
                employee_id: employeeData.employee_id,
                name: employeeData.name,
                error: error.message
            });
        }
    }

    if (validRows.length === 0) {
        return results;
    }

    // Fast bulk insert for Supabase (1 request per 200 rows)
    if (db.client) {
        const CHUNK_SIZE = 200;
        for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
            const chunk = validRows.slice(i, i + CHUNK_SIZE);
            const { error } = await db.client.from('employees').insert(chunk);
            if (error) {
                throw new Error(`[employees] Bulk INSERT error: ${error.message}`);
            }
            results.success += chunk.length;
        }
    } else {
        // D1 fallback using batch
        const stmts = validRows.map(row =>
            db.prepare(
                `INSERT INTO employees (employee_id, name, role, enrolled_status, user_id, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)`
            ).bind(row.employee_id, row.name, row.role, row.enrolled_status, row.user_id, row.created_at)
        );
        await db.batch(stmts);
        results.success += validRows.length;
    }

    return results;
}

/**
 * Sync employees with users (enrolled face data)
 * Match by employee_id, update names and link tables
 * @param {D1Database} db 
 * @returns {Promise<Object>} Result with sync statistics
 */
async function syncEmployeesWithUsers(db) {
    const results = {
        matched: 0,
        nameUpdated: 0,
        linkedEmployees: 0,
        errors: []
    };
    
    try {
        // Get all users (enrolled face data)
        const usersStmt = db.prepare(`SELECT id, employee_id, name FROM users`);
        const usersResult = await usersStmt.all();
        const users = usersResult.results || [];
        
        // Get all employees
        const employeesStmt = db.prepare(`SELECT id, employee_id, name, user_id FROM employees`);
        const employeesResult = await employeesStmt.all();
        const employees = employeesResult.results || [];
        
        // Create lookup map for employees by employee_id
        const employeeMap = {};
        employees.forEach(emp => {
            employeeMap[emp.employee_id] = emp;
        });
        
        // Sync each user
        for (const user of users) {
            const employee = employeeMap[user.employee_id];
            
            if (employee) {
                results.matched++;
                
                // Check if name needs update in users table
                if (user.name !== employee.name) {
                    try {
                        const updateUserStmt = db.prepare(
                            `UPDATE users SET name = ? WHERE id = ?`
                        );
                        await updateUserStmt.bind(employee.name, user.id).run();
                        results.nameUpdated++;
                    } catch (error) {
                        results.errors.push({
                            employee_id: user.employee_id,
                            error: `Failed to update user name: ${error.message}`
                        });
                    }
                }
                
                // Link employee to user if not already linked
                if (!employee.user_id || employee.user_id !== user.id) {
                    try {
                        const linkStmt = db.prepare(
                            `UPDATE employees SET user_id = ?, enrolled_status = 'enrolled' WHERE id = ?`
                        );
                        await linkStmt.bind(user.id, employee.id).run();
                        results.linkedEmployees++;
                    } catch (error) {
                        results.errors.push({
                            employee_id: user.employee_id,
                            error: `Failed to link employee: ${error.message}`
                        });
                    }
                }
            }
        }
        
        return results;
        
    } catch (error) {
        throw new Error(`Sync failed: ${error.message}`);
    }
}

// ============================================
// ROSTER SCHEDULE QUERIES
// ============================================

/**
 * Insert roster entry
 * @param {D1Database} db 
 * @param {Object} rosterData 
 * @param {string} rosterData.id - UUID
 * @param {string} rosterData.date - YYYY-MM-DD format
 * @param {string} rosterData.employee_id - Employee ID
 * @param {string} rosterData.employee_name - Employee name
 * @param {string} rosterData.district - District (SOKO, RENGEL, GRABAGAN)
 * @param {string} rosterData.created_at - ISO 8601 timestamp
 * @param {string} rosterData.created_by - Admin user (optional)
 * @returns {Promise<Object>} Result object
 */
async function insertRoster(db, rosterData) {
    console.log('[queries.insertRoster] Inserting roster:', {
        id: rosterData.id,
        date: rosterData.date,
        employee_id: rosterData.employee_id,
        employee_name: rosterData.employee_name,
        district: rosterData.district || 'RENGEL'
    });
    
    const stmt = db.prepare(
        `INSERT INTO roster_schedule (id, date, employee_id, employee_name, district, created_at, created_by) 
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    
    const result = await stmt
        .bind(
            rosterData.id,
            rosterData.date,
            rosterData.employee_id,
            rosterData.employee_name,
            rosterData.district || 'RENGEL',
            rosterData.created_at,
            rosterData.created_by || null
        )
        .run();
    
    console.log('[queries.insertRoster] Insert result:', result);
    return result;
}

/**
 * Get roster by date
 * @param {D1Database} db 
 * @param {string} date - YYYY-MM-DD format
 * @returns {Promise<Array>} Array of roster entries
 */
async function getRosterByDate(db, date) {
    const stmt = db.prepare(
        `SELECT r.*, e.role, e.enrolled_status
         FROM roster_schedule r
         LEFT JOIN employees e ON r.employee_id = e.employee_id
         WHERE r.date = ? ORDER BY r.employee_name ASC`
    );
    const result = await stmt.bind(date).all();
    return result.results || [];
}

/**
 * Get roster by date range
 * @param {D1Database} db 
 * @param {string} startDate - YYYY-MM-DD format
 * @param {string} endDate - YYYY-MM-DD format
 * @returns {Promise<Array>} Array of roster entries
 */
async function getRosterByDateRange(db, startDate, endDate) {
    const stmt = db.prepare(
        `SELECT * FROM roster_schedule 
         WHERE date >= ? AND date <= ? 
         ORDER BY date DESC, employee_name ASC
         LIMIT 500`
    );
    const result = await stmt.bind(startDate, endDate).all();
    return result.results || [];
}

/**
 * Delete roster entry
 * @param {D1Database} db 
 * @param {string} rosterId - Roster UUID
 * @returns {Promise<Object>} Result object
 */
async function deleteRoster(db, rosterId) {
    const stmt = db.prepare(`DELETE FROM roster_schedule WHERE id = ?`);
    return await stmt.bind(rosterId).run();
}

/**
 * Delete roster by date and employee
 * @param {D1Database} db 
 * @param {string} date - YYYY-MM-DD
 * @param {string} employeeId - Employee ID
 * @returns {Promise<Object>} Result object
 */
async function deleteRosterByDateAndEmployee(db, date, employeeId) {
    const stmt = db.prepare(
        `DELETE FROM roster_schedule WHERE date = ? AND employee_id = ?`
    );
    return await stmt.bind(date, employeeId).run();
}

/**
 * Delete all roster entries for a specific date
 * @param {D1Database} db 
 * @param {string} date - YYYY-MM-DD
 * @returns {Promise<Object>} Result object with changes count
 */
async function deleteRosterByDate(db, date) {
    const stmt = db.prepare(
        `DELETE FROM roster_schedule WHERE date = ?`
    );
    return await stmt.bind(date).run();
}

/**
 * Get roster with attendance status for a specific date
 * Returns roster with attendance info (clocked in or not)
 * @param {D1Database} db 
 * @param {string} date - YYYY-MM-DD format
 * @returns {Promise<Array>} Array of roster entries with attendance status and district
 */
async function getRosterWithAttendance(db, date) {
    const stmt = db.prepare(
        `SELECT 
            r.id as roster_id,
            r.date,
            r.employee_id,
            r.employee_name,
            r.district,
            e.role,
            e.enrolled_status,
            CASE 
                WHEN a.id IS NOT NULL THEN 'clocked_in'
                ELSE 'not_clocked_in'
            END as attendance_status,
            a.timestamp as clock_in_time
         FROM roster_schedule r
         LEFT JOIN employees e ON r.employee_id = e.employee_id
         LEFT JOIN attendance_logs a ON r.employee_id = a.employee_id 
             AND substr(a.timestamp, 1, 10) = r.date
         WHERE r.date = ?
         ORDER BY r.employee_name ASC
         LIMIT 500`
    );
    
    const result = await stmt.bind(date).all();
    return result.results || [];
}

/**
 * Check if employee is already in roster for a specific date
 * @param {D1Database} db 
 * @param {string} date - YYYY-MM-DD
 * @param {string} employeeId - Employee ID
 * @returns {Promise<boolean>} True if already rostered
 */
async function isEmployeeRostered(db, date, employeeId) {
    const stmt = db.prepare(
        `SELECT id FROM roster_schedule WHERE date = ? AND employee_id = ?`
    );
    const result = await stmt.bind(date, employeeId).first();
    return !!result;
}

// ============================================
// OFF SCHEDULE QUERIES
// ============================================

/**
 * Insert off schedule entry
 * @param {D1Database} db 
 * @param {Object} offData 
 * @param {string} offData.id - UUID
 * @param {string} offData.employee_id - Employee ID
 * @param {number} offData.day_of_week - 1=Monday to 7=Sunday
 * @param {string} offData.created_at - ISO 8601 timestamp
 * @param {string} offData.created_by - Admin user (optional)
 * @returns {Promise<Object>} Result object
 */
async function insertOffSchedule(db, offData) {
    const stmt = db.prepare(
        `INSERT INTO off_schedule (id, employee_id, day_of_week, created_at, created_by) 
         VALUES (?, ?, ?, ?, ?)`
    );
    
    return await stmt
        .bind(
            offData.id,
            offData.employee_id,
            offData.day_of_week,
            offData.created_at,
            offData.created_by || null
        )
        .run();
}

/**
 * Get off schedule for a specific employee
 * @param {D1Database} db 
 * @param {string} employeeId - Employee ID
 * @returns {Promise<Array>} Array of off schedule entries
 */
async function getOffScheduleByEmployee(db, employeeId) {
    const stmt = db.prepare(
        `SELECT o.*, e.name as employee_name, e.role
         FROM off_schedule o
         LEFT JOIN employees e ON o.employee_id = e.employee_id
         WHERE o.employee_id = ?
         ORDER BY o.day_of_week ASC`
    );
    const result = await stmt.bind(employeeId).all();
    return result.results || [];
}

/**
 * Get all off schedules (with employee info)
 * @param {D1Database} db 
 * @returns {Promise<Array>} Array of all off schedule entries
 */
async function getAllOffSchedules(db) {
    const stmt = db.prepare(
        `SELECT o.*, e.name as employee_name, e.role
         FROM off_schedule o
         LEFT JOIN employees e ON o.employee_id = e.employee_id
         ORDER BY e.role ASC, e.name ASC, o.day_of_week ASC
         LIMIT 500`
    );
    const result = await stmt.all();
    return result.results || [];
}

/**
 * Get off schedules by specific day of week
 * @param {D1Database} db 
 * @param {number} dayOfWeek - 1=Monday to 7=Sunday
 * @returns {Promise<Array>} Array of off schedule entries for that day
 */
async function getOffSchedulesByDay(db, dayOfWeek) {
    const stmt = db.prepare(
        `SELECT o.*, e.name as employee_name, e.role
         FROM off_schedule o
         LEFT JOIN employees e ON o.employee_id = e.employee_id
         WHERE o.day_of_week = ?
         ORDER BY e.role ASC, e.name ASC
         LIMIT 200`
    );
    const result = await stmt.bind(dayOfWeek).all();
    return result.results || [];
}

/**
 * Delete off schedule entry
 * @param {D1Database} db 
 * @param {string} offScheduleId - Off schedule UUID
 * @returns {Promise<Object>} Result object
 */
async function deleteOffSchedule(db, offScheduleId) {
    const stmt = db.prepare(`DELETE FROM off_schedule WHERE id = ?`);
    return await stmt.bind(offScheduleId).run();
}

/**
 * Check if employee has off schedule on a specific date
 * @param {D1Database} db 
 * @param {string} employeeId - Employee ID
 * @param {string} date - YYYY-MM-DD format
 * @returns {Promise<Object|null>} Off schedule entry if found, null otherwise
 */
async function checkEmployeeOffOnDate(db, employeeId, date) {
    // Convert date string to day of week (1=Monday to 7=Sunday)
    const dateObj = new Date(date + 'T00:00:00Z');
    let dayOfWeek = dateObj.getUTCDay(); // 0=Sunday, 1=Monday, ..., 6=Saturday
    
    // Convert to our format: 1=Monday to 7=Sunday
    if (dayOfWeek === 0) {
        dayOfWeek = 7; // Sunday
    }
    
    const stmt = db.prepare(
        `SELECT o.*, e.name as employee_name, e.role
         FROM off_schedule o
         LEFT JOIN employees e ON o.employee_id = e.employee_id
         WHERE o.employee_id = ? AND o.day_of_week = ?`
    );
    
    const result = await stmt.bind(employeeId, dayOfWeek).first();
    return result;
}
