import { initializeDashboard } from '../assets/js/dashboard.js';
import { supabase } from '../assets/js/supabase-client.js';
import { initializeAttendanceDashboard } from './attendance.js';

const dashboardAuthorized = await initializeDashboard('lecturer');
const dashboard = document.querySelector('[data-dashboard-role="lecturer"]');
const courseForm = document.querySelector('#lecturer-course-form');
const courseBody = document.querySelector('#lecturer-courses-body');
const courseStatus = document.querySelector('#course-load-status');
const courseSearch = document.querySelector('#course-search');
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
const reportStatus = document.querySelector('#report-status');

let courses = [];
let enrollmentCounts = {};
let reportRows = [];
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
			.is('closed_at', null).gt('expires_at', expiryCutoff),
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
		`${course.course_code} ${course.course_title} ${course.department}`.toLowerCase().includes(query)
	);

	if (!visibleCourses.length) {
		courseBody.innerHTML = `<tr><td class="table-empty" colspan="4"><strong>${query ? 'No matching courses' : 'No courses assigned'}</strong><span>${query ? 'Try another course code, title, or department.' : 'Create a course to start managing attendance.'}</span></td></tr>`;
		return;
	}

	courseBody.innerHTML = visibleCourses.map((course) => `
		<tr>
			<td><strong>${escapeHtml(course.course_code)}</strong><span class="course-subtitle">${escapeHtml(course.course_title)}</span></td>
			<td>${escapeHtml(course.department)}</td>
			<td>${escapeHtml(course.semester)}</td>
			<td>${enrollmentCounts[course.id] ?? 0}</td>
		</tr>
	`).join('');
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
	reportStatus.textContent = `${reportRows.length} completed session${reportRows.length === 1 ? '' : 's'}`;
	exportReportButton.disabled = reportRows.length === 0;

	if (!reportRows.length) {
		reportTableBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>No completed sessions in this range</strong><span>Try a different course or date range.</span></td></tr>';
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
		renderReport();
	} catch (error) {
		reportRows = [];
		reportRate.textContent = '--';
		reportSummaryDetail.textContent = 'The report could not be loaded.';
		reportStatus.textContent = 'Apply migration 007 and try again';
		reportTableBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Report could not be loaded</strong><span>Check that migration 007 has been applied and try again.</span></td></tr>';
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
	if (!reportRows.length) return;
	const course = courses.find((item) => item.id === reportCourse.value);
	const rows = [
		['Course', course?.course_code ?? '', 'Title', course?.course_title ?? ''],
		['Session date', 'Verification', 'Attended', 'Enrolled', 'Attendance rate'],
		...reportRows.map((row) => [
			new Date(row.session_started_at).toISOString(),
			row.manual_verification ? 'Manual' : 'Automatic',
			row.attended_count,
			row.enrolled_count,
			`${Number(row.attendance_percentage).toFixed(2)}%`
		])
	];
	const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
	const downloadUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
	const link = document.createElement('a');
	link.href = downloadUrl;
	link.download = `${(course?.course_code ?? 'course').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-attendance-report.csv`;
	document.body.append(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
}

async function loadCourses() {
	courseStatus.textContent = 'Loading course records';
	const { data, error } = await supabase.from('courses')
		.select('id, course_code, course_title, department, semester')
		.order('course_code');

	if (error) {
		courseStatus.textContent = 'Unable to load courses';
		courseBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Could not load courses</strong><span>Check your lecturer approval and database migration.</span></td></tr>';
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
	reportForm.addEventListener('submit', loadReport);
	reportForm.addEventListener('change', () => {
		exportReportButton.disabled = true;
		reportStatus.textContent = 'Apply filters to update the report';
	});
	exportReportButton.addEventListener('click', exportReport);
	courseForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		const button = courseForm.querySelector('button[type="submit"]');
		button.disabled = true;
		try {
			const form = Object.fromEntries(new FormData(courseForm).entries());
			const { error } = await supabase.rpc('create_course', {
				course_code: form.courseCode,
				course_title: form.courseTitle,
				course_department: form.department,
				course_semester: form.semester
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
