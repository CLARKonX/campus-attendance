import { initializeDashboard } from '../assets/js/dashboard.js';
import { supabase } from '../assets/js/supabase-client.js';

const dashboardReady = initializeDashboard('student');

const dashboard = document.querySelector('[data-dashboard-role="student"]');
const video = document.querySelector('#qr-camera');
const cameraEmpty = document.querySelector('#camera-empty');
const scannerStatus = document.querySelector('#scanner-status');
const scannerIndicator = document.querySelector('#scanner-indicator');
const scanResultDialog = document.querySelector('#scan-result-dialog');
const scanResultIcon = document.querySelector('#scan-result-icon');
const scanResultTitle = document.querySelector('#scan-result-title');
const scanResultMessage = document.querySelector('#scan-result-message');
const startButton = document.querySelector('#start-scanner');
const stopButton = document.querySelector('#stop-scanner');
const historyBody = document.querySelector('#attendance-history-body');
const historyStatus = document.querySelector('#attendance-history-status');
const historyCourse = document.querySelector('#history-course');
const historyPeriod = document.querySelector('#history-period');
const overviewCourseCount = document.querySelector('#overview-course-count');
const overviewCourseNote = document.querySelector('#overview-course-note');
const overviewAverageAttendance = document.querySelector('#overview-average-attendance');
const overviewClassesAttended = document.querySelector('#overview-classes-attended');
const overviewCoursesBody = document.querySelector('#overview-courses-body');
const overviewLatestBody = document.querySelector('#overview-latest-body');
const studentCoursesBody = document.querySelector('#student-courses-body');
const courseListStatus = document.querySelector('#course-list-status');
const courseSearch = document.querySelector('#course-search');
const availableCoursesBody = document.querySelector('#available-courses-body');
const availableCourseStatus = document.querySelector('#available-course-status');
const academicForm = document.querySelector('#student-academic-form');
const academicStatus = document.querySelector('#student-academic-status');

let cameraStream = null;
let scanTimer = null;
let scanInProgress = false;
let qrDetector = null;
let jsQrDecoder = null;
let scanCanvas = null;
let scanContext = null;
let attendanceHistory = [];
let studentCourses = [];
let availableCourses = [];
let courseRequests = new Map();
let currentStudentId = null;

dashboardReady.then((authorized) => {
	if (authorized) refreshStudentDashboard();
});

function renderAttendanceHistory() {
	const selectedCourse = historyCourse.value;
	const cutoff = historyPeriod.value === '30' ? Date.now() - 30 * 24 * 60 * 60 * 1000 : 0;
	const filteredHistory = attendanceHistory.filter((record) => {
		const withinPeriod = !cutoff || new Date(record.submitted_at).getTime() >= cutoff;
		return (!selectedCourse || record.course_id === selectedCourse) && withinPeriod;
	});
	if (!filteredHistory.length) {
		historyStatus.textContent = attendanceHistory.length ? 'No records match these filters' : 'No attendance records';
		historyBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>No attendance records</strong><span>Submitted attendance will appear here.</span></td></tr>';
		return;
	}

	historyStatus.textContent = `${filteredHistory.length} record${filteredHistory.length === 1 ? '' : 's'}`;
	historyBody.replaceChildren(...filteredHistory.map((record) => {
		const row = document.createElement('tr');
		const values = [
			new Date(record.submitted_at).toLocaleString(),
			`${record.course_code} · ${record.course_title}`,
			new Date(record.session_started_at).toLocaleString(),
			record.status === 'pending' ? 'Pending verification' : record.status
		];
		for (const value of values) {
			const cell = document.createElement('td');
			cell.textContent = value;
			row.append(cell);
		}
		return row;
	}));
}

async function loadAttendanceHistory() {
	historyStatus.textContent = 'Loading attendance';
	const { data, error } = await supabase.rpc('get_student_attendance_history');
	if (error) {
		historyStatus.textContent = 'Unable to load attendance';
		historyBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>Attendance history could not be loaded</strong><span>Check that the latest attendance migration has been applied.</span></td></tr>';
		return;
	}

	attendanceHistory = data ?? [];
	const previousCourse = historyCourse.value;
	const courses = new Map(attendanceHistory.map((record) => [record.course_id, `${record.course_code} · ${record.course_title}`]));
	historyCourse.replaceChildren(new Option('All courses', ''));
	for (const [courseId, label] of courses) historyCourse.add(new Option(label, courseId));
	historyCourse.value = courses.has(previousCourse) ? previousCourse : '';
	renderAttendanceHistory();
	renderLatestAttendance();
}

