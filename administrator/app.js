import { initializeDashboard } from '../assets/js/dashboard.js';
import { supabase } from '../assets/js/supabase-client.js';

const dashboardAuthorized = await initializeDashboard('administrator');
const dashboard = document.querySelector('[data-dashboard-role="administrator"]');
const applicationsBody = document.querySelector('#applications-body');
const overviewApplicationsBody = document.querySelector('#overview-applications-body');
const overviewCourseRequestsBody = document.querySelector('#overview-course-requests-body');
const overviewStudentCount = document.querySelector('#overview-student-count');
const overviewLecturerCount = document.querySelector('#overview-lecturer-count');
const overviewPendingAppCount = document.querySelector('#overview-pending-app-count');
const overviewPendingCourseRequestCount = document.querySelector('#overview-pending-course-request-count');
const statusFilter = document.querySelector('#application-status');
const searchInput = document.querySelector('#application-search');
const loadStatus = document.querySelector('#application-load-status');
const pendingCount = document.querySelector('#pending-app-count');
const pendingCourseRequestCount = document.querySelector('#pending-course-request-count');
const notice = document.querySelector('#notice');
const courseBody = document.querySelector('#admin-courses-body');
const courseStatus = document.querySelector('#admin-course-status');
const courseSearch = document.querySelector('#admin-course-search');
const usersBody = document.querySelector('#admin-users-body');
const userTypeFilter = document.querySelector('#user-type-filter');
const userSearch = document.querySelector('#user-search');
const userLoadStatus = document.querySelector('#user-load-status');
const courseRequestsBody = document.querySelector('#course-requests-body');
const courseRequestStatusFilter = document.querySelector('#course-request-status');
const courseRequestLoadStatus = document.querySelector('#course-request-load-status');
const userForm = document.querySelector('#admin-user-form');

let applications = [];
let courses = [];
let users = [];
let courseRequests = [];
let studentMatricNumbers = new Map();
let noticeTimeout;

async function loadOverviewAccountCounts() {
	const [students, lecturers] = await Promise.all([
		supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'student'),
		supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'lecturer')
	]);
	overviewStudentCount.textContent = students.error ? '--' : String(students.count ?? 0);
	overviewLecturerCount.textContent = lecturers.error ? '--' : String(lecturers.count ?? 0);
}

function renderOverviewApplications() {
	const recentApplications = applications.slice(0, 5);
	if (!recentApplications.length) {
		overviewApplicationsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>No lecturer applications</strong><span>New applications will appear here.</span></td></tr>';
		return;
	}

	overviewApplicationsBody.innerHTML = recentApplications.map((application) => {
		const applicant = application.profiles;
		const submitted = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(application.submitted_at));
		const action = application.status === 'pending'
			? '<button class="enroll-student-button" data-open-pending-applications data-section="applications" type="button">Review</button>'
			: '<span class="toolbar-note">Reviewed</span>';
		return `<tr>
			<td><strong>${escapeHtml(applicant.full_name)}</strong><span class="applicant-email">${escapeHtml(applicant.email)}</span></td>
			<td>${escapeHtml(application.department)}</td>
			<td>${escapeHtml(submitted)}</td>
			<td><span class="application-status-pill status-${escapeHtml(application.status)}">${escapeHtml(application.status)}</span></td>
			<td>${action}</td>
		</tr>`;
	}).join('');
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

function renderApplications() {
	const selectedStatus = statusFilter.value;
	const query = searchInput.value.trim().toLowerCase();
	const filtered = applications.filter((application) => {
		const applicant = application.profiles;
		const matchesStatus = selectedStatus === 'all' || application.status === selectedStatus;
		const matchesQuery = !query || `${applicant.full_name} ${applicant.email} ${application.department}`.toLowerCase().includes(query);
		return matchesStatus && matchesQuery;
	});

	if (!filtered.length) {
		applicationsBody.innerHTML = `<tr><td class="table-empty" colspan="5"><strong>No ${selectedStatus === 'all' ? '' : `${selectedStatus} `}applications found</strong><span>Change the filters or check again later.</span></td></tr>`;
		return;
	}

	applicationsBody.innerHTML = filtered.map((application) => {
		const applicant = application.profiles;
		const submitted = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(application.submitted_at));
		const actionButtons = application.status === 'pending'
			? `<div class="review-actions"><button class="approve-button" data-review="approved" data-user="${escapeHtml(application.user_id)}" type="button">Approve</button><button class="reject-button" data-review="rejected" data-user="${escapeHtml(application.user_id)}" type="button">Reject</button></div>`
			: '<span class="toolbar-note">Reviewed</span>';
		return `<tr>
			<td><strong>${escapeHtml(applicant.full_name)}</strong><span class="applicant-email">${escapeHtml(applicant.email)}</span></td>
			<td>${escapeHtml(application.department)}</td>
			<td>${escapeHtml(submitted)}</td>
			<td><span class="application-status-pill status-${escapeHtml(application.status)}">${escapeHtml(application.status)}</span></td>
			<td>${actionButtons}</td>
		</tr>`;
	}).join('');
}

