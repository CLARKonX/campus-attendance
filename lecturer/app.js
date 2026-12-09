import { initializeDashboard } from '../assets/js/dashboard.js';
import { supabase } from '../assets/js/supabase-client.js';
import { initializeAttendanceDashboard } from './attendance.js';

const dashboardAuthorized = await initializeDashboard('lecturer');
const dashboard = document.querySelector('[data-dashboard-role="lecturer"]');
const courseForm = document.querySelector('#lecturer-course-form');
const courseBody = document.querySelector('#lecturer-courses-body');
const courseStatus = document.querySelector('#course-load-status');
const courseSearch = document.querySelector('#course-search');
const courseLevelForm = document.querySelector('#course-level-form');
const courseLevelDialog = document.querySelector('#course-level-dialog');
const courseLevelTitle = document.querySelector('#course-level-title');
const courseRosterDialog = document.querySelector('#course-roster-dialog');
const courseRosterTitle = document.querySelector('#course-roster-title');
const courseRosterCount = document.querySelector('#course-roster-count');
const courseRosterBody = document.querySelector('#course-roster-body');
const notice = document.querySelector('#notice');
const reportForm = document.querySelector('#report-form');
const reportCourse = document.querySelector('#report-course');
const reportFrom = document.querySelector('#report-from');
const reportTo = document.querySelector('#report-to');
const applyReportButton = document.querySelector('#apply-report-filters');
const exportReportButton = document.querySelector('#export-report');
const reportRate = document.querySelector('#report-rate');
const reportSummaryDetail = document.querySelector('#report-summary-detail');
const reportTableBody = document.querySelector('#report-table-body');
const reportStudentsBody = document.querySelector('#report-students-body');
const reportStatus = document.querySelector('#report-status');

let courses = [];
let enrollmentCounts = {};
let reportRows = [];
let reportStudentRows = [];
let noticeTimeout;

function setOverviewMetric(id, value, note) {
	const metric = document.querySelector(`#${id}`);
	metric.textContent = value;
	metric.nextElementSibling.textContent = note;
}

async function refreshOverviewMetrics() {
	setOverviewMetric('overview-course-count', String(courses.length), 'View assigned courses');
	const expiryCutoff = new Date().toISOString();
	const [activeSessions, pendingRecords] = await Promise.all([
		supabase.from('attendance_sessions').select('id', { count: 'exact', head: true })
			.is('closed_at', null).lte('started_at', expiryCutoff).gt('expires_at', expiryCutoff),
		supabase.from('attendance_records').select('id', { count: 'exact', head: true })
			.eq('status', 'pending')
	]);
	setOverviewMetric(
		'overview-active-session-count',
		activeSessions.error ? '--' : String(activeSessions.count ?? 0),
		activeSessions.error ? 'Unable to load sessions' : 'Open attendance sessions'
	);
	setOverviewMetric(
		'overview-pending-count',
		pendingRecords.error ? '--' : String(pendingRecords.count ?? 0),
		pendingRecords.error ? 'Unable to load submissions' : 'Review pending submissions'
	);
}