function renderLatestAttendance() {
	const latestRecords = attendanceHistory.slice(0, 5);
	if (!latestRecords.length) {
		overviewLatestBody.innerHTML = '<tr><td class="table-empty" colspan="3"><strong>No attendance yet</strong><span>Your submissions will appear here.</span></td></tr>';
		return;
	}

	overviewLatestBody.replaceChildren(...latestRecords.map((record) => {
		const row = document.createElement('tr');
		const status = record.status === 'pending' ? 'Pending verification' : record.status;
		for (const value of [new Date(record.submitted_at).toLocaleString(), `${record.course_code} · ${record.course_title}`, status]) {
			const cell = document.createElement('td');
			cell.textContent = value;
			row.append(cell);
		}
		return row;
	}));
}

function makeCourseRow({ course, summary, error }) {
	const row = document.createElement('tr');
	const cells = [
		`${course.course_code} · ${course.course_title}`,
		course.semester,
		error || !summary ? '--' : `${summary.attended_sessions} / ${summary.completed_sessions}`,
		error || !summary || Number(summary.completed_sessions) === 0 ? '--' : `${Number(summary.attendance_percentage).toFixed(1)}%`
	];
	for (const value of cells) {
		const cell = document.createElement('td');
		cell.textContent = value;
		row.append(cell);
	}
	return row;
}

function renderStudentCourseDirectory() {
	const query = courseSearch.value.trim().toLowerCase();
	const filteredCourses = studentCourses.filter(({ course }) =>
		`${course.course_code} ${course.course_title} ${course.semester}`.toLowerCase().includes(query)
	);
	courseListStatus.textContent = `${filteredCourses.length} course${filteredCourses.length === 1 ? '' : 's'}`;
	if (!filteredCourses.length) {
		const message = studentCourses.length ? 'No matching courses' : 'No registered courses';
		const detail = studentCourses.length ? 'Try another course code, title, or semester.' : 'Your enrolled courses will appear here.';
		studentCoursesBody.innerHTML = `<tr><td class="table-empty" colspan="4"><strong>${message}</strong><span>${detail}</span></td></tr>`;
		renderAvailableCourses();
		return;
	}
	studentCoursesBody.replaceChildren(...filteredCourses.map(makeCourseRow));
	renderAvailableCourses();
}

function renderAvailableCourses() {
	if (!currentStudentId) return;
	const query = courseSearch.value.trim().toLowerCase();
	const enrolledIds = new Set(studentCourses.map(({ course }) => course.id));
	const filteredCourses = availableCourses.filter((course) =>
		`${course.course_code} ${course.course_title} ${course.department} ${course.semester}`.toLowerCase().includes(query)
	);
	availableCourseStatus.textContent = `${filteredCourses.length} available course${filteredCourses.length === 1 ? '' : 's'}`;
	if (!filteredCourses.length) {
		const message = availableCourses.length ? 'No matching courses' : 'No courses available for your department and level';
		availableCoursesBody.innerHTML = `<tr><td class="table-empty" colspan="5"><strong>${message}</strong><span>Check again after lecturers publish courses for your programme.</span></td></tr>`;
		return;
	}

	availableCoursesBody.replaceChildren(...filteredCourses.map((course) => {
		const row = document.createElement('tr');
		for (const value of [
			`${course.course_code} · ${course.course_title}`,
			course.department,
			`${course.level} level`,
			course.semester
		]) {
			const cell = document.createElement('td');
			cell.textContent = value;
			row.append(cell);
		}

		const actionCell = document.createElement('td');
		const requestStatus = courseRequests.get(course.id);
		if (enrolledIds.has(course.id) || requestStatus === 'approved') {
			actionCell.textContent = 'Enrolled';
		} else if (requestStatus === 'pending') {
			actionCell.textContent = 'Pending approval';
		} else {
			const button = document.createElement('button');
			button.className = 'enroll-student-button';
			button.type = 'button';
			button.dataset.courseRequest = course.id;
			button.textContent = requestStatus === 'rejected' ? 'Request again' : 'Request enrollment';
			actionCell.append(button);
		}
		row.append(actionCell);
		return row;
	}));
}

