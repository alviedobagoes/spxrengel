/**
 * Face-API.js Setup and Helper Functions
 * Handles model loading and face detection operations
 */

import { 
    FACE_CONFIG, 
    CAMERA_CONFIG,
    VALIDATION_CONFIG,
    debugLog, 
    errorLog 
} from './config.js?v=2026111408';

// Global state for models
let modelsLoaded = false;
let modelsWarmedUp = false;
let modelLoadPromise = null;
let cachedDetectionOptions = null;
let captureCanvas = null;

/**
 * Wait until window.faceapi is available (since face-api.min.js is loaded with defer)
 * @param {number} timeoutMs - Max wait time
 * @returns {Promise<void>}
 */
async function waitForFaceApi(timeoutMs = 10000) {
    if (typeof window.faceapi !== 'undefined') return;
    const start = Date.now();
    while (typeof window.faceapi === 'undefined') {
        if (Date.now() - start > timeoutMs) {
            throw new Error('Pustaka Face-API gagal dimuat. Periksa koneksi internet Anda.');
        }
        await new Promise(r => setTimeout(r, 50));
    }
}

/**
 * Load face-api.js models
 * Loads all required models for face detection and recognition
 * @returns {Promise<boolean>} True if models loaded successfully
 */
async function loadFaceModels() {
    // If already loaded, return immediately
    if (modelsLoaded) {
        debugLog('Face models already loaded');
        return true;
    }
    
    // If loading is in progress, return the existing promise
    if (modelLoadPromise) {
        debugLog('Face models loading in progress...');
        return modelLoadPromise;
    }
    
    // Start loading
    modelLoadPromise = (async () => {
        try {
            await waitForFaceApi();
            debugLog('Loading face-api.js models...');
            const modelPath = FACE_CONFIG.MODEL_PATH;
            
            // Load all required models in parallel
            await Promise.all([
                faceapi.nets.tinyFaceDetector.loadFromUri(modelPath),
                faceapi.nets.faceLandmark68Net.loadFromUri(modelPath),
                faceapi.nets.faceRecognitionNet.loadFromUri(modelPath)
            ]);
            
            modelsLoaded = true;
            debugLog('Face models loaded successfully');
            
            // Pre-warm WebGL shaders asynchronously so first camera frame doesn't freeze
            warmUpFaceModels().catch(() => {});
            
            return true;
            
        } catch (error) {
            errorLog('Failed to load face models', error);
            modelLoadPromise = null; // Reset so it can be retried
            throw new Error('Failed to load face recognition models. Please refresh the page.');
        }
    })();
    
    return modelLoadPromise;
}

/**
 * Warm up TensorFlow.js / WebGL shaders using a tiny offscreen canvas
 * Eliminates the 1-2s freeze on the first video frame on low-end devices
 */
async function warmUpFaceModels() {
    if (!modelsLoaded || modelsWarmedUp) return;
    try {
        const dummyCanvas = document.createElement('canvas');
        dummyCanvas.width = 64;
        dummyCanvas.height = 64;
        const ctx = dummyCanvas.getContext('2d');
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, 64, 64);
        
        const tinyOpts = new faceapi.TinyFaceDetectorOptions({
            inputSize: 128,
            scoreThreshold: 0.9
        });
        await faceapi.detectSingleFace(dummyCanvas, tinyOpts);
        modelsWarmedUp = true;
        debugLog('✓ Face models WebGL shaders warmed up');
    } catch (e) {
        // Ignore warm-up warnings
    }
}

/**
 * Check if models are loaded
 * @returns {boolean} True if models are loaded
 */
function areModelsLoaded() {
    return modelsLoaded;
}

/**
 * Get face detection options (cached instance to avoid per-frame object allocation)
 * @returns {Object} TinyFaceDetector options
 */
function getDetectionOptions() {
    if (!cachedDetectionOptions && typeof window.faceapi !== 'undefined') {
        cachedDetectionOptions = new faceapi.TinyFaceDetectorOptions({
            inputSize: FACE_CONFIG.DETECTION_OPTIONS.inputSize,
            scoreThreshold: FACE_CONFIG.DETECTION_OPTIONS.scoreThreshold
        });
    }
    return cachedDetectionOptions;
}

/**
 * STAGE 1 (LIGHTWEIGHT): Detect only the face bounding box without landmarks or 128-D descriptor
 * Runs in ~15-25ms even on low-end mobile devices!
 * @param {HTMLVideoElement} videoElement - Video element
 * @returns {Promise<Object|null>} Normalized object { detection: FaceDetection } or null
 */