async function loadApplications() {
	loadStatus.textContent = 'Loading application records';
	const { data, error } = await supabase.from('lecturer_applications')
		.select('user_id, department, status, submitted_at, profiles!lecturer_applications_user_id_fkey(full_name, email)')
		.order('submitted_at', { ascending: false });

	if (error) {
		applicationsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Could not load applications</strong><span>Check your administrator role and database setup.</span></td></tr>';
		loadStatus.textContent = 'Unable to load records';
		showNotice('The application queue could not be loaded.', 'error');
		return;
	}

	applications = data ?? [];
	const pendingApplications = applications.filter((application) => application.status === 'pending').length;
	pendingCount.textContent = String(pendingApplications);
	overviewPendingAppCount.textContent = String(pendingApplications);
	loadStatus.textContent = `${applications.length} application${applications.length === 1 ? '' : 's'}`;
	renderApplications();
	renderOverviewApplications();
}

async function reviewApplication(button) {
	const decision = button.dataset.review;
	if (decision === 'rejected' && !window.confirm('Reject this lecturer application? Lecturer permissions will remain restricted.')) return;

	document.querySelectorAll('[data-review]').forEach((action) => { action.disabled = true; });
	const { error } = await supabase.rpc('review_lecturer_application', {
		applicant_id: button.dataset.user,
		decision,
		reason: null
	});
	if (error) {
		showNotice(error.message || 'The application could not be reviewed.', 'error');
		await loadApplications();
		return;
	}

	showNotice(`Lecturer application ${decision}.`, 'success');
	await loadApplications();
}

function renderCourseRequests() {
	const selectedStatus = courseRequestStatusFilter.value;
	const requests = courseRequests.filter((request) => selectedStatus === 'all' || request.status === selectedStatus);
	courseRequestLoadStatus.textContent = `${requests.length} ${selectedStatus === 'all' ? '' : `${selectedStatus} `}request${requests.length === 1 ? '' : 's'}`;
	if (!requests.length) {
		courseRequestsBody.innerHTML = '<tr><td class="table-empty" colspan="6"><strong>No course requests</strong><span>Student requests will appear here for administrator review.</span></td></tr>';
		return;
	}

	courseRequestsBody.replaceChildren(...requests.map((request) => {
		const row = document.createElement('tr');
		const values = [
			request.student_name,
			request.matric_number,
			`${request.department} · ${request.level} level`,
			`${request.course_code} · ${request.course_title}`,
			new Date(request.requested_at).toLocaleString()
		];
		for (const value of values) {
			const cell = document.createElement('td');
			cell.textContent = value;
			row.append(cell);
		}

		const actionCell = document.createElement('td');
		if (request.status === 'pending') {
			const actions = document.createElement('div');
			actions.className = 'review-actions';
			for (const decision of ['approved', 'rejected']) {
				const button = document.createElement('button');
				button.className = decision === 'approved' ? 'approve-button' : 'reject-button';
				button.type = 'button';
				button.dataset.courseRequestReview = decision;
				button.dataset.requestId = request.request_id;
				button.textContent = decision === 'approved' ? 'Approve' : 'Reject';
				actions.append(button);
			}
			actionCell.append(actions);
		} else {
			const status = document.createElement('span');
			status.className = `application-status-pill status-${request.status}`;
			status.textContent = request.status;
			actionCell.append(status);
		}
		row.append(actionCell);
		return row;
	}));
}