async function loadAvailableCourses() {
	availableCourseStatus.textContent = 'Loading matching courses';
	const { data: { user }, error: userError } = await supabase.auth.getUser();
	if (userError || !user) {
		availableCourseStatus.textContent = 'Sign in to view available courses';
		return;
	}
	currentStudentId = user.id;

	const { data: student, error: studentError } = await supabase.from('students')
		.select('department, level')
		.eq('user_id', user.id)
		.maybeSingle();
	if (studentError) {
		academicStatus.textContent = 'Student details could not be loaded.';
		availableCourseStatus.textContent = 'Unable to load student profile';
		return;
	}
	if (student?.department) academicForm.elements.department.value = student.department;
	if (student?.level) academicForm.elements.level.value = String(student.level);
	if (!student?.department || !student?.level) {
		academicStatus.textContent = 'Save your department and level to find matching courses.';
		availableCourses = [];
		courseRequests.clear();
		renderAvailableCourses();
		availableCourseStatus.textContent = 'Complete your student profile first';
		return;
	}

	const [coursesResult, requestsResult] = await Promise.all([
		supabase.from('courses').select('id, course_code, course_title, department, level, semester')
			.eq('is_active', true).order('course_code'),
		supabase.from('course_enrollment_requests').select('course_id, status').eq('student_id', user.id)
	]);
	if (coursesResult.error || requestsResult.error) {
		availableCourseStatus.textContent = 'Available courses could not be loaded';
		availableCoursesBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Course catalogue unavailable</strong><span>Check that database migration 010 has been applied.</span></td></tr>';
		return;
	}
	availableCourses = coursesResult.data ?? [];
	courseRequests = new Map((requestsResult.data ?? []).map((request) => [request.course_id, request.status]));
	academicStatus.textContent = `${student.department} · ${student.level} level`;
	renderAvailableCourses();
}

async function saveAcademicProfile(event) {
	event.preventDefault();
	const submitButton = academicForm.querySelector('button[type="submit"]');
	submitButton.disabled = true;
	academicStatus.textContent = 'Saving department and level';
	try {
		const values = Object.fromEntries(new FormData(academicForm).entries());
		const { error } = await supabase.rpc('set_student_academic_profile', {
			target_department: values.department.trim(),
			target_level: Number(values.level)
		});
		if (error) throw error;
		academicStatus.textContent = 'Student profile saved';
		await Promise.all([loadStudentOverview(), loadAvailableCourses()]);
	} catch (error) {
		academicStatus.textContent = error.message || 'Student profile could not be saved';
	} finally {
		submitButton.disabled = false;
	}
}

async function requestCourseEnrollment(button) {
	button.disabled = true;
	availableCourseStatus.textContent = 'Submitting enrollment request';
	const { error } = await supabase.rpc('request_course_enrollment', {
		target_course_id: button.dataset.courseRequest
	});
	if (error) {
		availableCourseStatus.textContent = error.message || 'Enrollment request could not be submitted';
		button.disabled = false;
		return;
	}
	await loadAvailableCourses();
}

async function loadStudentOverview() {
	const { data, error } = await supabase.from('course_enrollments')
		.select('course_id, courses(id, course_code, course_title, semester)')
		.order('enrolled_at', { ascending: false });
	if (error) {
		overviewCourseCount.textContent = '--';
		overviewCourseNote.textContent = 'Could not load course enrollments';
		overviewAverageAttendance.textContent = '--';
		overviewClassesAttended.textContent = '--';
		overviewCoursesBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>Courses could not be loaded</strong><span>Check your enrollment and database access.</span></td></tr>';
		studentCourses = [];
		courseListStatus.textContent = 'Unable to load courses';
		studentCoursesBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>Courses could not be loaded</strong><span>Check your enrollment and database access.</span></td></tr>';
		return;
	}

	const courses = (data ?? []).map((enrollment) => enrollment.courses).filter(Boolean);
	studentCourses = [];
	overviewCourseCount.textContent = String(courses.length);
	overviewCourseNote.textContent = `${courses.length} registered course${courses.length === 1 ? '' : 's'}`;
	if (!courses.length) {
		overviewAverageAttendance.textContent = '--';
		overviewClassesAttended.textContent = '0';
		overviewCoursesBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>No registered courses</strong><span>Your enrolled courses will appear here.</span></td></tr>';
		renderStudentCourseDirectory();
		return;
	}

	const summaries = await Promise.all(courses.map(async (course) => {
		const { data: summaryData, error: summaryError } = await supabase.rpc('get_course_attendance_summary', {
			target_course_id: course.id
		});
		const summary = Array.isArray(summaryData) ? summaryData[0] : summaryData;
		return { course, summary, error: summaryError };
	}));
	studentCourses = summaries;
	const validSummaries = summaries.filter((item) => !item.error && item.summary);
	const completedClasses = validSummaries.reduce((total, item) => total + Number(item.summary.completed_sessions), 0);
	const attendedClasses = validSummaries.reduce((total, item) => total + Number(item.summary.attended_sessions), 0);
	overviewAverageAttendance.textContent = completedClasses ? `${(attendedClasses * 100 / completedClasses).toFixed(1)}%` : '--';
	overviewClassesAttended.textContent = String(attendedClasses);

	overviewCoursesBody.replaceChildren(...studentCourses.map(makeCourseRow));
	renderStudentCourseDirectory();
}