async function detectFaceBoxOnly(videoElement) {
    if (!modelsLoaded) return null;
    try {
        const boxDetection = await faceapi.detectSingleFace(videoElement, getDetectionOptions());
        if (!boxDetection) return null;
        return { detection: boxDetection };
    } catch (error) {
        return null;
    }
}

/**
 * STAGE 2 (FULL RECOGNITION): Detect single face with 68 landmarks and 128-D descriptor
 * Uses detectSingleFace instead of detectAllFaces for faster single-person execution
 * @param {HTMLVideoElement} videoElement - Video element
 * @returns {Promise<Object|null>} Full face detection with descriptor or null
 */
async function detectSingleFace(videoElement) {
    if (!modelsLoaded) {
        throw new Error('Models not loaded. Call loadFaceModels() first.');
    }
    
    try {
        // Detect highest confidence single face + landmarks + 128-D descriptor
        const detection = await faceapi
            .detectSingleFace(videoElement, getDetectionOptions())
            .withFaceLandmarks()
            .withFaceDescriptor();
        
        return detection || null;
        
    } catch (error) {
        errorLog('Face detection error', error);
        return null;
    }
}

/**
 * Get face descriptor from video element
 * @param {HTMLVideoElement} videoElement - Video element
 * @returns {Promise<Float32Array|null>} Face descriptor or null
 */
async function getFaceDescriptor(videoElement) {
    const detection = await detectSingleFace(videoElement);
    
    if (!detection) {
        return null;
    }
    
    return detection.descriptor;
}

/**
 * Detect all faces in video element
 * @param {HTMLVideoElement} videoElement - Video element
 * @returns {Promise<Array>} Array of face detections
 */
async function detectAllFaces(videoElement) {
    if (!modelsLoaded) {
        throw new Error('Models not loaded. Call loadFaceModels() first.');
    }
    
    try {
        const detections = await faceapi
            .detectAllFaces(videoElement, getDetectionOptions())
            .withFaceLandmarks()
            .withFaceDescriptors();
        
        return detections;
        
    } catch (error) {
        errorLog('Face detection error', error);
        return [];
    }
}

/**
 * Draw face detection on canvas
 * @param {HTMLCanvasElement} canvas - Canvas element
 * @param {Object} detection - Face detection object
 * @param {string} label - Label to display (optional)
 */
function drawFaceDetection(canvas, detection, label = '') {
    if (!detection) return;
    
    const ctx = canvas.getContext('2d');
    const box = detection.detection.box;
    
    // Draw bounding box
    ctx.strokeStyle = FACE_CONFIG.CANVAS_OPTIONS.boxColor;
    ctx.lineWidth = FACE_CONFIG.CANVAS_OPTIONS.boxLineWidth;
    ctx.strokeRect(box.x, box.y, box.width, box.height);
    
    // Draw label if provided
    if (label) {
        ctx.fillStyle = FACE_CONFIG.CANVAS_OPTIONS.textColor;
        ctx.font = FACE_CONFIG.CANVAS_OPTIONS.textFont;
        
        const textMetrics = ctx.measureText(label);
        const textX = box.x;
        const textY = box.y - FACE_CONFIG.CANVAS_OPTIONS.textPadding;
        
        // Draw text background
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(
            textX, 
            textY - 20, 
            textMetrics.width + 10, 
            25
        );
        
        // Draw text
        ctx.fillStyle = FACE_CONFIG.CANVAS_OPTIONS.textColor;
        ctx.fillText(label, textX + 5, textY - 3);
    }
}

/**
 * Clear canvas
 * @param {HTMLCanvasElement} canvas - Canvas element
 */
function clearCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/**
 * Compare two 128-D face descriptors using fast inline Euclidean distance
 * Avoids intermediate array allocations on low-end devices
 * @param {Float32Array|Array} descriptor1 - First descriptor
 * @param {Float32Array|Array} descriptor2 - Second descriptor
 * @returns {number} Euclidean distance (lower = more similar)
 */
function compareFaces(descriptor1, descriptor2) {
    let sum = 0;
    const len = descriptor1.length;
    for (let i = 0; i < len; i++) {
        const diff = descriptor1[i] - descriptor2[i];
        sum += diff * diff;
    }
    return Math.sqrt(sum);
}

/**
 * Parse a raw face_descriptor value into a Float32Array(128) once
 * @param {*} fd - Raw descriptor (Float32Array, Array, JSON string, or space-separated string)
 * @returns {Float32Array|null}
 */
