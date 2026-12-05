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

let courses = [];
let enrollmentCounts = {};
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
	});
	courseSearch.addEventListener('input', () => renderCourses());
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