async function refreshStudentDashboard() {
	await Promise.all([loadAttendanceHistory(), loadStudentOverview(), loadAvailableCourses()]);
}

function stopCamera() {
	window.clearTimeout(scanTimer);
	scanTimer = null;
	scanInProgress = false;
	cameraStream?.getTracks().forEach((track) => track.stop());
	cameraStream = null;
	video.srcObject = null;
	video.hidden = true;
	cameraEmpty.hidden = false;
	scannerIndicator.textContent = 'Camera off';
	startButton.hidden = false;
	stopButton.hidden = true;
}

function showScanResult(type, title, message) {
	scanResultDialog.dataset.type = type;
	scanResultIcon.textContent = type === 'error' ? '!' : type === 'info' ? 'i' : '✓';
	scanResultTitle.textContent = title;
	scanResultMessage.textContent = message;
	if (!scanResultDialog.open) scanResultDialog.showModal();
}

async function ensureQrDecoder() {
	if ('BarcodeDetector' in window) {
		try {
			if (!qrDetector) {
				const supportedFormats = typeof window.BarcodeDetector.getSupportedFormats === 'function'
					? await window.BarcodeDetector.getSupportedFormats()
					: ['qr_code'];
				if (supportedFormats.includes('qr_code')) {
					qrDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
				}
			}
			if (qrDetector) return;
		} catch {
			qrDetector = null;
		}
	}

	if (!jsQrDecoder) {
		const { default: jsQR } = await import('https://esm.sh/jsqr@1.4.0');
		jsQrDecoder = jsQR;
	}
}

async function decodeVideoFrame() {
	if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
		return null;
	}

	if (qrDetector) {
		try {
			const codes = await qrDetector.detect(video);
			return codes[0]?.rawValue ?? null;
		} catch {
			qrDetector = null;
			await ensureQrDecoder();
		}
	}

	if (!jsQrDecoder) return null;
	if (!scanCanvas) {
		scanCanvas = document.createElement('canvas');
		scanContext = scanCanvas.getContext('2d', { willReadFrequently: true });
	}
	if (!scanContext) return null;

	const maxDimension = 640;
	const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
	const width = Math.max(1, Math.round(video.videoWidth * scale));
	const height = Math.max(1, Math.round(video.videoHeight * scale));
	if (scanCanvas.width !== width || scanCanvas.height !== height) {
		scanCanvas.width = width;
		scanCanvas.height = height;
	}

	scanContext.drawImage(video, 0, 0, width, height);
	const imageData = scanContext.getImageData(0, 0, width, height);
	const code = jsQrDecoder(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
	return code?.data ?? null;
}

async function detectCode() {
	if (!cameraStream || scanInProgress) return;
	scanInProgress = true;
	try {
		const rawValue = await decodeVideoFrame();
		if (rawValue) {
			await submitScannedCode(rawValue);
			return;
		}
	} catch {
		scannerStatus.textContent = 'Could not read the camera image. Adjust the code and try again.';
	} finally {
		scanInProgress = false;
	}
	if (cameraStream) scanTimer = window.setTimeout(detectCode, 280);
}