function escapeHtml(value = '') {
	return String(value).replace(/[&<>"']/g, (character) => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[character]);
}

function showNotice(message, type = 'info') {
	notice.textContent = message;
	notice.dataset.type = type;
	notice.hidden = false;
	window.clearTimeout(noticeTimeout);
	noticeTimeout = window.setTimeout(() => { notice.hidden = true; }, 6000);
}

function renderCourses() {
	const query = courseSearch.value.trim().toLowerCase();
	const visibleCourses = courses.filter((course) =>
		`${course.course_code} ${course.course_title} ${course.department} ${course.level}`.toLowerCase().includes(query)
	);

	if (!visibleCourses.length) {
		courseBody.innerHTML = `<tr><td class="table-empty" colspan="6"><strong>${query ? 'No matching courses' : 'No courses assigned'}</strong><span>${query ? 'Try another course code, title, department, or level.' : 'Create a course to start managing attendance.'}</span></td></tr>`;
		return;
	}

	courseBody.innerHTML = visibleCourses.map((course) => `
		<tr>
			<td><strong>${escapeHtml(course.course_code)}</strong><span class="course-subtitle">${escapeHtml(course.course_title)}</span></td>
			<td>${escapeHtml(course.department)}</td>
			<td>${course.level ? `${escapeHtml(course.level)} level` : `<button class="session-action-button" data-set-course-level="${escapeHtml(course.id)}" type="button">Set level</button>`}</td>
			<td>${escapeHtml(course.semester)}</td>
			<td>${enrollmentCounts[course.id] ?? 0}</td>
			<td><button class="session-action-button" data-view-roster="${escapeHtml(course.id)}" type="button">View students</button></td>
		</tr>
	`).join('');
}

async function openCourseRoster(courseId) {
	const course = courses.find((item) => item.id === courseId);
	if (!course) return;
	courseRosterTitle.textContent = `${course.course_code} · ${course.course_title}`;
	courseRosterCount.textContent = 'Loading enrolled students';
	courseRosterBody.innerHTML = '<tr><td class="table-empty" colspan="3"><strong>Loading roster</strong><span>Fetching enrolled students.</span></td></tr>';
	courseRosterDialog.showModal();

	const { data, error } = await supabase.rpc('get_lecturer_course_roster', {
		target_course_id: courseId
	});
	if (error) {
		courseRosterCount.textContent = 'Roster unavailable';
		courseRosterBody.innerHTML = '<tr><td class="table-empty" colspan="3"><strong>Could not load students</strong><span>Check that migration 010 has been applied.</span></td></tr>';
		return;
	}
	const students = data ?? [];
	courseRosterCount.textContent = `${students.length} enrolled student${students.length === 1 ? '' : 's'}`;
	if (!students.length) {
		courseRosterBody.innerHTML = '<tr><td class="table-empty" colspan="3"><strong>No students enrolled yet</strong><span>Approved course requests will appear here.</span></td></tr>';
		return;
	}
	courseRosterBody.replaceChildren(...students.map((student) => {
		const row = document.createElement('tr');
		for (const value of [student.student_name, student.matric_number, new Date(student.enrolled_at).toLocaleDateString()]) {
			const cell = document.createElement('td');
			cell.textContent = value;
			row.append(cell);
		}
		return row;
	}));
}

function populateReportCourses() {
	const selectedCourse = reportCourse.value;
	reportCourse.replaceChildren(new Option('Select a course', ''));
	for (const course of courses) {
		reportCourse.add(new Option(`${course.course_code} · ${course.course_title}`, course.id));
	}
	if (courses.some((course) => course.id === selectedCourse)) {
		reportCourse.value = selectedCourse;
	} else if (courses.length === 1) {
		reportCourse.value = courses[0].id;
	}
	applyReportButton.disabled = courses.length === 0;
}

function renderReport() {
	const totalEnrolled = reportRows.reduce((total, row) => total + Number(row.enrolled_count), 0);
	const totalAttended = reportRows.reduce((total, row) => total + Number(row.attended_count), 0);
	reportRate.textContent = totalEnrolled ? `${(totalAttended * 100 / totalEnrolled).toFixed(1)}%` : '--';
	reportSummaryDetail.textContent = reportRows.length
		? `${reportRows.length} completed session${reportRows.length === 1 ? '' : 's'} · ${totalAttended} of ${totalEnrolled} eligible student-session attendances`
		: 'No completed sessions match this course and date range.';
	reportStatus.textContent = `${reportRows.length} completed session${reportRows.length === 1 ? '' : 's'} · ${reportStudentRows.length} verified student${reportStudentRows.length === 1 ? '' : 's'}`;
	exportReportButton.disabled = reportStudentRows.length === 0;

	if (!reportRows.length) {
		reportTableBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>No completed sessions in this range</strong><span>Try a different course or date range.</span></td></tr>';
		renderReportStudents();
		return;
	}

	reportTableBody.replaceChildren(...reportRows.map((row) => {
		const enrolled = Number(row.enrolled_count);
		const attended = Number(row.attended_count);
		const percentage = enrolled ? `${(attended * 100 / enrolled).toFixed(1)}%` : '--';
		const cells = [
			new Date(row.session_started_at).toLocaleString(),
			row.manual_verification ? 'Manual' : 'Automatic',
			String(attended),
			String(enrolled),
			percentage
		];
		const tableRow = document.createElement('tr');
		for (const value of cells) {
			const cell = document.createElement('td');
			cell.textContent = value;
			tableRow.append(cell);
		}
		return tableRow;
	}));

	renderReportStudents();
}

function renderReportStudents() {
	if (!reportStudentRows.length) {
		reportStudentsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>No verified students found</strong><span>Students will appear here after they submit or are approved for a completed session.</span></td></tr>';
		return;
	}

	reportStudentsBody.innerHTML = reportStudentRows.map((row) => `
		<tr>
			<td>${escapeHtml(row.sessionDate)}</td>
			<td><strong>${escapeHtml(row.student_full_name ?? 'Name unavailable')}</strong></td>
			<td>${escapeHtml(row.student_matric_number ?? 'Matric unavailable')}</td>
			<td><span class="session-state session-state-${escapeHtml(row.status)}">${escapeHtml(row.status)}</span></td>
			<td>${escapeHtml(new Date(row.submitted_at).toLocaleString())}</td>
		</tr>
	`).join('');
}

function localDateStart(value) {
	return value ? new Date(`${value}T00:00:00`).toISOString() : null;
}

function localDateEnd(value) {
	if (!value) return null;
	const end = new Date(`${value}T00:00:00`);
	end.setDate(end.getDate() + 1);
	return end.toISOString();
}

async function loadReport(event) {
	event?.preventDefault();
	if (!reportCourse.value) {
		reportStatus.textContent = 'Choose a course to load its report';
		return;
	}
	if (reportFrom.value && reportTo.value && reportFrom.value > reportTo.value) {
		reportStatus.textContent = 'The start date must be on or before the end date';
		return;
	}

	applyReportButton.disabled = true;
	exportReportButton.disabled = true;
	reportStatus.textContent = 'Loading report';
	reportTableBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Loading report</strong><span>Calculating attendance for completed sessions.</span></td></tr>';
	try {
		const { data, error } = await supabase.rpc('get_lecturer_course_attendance_report', {
			target_course_id: reportCourse.value,
			from_time: localDateStart(reportFrom.value),
			until_time: localDateEnd(reportTo.value)
		});
		if (error) throw error;
		reportRows = data ?? [];

		const sessionIds = reportRows.map((row) => row.session_id);
		reportStudentRows = [];
		if (sessionIds.length) {
			const { data: records, error: recordsError } = await supabase.from('attendance_records')
				.select('session_id, status, submitted_at, student_full_name, student_matric_number')
				.in('session_id', sessionIds)
				.in('status', ['recorded', 'approved'])
				.order('submitted_at');
			if (recordsError) throw recordsError;
			const sessionDates = new Map(reportRows.map((row) => [row.session_id, new Date(row.session_started_at).toLocaleString()]));
			reportStudentRows = (records ?? []).map((row) => ({
				...row,
				sessionDate: sessionDates.get(row.session_id) ?? 'Unknown session'
			}));
		}
		renderReport();
	} catch (error) {
		reportRows = [];
		reportStudentRows = [];
		reportRate.textContent = '--';
		reportSummaryDetail.textContent = 'The report could not be loaded.';
		reportStatus.textContent = 'Apply migration 007 and try again';
		reportTableBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Report could not be loaded</strong><span>Check that migration 007 has been applied and try again.</span></td></tr>';
		reportStudentsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Student records unavailable</strong><span>The report could not be loaded.</span></td></tr>';
		exportReportButton.disabled = true;
		showNotice(error.message || 'Attendance report could not be loaded.', 'error');
	} finally {
		applyReportButton.disabled = courses.length === 0;
	}
}

function csvCell(value) {
	const text = String(value);
	const safeText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
	return `"${safeText.replaceAll('"', '""')}"`;
}

function exportReport() {
	if (!reportStudentRows.length) return;
	const course = courses.find((item) => item.id === reportCourse.value);
	const rows = [
		['Course', 'Course title', 'Session date', 'Student name', 'Matriculation number', 'Status', 'Submitted at'],
		...reportStudentRows.map((row) => {
			const session = reportRows.find((item) => item.session_id === row.session_id);
			return [
				course?.course_code ?? '',
				course?.course_title ?? '',
				session ? new Date(session.session_started_at).toISOString() : '',
				row.student_full_name ?? '',
				row.student_matric_number ?? '',
				row.status,
				row.submitted_at ? new Date(row.submitted_at).toISOString() : ''
			];
		})
	];
	const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
	const downloadUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
	const link = document.createElement('a');
	link.href = downloadUrl;
	link.download = `${(course?.course_code ?? 'course').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-student-attendance.csv`;
	document.body.append(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
}

async function loadCourses() {
	courseStatus.textContent = 'Loading course records';
	const { data, error } = await supabase.from('courses')
		.select('id, course_code, course_title, department, level, semester')
		.order('course_code');

	if (error) {
		courseStatus.textContent = 'Unable to load courses';
		courseBody.innerHTML = '<tr><td class="table-empty" colspan="6"><strong>Could not load courses</strong><span>Check your lecturer approval and database migration.</span></td></tr>';
		showNotice('Course records could not be loaded.', 'error');
		return;
	}

	courses = data ?? [];
	courseStatus.textContent = `${courses.length} course${courses.length === 1 ? '' : 's'}`;
	populateReportCourses();
	await refreshOverviewMetrics();
	enrollmentCounts = {};
	if (courses.length) {
		const { data: enrollments, error: enrollmentError } = await supabase.from('course_enrollments')
			.select('course_id')
			.in('course_id', courses.map((course) => course.id));
		if (!enrollmentError) {
			for (const enrollment of enrollments ?? []) {
				enrollmentCounts[enrollment.course_id] = (enrollmentCounts[enrollment.course_id] ?? 0) + 1;
			}
		}
	}
	renderCourses();
}

if (dashboardAuthorized) {
	const attendanceDashboard = initializeAttendanceDashboard({
		supabase,
		getCourses: () => courses,
		showNotice,
		onOverviewChange: refreshOverviewMetrics
	});
	dashboard.addEventListener('click', (event) => {
		if (event.target.closest('[data-overview-metric]')) refreshOverviewMetrics();
		if (event.target.closest('[data-section="reports"]') && reportCourse.value) loadReport();
	});
	courseSearch.addEventListener('input', () => renderCourses());
	courseBody.addEventListener('click', (event) => {
		const levelButton = event.target.closest('[data-set-course-level]');
		if (levelButton) {
			const course = courses.find((item) => item.id === levelButton.dataset.setCourseLevel);
			if (course) {
				courseLevelTitle.textContent = `${course.course_code} · set level`;
				courseLevelForm.elements.courseId.value = course.id;
				courseLevelDialog.showModal();
			}
		}
		const button = event.target.closest('[data-view-roster]');
		if (button) openCourseRoster(button.dataset.viewRoster);
	});
	courseLevelForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		const submitButton = courseLevelForm.querySelector('button[type="submit"]');
		submitButton.disabled = true;
		try {
			const values = Object.fromEntries(new FormData(courseLevelForm).entries());
			const { error } = await supabase.rpc('set_course_level', {
				target_course_id: values.courseId,
				target_level: Number(values.level)
			});
			if (error) throw error;
			courseLevelDialog.close();
			courseLevelForm.reset();
			showNotice('Course level saved.', 'success');
			await loadCourses();
		} catch (error) {
			showNotice(error.message || 'Course level could not be saved.', 'error');
		} finally {
			submitButton.disabled = false;
		}
	});
	reportForm.addEventListener('submit', loadReport);
	reportForm.addEventListener('change', () => {
		exportReportButton.disabled = true;
		reportStatus.textContent = 'Apply filters to update the report';
		reportStudentRows = [];
		reportStudentsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Filters changed</strong><span>Apply the filters to reload student records.</span></td></tr>';
	});
	exportReportButton.addEventListener('click', exportReport);
	courseForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		const button = courseForm.querySelector('button[type="submit"]');
		button.disabled = true;
		try {
			const form = Object.fromEntries(new FormData(courseForm).entries());
			const { error } = await supabase.rpc('create_course_for_level', {
				course_code: form.courseCode,
				course_title: form.courseTitle,
				course_department: form.department,
				course_semester: form.semester,
				course_level: Number(form.level)
			});
			if (error) throw error;
			document.querySelector('#course-dialog').close();
			courseForm.reset();
			showNotice('Course created.', 'success');
			await loadCourses();
		} catch (error) {
			showNotice(error.message || 'Course could not be created.', 'error');
		} finally {
			button.disabled = false;
		}
	});
	loadCourses().then(() => attendanceDashboard.refreshCourseChoices());
}