function renderOverviewCourseRequests() {
	const pendingRequests = courseRequests.filter((request) => request.status === 'pending').slice(0, 5);
	if (!pendingRequests.length) {
		overviewCourseRequestsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>No pending course requests</strong><span>New student course requests will appear here.</span></td></tr>';
		return;
	}

	overviewCourseRequestsBody.innerHTML = pendingRequests.map((request) => {
		const requestedAt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(request.requested_at));
		return `<tr>
			<td><strong>${escapeHtml(request.student_name)}</strong><span class="applicant-email">${escapeHtml(request.matric_number)}</span></td>
			<td>${escapeHtml(request.department)} · ${escapeHtml(request.level)} level</td>
			<td>${escapeHtml(request.course_code)} · ${escapeHtml(request.course_title)}</td>
			<td>${escapeHtml(requestedAt)}</td>
			<td><button class="enroll-student-button" data-open-pending-course-requests data-section="course-requests" type="button">Review</button></td>
		</tr>`;
	}).join('');
}

async function loadCourseRequests() {
	courseRequestLoadStatus.textContent = 'Loading course requests';
	const { data, error } = await supabase.rpc('get_admin_course_enrollment_requests');
	if (error) {
		courseRequestLoadStatus.textContent = 'Unable to load requests';
		pendingCourseRequestCount.textContent = '--';
		overviewPendingCourseRequestCount.textContent = '--';
		courseRequestsBody.innerHTML = '<tr><td class="table-empty" colspan="6"><strong>Course requests could not be loaded</strong><span>Check that migration 010 has been applied.</span></td></tr>';
		overviewCourseRequestsBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Course requests could not be loaded</strong><span>Check that migration 010 has been applied.</span></td></tr>';
		return;
	}
	courseRequests = data ?? [];
	const pendingTotal = courseRequests.filter((request) => request.status === 'pending').length;
	pendingCourseRequestCount.textContent = String(pendingTotal);
	overviewPendingCourseRequestCount.textContent = String(pendingTotal);
	renderCourseRequests();
	renderOverviewCourseRequests();
}

async function reviewCourseRequest(button) {
	button.disabled = true;
	const decision = button.dataset.courseRequestReview;
	const { error } = await supabase.rpc('review_course_enrollment_request', {
		target_request_id: button.dataset.requestId,
		decision
	});
	if (error) {
		button.disabled = false;
		showNotice(error.message || 'Course request could not be reviewed.', 'error');
		return;
	}
	showNotice(decision === 'approved' ? 'Student enrolled in the course.' : 'Course request rejected.', 'success');
	await loadCourseRequests();
}

function renderCourses() {
	const query = courseSearch.value.trim().toLowerCase();
	const filteredCourses = courses.filter((course) =>
		`${course.course_code} ${course.course_title} ${course.department}`.toLowerCase().includes(query)
	);

	if (!filteredCourses.length) {
		courseBody.innerHTML = `<tr><td class="table-empty" colspan="5"><strong>${query ? 'No matching courses' : 'No course records'}</strong><span>${query ? 'Try another course code or title.' : 'Courses created by approved lecturers will appear here.'}</span></td></tr>`;
		return;
	}

	courseBody.innerHTML = filteredCourses.map((course) => `<tr>
		<td><strong>${escapeHtml(course.course_code)}</strong></td>
		<td>${escapeHtml(course.course_title)}</td>
		<td>${escapeHtml(course.department)}</td>
		<td>${course.level ? `${escapeHtml(course.level)} level` : 'Not set'}</td>
		<td>${escapeHtml(course.semester)}</td>
	</tr>`).join('');
}

function renderUsers() {
	const selectedType = userTypeFilter.value;
	const query = userSearch.value.trim().toLowerCase();
	const filteredUsers = users.filter((user) => {
		const matric = studentMatricNumbers.get(user.id) ?? '';
		const matchesType = selectedType === 'all' || user.role === selectedType;
		const matchesQuery = !query || `${user.full_name} ${user.email} ${matric}`.toLowerCase().includes(query);
		return matchesType && matchesQuery;
	});

	userLoadStatus.textContent = `${filteredUsers.length} of ${users.length} account${users.length === 1 ? '' : 's'}`;
	if (!filteredUsers.length) {
		const hasFilters = selectedType !== 'all' || query;
		usersBody.innerHTML = `<tr><td class="table-empty" colspan="5"><strong>${hasFilters ? 'No matching accounts' : 'No user accounts found'}</strong><span>${hasFilters ? 'Change the account type or search text.' : 'Accounts will appear here when registered.'}</span></td></tr>`;
		return;
	}

	usersBody.replaceChildren(...filteredUsers.map((user) => {
		const row = document.createElement('tr');
		const matric = studentMatricNumbers.get(user.id);
		const status = user.role === 'lecturer' ? user.lecturer_status ?? 'approved' : 'active';
		const identity = user.role === 'student' ? (matric || 'Matric unavailable') : user.email;
		const created = new Date(user.created_at).toLocaleDateString();
		const values = [user.full_name, user.role, identity, status, created];
		for (const value of values) {
			const cell = document.createElement('td');
			cell.textContent = value;
			row.append(cell);
		}
		return row;
	}));
}