function parseSingleDescriptor(fd) {
    if (!fd) return null;
    if (fd instanceof Float32Array) {
        return fd.length === 128 ? fd : null;
    }
    if (Array.isArray(fd)) {
        return fd.length === 128 ? new Float32Array(fd) : null;
    }
    if (typeof fd === 'string') {
        try {
            const parsed = JSON.parse(fd);
            if (Array.isArray(parsed) && parsed.length === 128) {
                return new Float32Array(parsed);
            }
        } catch (e) {
            const nums = fd.trim().split(/\s+/).map(Number).filter(n => !isNaN(n));
            if (nums.length === 128) {
                return new Float32Array(nums);
            }
        }
    }
    return null;
}

/**
 * Pre-parse all known faces' descriptors into Float32Array once at load time
 * Eliminates repeated JSON.parse() and garbage collection during camera scanning
 * @param {Array} knownFaces - Raw array from API
 * @returns {Array} Prepared array with .parsedDescriptor (Float32Array)
 */
function prepareKnownFaces(knownFaces) {
    if (!Array.isArray(knownFaces)) return [];
    const prepared = [];
    for (const face of knownFaces) {
        const parsedDescriptor = face.parsedDescriptor instanceof Float32Array
            ? face.parsedDescriptor
            : parseSingleDescriptor(face.face_descriptor);
        if (parsedDescriptor) {
            prepared.push({
                ...face,
                parsedDescriptor
            });
        }
    }
    debugLog(`✓ Pre-parsed ${prepared.length} face descriptors into Float32Array memory`);
    return prepared;
}

/**
 * Find matching face from a list of known descriptors
 * Uses pre-parsed Float32Array descriptors for sub-millisecond matching
 * @param {Float32Array} targetDescriptor - Descriptor to match
 * @param {Array} knownFaces - Array of {id, name, employee_id, face_descriptor, parsedDescriptor}
 * @returns {Object|null} Matched face or null
 */
function findMatchingFace(targetDescriptor, knownFaces) {
    if (!targetDescriptor || !knownFaces || knownFaces.length === 0) return null;
    
    let bestMatch = null;
    let bestDistance = Infinity;
    
    for (let i = 0; i < knownFaces.length; i++) {
        const knownFace = knownFaces[i];
        // Use pre-parsed Float32Array if available, or parse once and cache it on the object
        let knownDescriptor = knownFace.parsedDescriptor;
        if (!knownDescriptor) {
            knownDescriptor = parseSingleDescriptor(knownFace.face_descriptor);
            if (knownDescriptor) {
                knownFace.parsedDescriptor = knownDescriptor;
            } else {
                continue;
            }
        }
        
        const distance = compareFaces(targetDescriptor, knownDescriptor);
        
        if (distance < bestDistance) {
            bestDistance = distance;
            bestMatch = knownFace;
        }
    }
    
    // Check if best match is within threshold
    if (bestMatch && bestDistance < FACE_CONFIG.MATCH_THRESHOLD) {
        debugLog(`Match found: ${bestMatch.name} (distance: ${bestDistance.toFixed(3)})`);
        return {
            ...bestMatch,
            distance: bestDistance
        };
    }
    
    return null;
}

/**
 * Capture photo from video element (optimized with downscaling & reusable canvas)
 * @param {HTMLVideoElement} videoElement - Video element
 * @returns {string} Base64 encoded image (data URI)
 */
function capturePhotoFromVideo(videoElement) {
    if (!captureCanvas) {
        captureCanvas = document.createElement('canvas');
    }
    
    const srcWidth = videoElement.videoWidth || 480;
    const srcHeight = videoElement.videoHeight || 360;
    const maxW = CAMERA_CONFIG.maxCaptureWidth || 480;
    
    let targetWidth = srcWidth;
    let targetHeight = srcHeight;
    if (srcWidth > maxW) {
        const scale = maxW / srcWidth;
        targetWidth = maxW;
        targetHeight = Math.round(srcHeight * scale);
    }
    
    captureCanvas.width = targetWidth;
    captureCanvas.height = targetHeight;
    
    const ctx = captureCanvas.getContext('2d');
    ctx.drawImage(videoElement, 0, 0, targetWidth, targetHeight);
    
    // Convert to base64 with quality settings
    return captureCanvas.toDataURL(
        CAMERA_CONFIG.imageFormat, 
        CAMERA_CONFIG.imageQuality
    );
}