async function submitScannedCode(rawValue) {
	stopCamera();
	scannerStatus.textContent = 'QR code found. Checking the session and your course enrollment…';

	const sessionToken = String(rawValue ?? '').trim();
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionToken)) {
		const message = 'This QR code is not an attendance session code.';
		scannerStatus.textContent = message;
		showScanResult('error', 'Invalid QR code', message);
		return;
	}

	const { data, error } = await supabase.rpc('submit_attendance', { session_token: sessionToken });
	if (error) {
		const details = error.message.toLowerCase();
		if (details.includes('already been submitted')) {
			const message = 'Your attendance was already submitted for this session.';
			scannerStatus.textContent = message;
			showScanResult('info', 'Already recorded', message);
			await refreshStudentDashboard();
		} else if (details.includes('expired') || details.includes('closed') || details.includes('invalid')) {
			const message = 'This attendance QR code has expired or the session is closed.';
			scannerStatus.textContent = message;
			showScanResult('error', 'Session unavailable', message);
		} else if (details.includes('has not started')) {
			const message = 'This attendance session has not started yet. Try again at the scheduled time.';
			scannerStatus.textContent = message;
			showScanResult('info', 'Session is scheduled', message);
		} else if (details.includes('not enrolled')) {
			const message = 'You are not registered for this course, so attendance was not recorded.';
			scannerStatus.textContent = message;
			showScanResult('error', 'Not enrolled', message);
		} else {
			const message = error.message || 'Attendance could not be submitted. Please try again.';
			scannerStatus.textContent = message;
			showScanResult('error', 'Attendance not submitted', message);
		}
		return;
	}

	if (data?.status === 'pending') {
		const message = 'Attendance submitted and is waiting for lecturer verification.';
		scannerStatus.textContent = message;
		showScanResult('info', 'Scan received', message);
	} else {
		const message = 'Attendance recorded successfully for this session.';
		scannerStatus.textContent = message;
		showScanResult('success', 'Attendance successful', message);
	}
	await refreshStudentDashboard();
}

async function startCamera() {
	if (!navigator.mediaDevices?.getUserMedia) {
		scannerStatus.textContent = 'Camera access is not available here. Open this site in Safari or Chrome over HTTPS (not an in-app browser).';
		return;
	}

	scannerStatus.textContent = 'Starting camera…';
	try {
		await ensureQrDecoder();
	} catch {
		scannerStatus.textContent = 'Unable to load the QR scanner. Check your internet connection and try again.';
		return;
	}

	try {
		cameraStream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: { facingMode: { ideal: 'environment' } }
		});
		video.playsInline = true;
		video.muted = true;
		video.hidden = false;
		cameraEmpty.hidden = true;
		video.srcObject = cameraStream;
		await video.play();
		scannerIndicator.textContent = 'Camera on';
		scannerStatus.textContent = 'Camera is ready. Hold the QR code inside the frame.';
		startButton.hidden = true;
		stopButton.hidden = false;
		detectCode();
	} catch (error) {
		stopCamera();
		const errorName = error?.name ?? '';
		if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
			scannerStatus.textContent = 'Camera permission was denied. Allow camera access in your browser settings and try again.';
		} else if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
			scannerStatus.textContent = 'No camera was found on this device.';
		} else if (errorName === 'NotReadableError' || errorName === 'TrackStartError') {
			scannerStatus.textContent = 'Camera is in use by another app. Close it and try again.';
		} else {
			scannerStatus.textContent = 'Camera access was blocked or unavailable. Check your browser permission and try again.';
		}
	}
}

startButton.addEventListener('click', startCamera);
stopButton.addEventListener('click', () => {
	stopCamera();
	scannerStatus.textContent = 'Camera stopped. No attendance was submitted.';
});

dashboard.addEventListener('click', (event) => {
	const requestButton = event.target.closest('[data-course-request]');
	if (requestButton) requestCourseEnrollment(requestButton);

	const sectionButton = event.target.closest('[data-section]');
	if (sectionButton?.dataset.section === 'attendance') loadAttendanceHistory();
	if (sectionButton?.dataset.section === 'overview') refreshStudentDashboard();
	if (sectionButton?.dataset.section === 'courses') {
		renderStudentCourseDirectory();
		Promise.all([loadStudentOverview(), loadAvailableCourses()]);
	}
	if (sectionButton && sectionButton.dataset.section !== 'scan' && cameraStream) {
		stopCamera();
		scannerStatus.textContent = 'Camera stopped when you left the scan screen.';
	}
});

academicForm.addEventListener('submit', saveAcademicProfile);
courseSearch.addEventListener('input', renderStudentCourseDirectory);
historyCourse.addEventListener('change', renderAttendanceHistory);
historyPeriod.addEventListener('change', renderAttendanceHistory);

window.addEventListener('pagehide', stopCamera);