async function loadUsers() {
	userLoadStatus.textContent = 'Loading account records';
	const [profileResult, studentResult] = await Promise.all([
		supabase.from('profiles').select('id, full_name, email, role, lecturer_status, created_at').order('created_at', { ascending: false }),
		supabase.from('students').select('user_id, matric_number')
	]);
	if (profileResult.error) {
		usersBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Could not load user accounts</strong><span>Check your administrator role and database permissions.</span></td></tr>';
		userLoadStatus.textContent = 'Unable to load accounts';
		showNotice('User accounts could not be loaded.', 'error');
		return;
	}
	if (studentResult.error) {
		showNotice('Student matriculation numbers could not be loaded.', 'error');
	}

	users = profileResult.data ?? [];
	studentMatricNumbers = new Map((studentResult.data ?? []).map((student) => [student.user_id, student.matric_number]));
	renderUsers();
}

async function loadCourses() {
	courseStatus.textContent = 'Loading course records';
	const { data, error } = await supabase.from('courses')
		.select('id, course_code, course_title, department, level, semester')
		.order('course_code');
	if (error) {
		courseStatus.textContent = 'Unable to load courses';
		courseBody.innerHTML = '<tr><td class="table-empty" colspan="5"><strong>Could not load courses</strong><span>Check the attendance migration and administrator access.</span></td></tr>';
		showNotice('Course records could not be loaded.', 'error');
		return;
	}

	courses = data ?? [];
	courseStatus.textContent = `${courses.length} course${courses.length === 1 ? '' : 's'}`;
	renderCourses();
}

async function createAdminUser(event) {
	event.preventDefault();
	const submit = userForm.querySelector('button[type="submit"]');
	submit.disabled = true;
	try {
		const values = Object.fromEntries(new FormData(userForm).entries());
		const { data, error } = await supabase.functions.invoke('admin-create-user', {
			body: {
				role: values.role,
				fullName: values.fullName,
				email: values.email,
				department: values.department,
				password: values.password
			}
		});
		if (error) {
			let functionMessage = '';
			try {
				const response = error.context;
				if (response && typeof response.json === 'function') {
					const result = await response.json();
					functionMessage = result?.error || '';
				}
			} catch {}
			throw new Error(functionMessage || error.message || 'Account could not be created');
		}
		if (!data?.success) throw new Error(data?.error || 'Account could not be created');
		document.querySelector('#user-dialog').close();
		userForm.reset();
		showNotice('Lecturer account created.', 'success');
		await loadUsers();
		await loadOverviewAccountCounts();
	} catch (error) {
		showNotice(error.message || 'Account could not be created.', 'error');
	} finally {
		submit.disabled = false;
	}
}

if (dashboardAuthorized) {
	loadOverviewAccountCounts();
	loadCourseRequests();
	userForm.addEventListener('submit', createAdminUser);
	courseRequestStatusFilter.addEventListener('change', renderCourseRequests);
	courseRequestsBody.addEventListener('click', (event) => {
		const button = event.target.closest('[data-course-request-review]');
		if (button) reviewCourseRequest(button);
	});
	userTypeFilter.addEventListener('change', renderUsers);
	userSearch.addEventListener('input', renderUsers);
	statusFilter.addEventListener('change', renderApplications);
	searchInput.addEventListener('input', renderApplications);
	dashboard.addEventListener('click', (event) => {
		if (event.target.closest('[data-section="course-requests"]')) loadCourseRequests();
		if (event.target.closest('[data-open-pending-applications]')) {
			statusFilter.value = 'pending';
			renderApplications();
		}
		if (event.target.closest('[data-open-pending-course-requests]')) {
			courseRequestStatusFilter.value = 'pending';
			renderCourseRequests();
		}
	});
	applicationsBody.addEventListener('click', (event) => {
		const reviewButton = event.target.closest('[data-review]');
		if (reviewButton) reviewApplication(reviewButton);
	});
	courseSearch.addEventListener('input', renderCourses);
	loadApplications();
	loadCourses();
	loadUsers();
}