/**
 * Validate face descriptor
 * @param {*} descriptor - Descriptor to validate
 * @returns {boolean} True if valid
 */
function isValidDescriptor(descriptor) {
    if (!descriptor) return false;
    
    const length = descriptor.length || 0;
    return length === VALIDATION_CONFIG.FACE_DESCRIPTOR_LENGTH;
}

/**
 * Convert descriptor to array
 * @param {Float32Array|Array} descriptor - Face descriptor
 * @returns {Array<number>} Array of numbers
 */
function descriptorToArray(descriptor) {
    return Array.from(descriptor);
}

/**
 * Initialize webcam
 * @param {HTMLVideoElement} videoElement - Video element
 * @returns {Promise<MediaStream>} Media stream
 */
async function initializeWebcam(videoElement) {
    try {
        debugLog(`Initializing webcam (lowEndMode=${FACE_CONFIG.IS_LOW_END})...`);
        
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                video: FACE_CONFIG.VIDEO_CONSTRAINTS,
                audio: false
            });
        } catch (constraintErr) {
            // Fallback to basic front camera if device rejects specific resolution/frameRate
            stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user' },
                audio: false
            });
        }
        
        videoElement.srcObject = stream;
        
        // Wait for video to be ready with timeout
        await new Promise((resolve, reject) => {
            if (videoElement.readyState >= 2) {
                resolve();
                return;
            }
            const timeout = setTimeout(() => {
                reject(new Error('Video metadata load timeout'));
            }, 10000); // 10 second timeout
            
            videoElement.onloadedmetadata = () => {
                clearTimeout(timeout);
                resolve();
            };
        });
        
        debugLog('Webcam initialized successfully');
        return stream;
        
    } catch (error) {
        errorLog('Failed to initialize webcam', error);
        
        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
            throw new Error('Camera permission denied. Please allow camera access and refresh the page.');
        } else if (error.name === 'NotFoundError') {
            throw new Error('No camera found. Please connect a camera and refresh the page.');
        } else if (error.message === 'Video metadata load timeout') {
            throw new Error('Camera initialization timeout. Please check your camera and try again.');
        } else {
            throw new Error('Failed to access camera. Please check your camera settings.');
        }
    }
}

/**
 * Stop webcam stream
 * @param {MediaStream} stream - Media stream to stop
 */
function stopWebcam(stream) {
    if (stream) {
        stream.getTracks().forEach(track => track.stop());
        debugLog('Webcam stopped');
    }
}

/**
 * Resize canvas to match video dimensions
 * @param {HTMLCanvasElement} canvas - Canvas element
 * @param {HTMLVideoElement} videoElement - Video element
 */
function resizeCanvas(canvas, videoElement) {
    canvas.width = videoElement.videoWidth;
    canvas.height = videoElement.videoHeight;
}

/**
 * Get face detection status message
 * @param {number} faceCount - Number of faces detected
 * @returns {string} Status message
 */
function getFaceStatusMessage(faceCount) {
    if (faceCount === 0) {
        return 'No face detected';
    } else if (faceCount === 1) {
        return 'Face detected';
    } else {
        return `Multiple faces detected (${faceCount}) - only one person allowed`;
    }
}

/**
 * Calculate confidence percentage from distance
 * @param {number} distance - Euclidean distance
 * @returns {number} Confidence percentage (0-100)
 */
function distanceToConfidence(distance) {
    // Convert distance to confidence (inverse relationship)
    // Distance 0 = 100% confidence
    // Distance 0.6 = 0% confidence
    const maxDistance = 0.6;
    const confidence = Math.max(0, Math.min(100, (1 - (distance / maxDistance)) * 100));
    return Math.round(confidence);
}

// Export all functions
export {
    // Model loading
    loadFaceModels,
    warmUpFaceModels,
    areModelsLoaded,
    
    // Face detection
    detectFaceBoxOnly,
    detectSingleFace,
    detectAllFaces,
    getFaceDescriptor,
    
    // Face matching
    prepareKnownFaces,
    compareFaces,
    findMatchingFace,
    
    // Drawing
    drawFaceDetection,
    clearCanvas,
    
    // Camera
    initializeWebcam,
    stopWebcam,
    capturePhotoFromVideo,
    resizeCanvas,
    
    // Validation
    isValidDescriptor,
    descriptorToArray,
    
    // Utilities
    getDetectionOptions,
    getFaceStatusMessage,
    distanceToConfidence
};
