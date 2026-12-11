import QRCode from 'https://esm.sh/qrcode@1.5.4';

export function initializeAttendanceDashboard({ supabase, getCourses, showNotice, onOverviewChange = () => {} }) {
    const dashboard = document.querySelector('[data-dashboard-role="lecturer"]');
    const sessionForm = document.querySelector('#lecturer-session-form');
    const scheduleToggle = document.querySelector('#session-schedule-toggle');
    const scheduleStateLabel = document.querySelector('#session-schedule-state');
    const sessionStartInput = document.querySelector('#session-start-at');
    const sessionSubmitButton = document.querySelector('#session-submit-button');
    const sessionFormHint = document.querySelector('#session-form-hint');
    const sessionCourseChoice = document.querySelector('#session-course-choice');
    const sessionCourseFilter = document.querySelector('#session-course-filter');
    const sessionStatusFilter = document.querySelector('#session-status-filter');
    const sessionsBody = document.querySelector('#sessions-body');
    const recentSessionsBody = document.querySelector('#recent-sessions-body');
    const sessionLoadStatus = document.querySelector('#session-load-status');
    const sessionSummary = document.querySelector('#active-session-summary');
    const qrDialog = document.querySelector('#session-qr-dialog');
    const qrCanvas = document.querySelector('#session-qr-canvas');
    const verificationSession = document.querySelector('#verification-session');
    const activateManualButton = document.querySelector('#activate-manual-verification');
    const verificationBody = document.querySelector('#verification-body');
    const verificationStatus = document.querySelector('#verification-load-status');
    const statusButtons = document.querySelectorAll('[data-record-status]');

    let sessions = [];
    let records = [];
    let selectedRecordStatus = 'all';
    let countdownTimer;
    const scheduledSessionIds = new Set();

    function escapeHtml(value = '') {
        return String(value).replace(/[&<>"']/g, (character) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function formatDate(value) {
        return new Intl.DateTimeFormat(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short'
        }).format(new Date(value));
    }

    function toLocalDateTimeValue(date) {
        const offsetMs = date.getTimezoneOffset() * 60_000;
        return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
    }

    function syncScheduleField() {
        const isScheduled = scheduleToggle.checked;
        sessionStartInput.hidden = !isScheduled;
        sessionStartInput.disabled = !isScheduled;
        sessionStartInput.required = isScheduled;
        scheduleStateLabel.textContent = isScheduled ? 'On' : 'Off';
        scheduleStateLabel.classList.toggle('is-on', isScheduled);
        if (isScheduled) {
            sessionStartInput.min = toLocalDateTimeValue(new Date());
        } else {
            sessionStartInput.value = '';
        }
        sessionSubmitButton.innerHTML = isScheduled
            ? 'Schedule attendance session <span aria-hidden="true">→</span>'
            : 'Start attendance session <span aria-hidden="true">→</span>';
        sessionFormHint.textContent = isScheduled
            ? 'A scheduled QR code becomes scannable at the selected start time.'
            : 'The QR code goes live immediately when you start the session.';
    }

    function getSessionState(session) {
        if (session.closed_at) return 'closed';
        if (new Date(session.started_at).getTime() > Date.now()) return 'scheduled';
        if (new Date(session.expires_at).getTime() <= Date.now()) return 'expired';
        return 'active';
    }

    function fillCourseChoices() {
        const options = getCourses().map((course) =>
            `<option value="${escapeHtml(course.id)}">${escapeHtml(course.course_code)} · ${escapeHtml(course.course_title)}</option>`
        ).join('');
        sessionCourseChoice.innerHTML = `<option value="">Choose one of your courses</option>${options}`;
        sessionCourseFilter.innerHTML = `<option value="">All courses</option>${options}`;
        sessionForm.querySelector('button[type="submit"]').disabled = getCourses().length === 0;
    }

    function renderSessions() {
        for (const session of sessions) {
            if (getSessionState(session) === 'scheduled') scheduledSessionIds.add(session.id);
        }
        const selectedCourse = sessionCourseFilter.value;
        const selectedState = sessionStatusFilter.value;
        const visibleSessions = sessions.filter((session) => {
            const courseMatches = !selectedCourse || session.course_id === selectedCourse;
            const stateMatches = selectedState === 'all' || getSessionState(session) === selectedState;
            return courseMatches && stateMatches;
        });

        if (!visibleSessions.length) {
            sessionsBody.innerHTML = '<tr><td class="table-empty" colspan="6"><strong>No matching attendance sessions</strong><span>Create a session for one of your courses to get started.</span></td></tr>';
        } else {
            sessionsBody.innerHTML = visibleSessions.map((session) => {
                const state = getSessionState(session);
                const course = session.courses;
                const actions = state === 'active'
                    ? `<div class="session-row-actions"><button class="session-action-button" data-view-qr="${escapeHtml(session.id)}" type="button">View QR</button><button class="session-close-button" data-close-session="${escapeHtml(session.id)}" type="button">Close</button></div>`
                    : '<span class="toolbar-note">—</span>';
                return `<tr>
                    <td><strong>${escapeHtml(course.course_code)}</strong><span class="course-subtitle">${escapeHtml(course.course_title)}</span></td>
                    <td>${escapeHtml(formatDate(session.started_at))}</td>
                    <td>${escapeHtml(formatDate(session.expires_at))}</td>
                    <td>${session.manual_verification ? 'Manual' : 'Automatic'}</td>
                    <td><span class="session-state session-state-${state}">${state}</span></td>
                    <td>${actions}</td>
                </tr>`;
            }).join('');
        }

        sessionLoadStatus.textContent = `${sessions.length} session${sessions.length === 1 ? '' : 's'}`;
        const activeSession = sessions.find((session) => getSessionState(session) === 'active');
        if (!activeSession) {
            const scheduledSession = sessions.find((session) => getSessionState(session) === 'scheduled');
            sessionSummary.innerHTML = scheduledSession
                ? `<span class="session-status-dot"></span><div><strong>${escapeHtml(scheduledSession.courses.course_code)} · ${escapeHtml(scheduledSession.courses.course_title)}</strong><p>Scheduled to go live ${escapeHtml(formatDate(scheduledSession.started_at))}.</p></div>`
                : '<span class="session-status-dot"></span><div><strong>No active session</strong><p>Start a session to display its QR code and monitor attendance.</p></div>';
            return;
        }
        if (scheduledSessionIds.delete(activeSession.id)) showQr(activeSession);
        const course = activeSession.courses;
        const remaining = Math.max(0, Math.ceil((new Date(activeSession.expires_at).getTime() - Date.now()) / 1000));
        const remainingText = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} remaining`;
        sessionSummary.innerHTML = `<span class="session-status-dot session-status-live"></span><div><strong>${escapeHtml(course.course_code)} · ${escapeHtml(course.course_title)}</strong><p>Session active · ${remainingText} · ${activeSession.manual_verification ? 'Manual verification on' : 'Automatic attendance'}</p></div>`;
    }

    function renderRecentSessions() {
        const recentSessions = sessions.slice(0, 5);
        if (!recentSessions.length) {
            recentSessionsBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>No sessions yet</strong><span>Start an attendance session to see it here.</span></td></tr>';
            return;
        }

        recentSessionsBody.innerHTML = recentSessions.map((session) => {
            const state = getSessionState(session);
            const action = state === 'active'
                ? `<button class="session-action-button" data-view-recent-qr="${escapeHtml(session.id)}" type="button">View QR</button>`
                : state === 'scheduled' ? 'QR available at start time' : '<span class="toolbar-note">—</span>';
            return `<tr>
                <td><strong>${escapeHtml(session.courses.course_code)}</strong><span class="course-subtitle">${escapeHtml(session.courses.course_title)}</span></td>
                <td>${escapeHtml(formatDate(session.started_at))}</td>
                <td><span class="session-state session-state-${state}">${state}</span></td>
                <td>${action}</td>
            </tr>`;
        }).join('');
    }

    async function loadSessions() {
        sessionLoadStatus.textContent = 'Loading sessions';
        const { data, error } = await supabase.from('attendance_sessions')
            .select('id, course_id, qr_token, started_at, expires_at, closed_at, manual_verification, courses(course_code, course_title)')
            .order('started_at', { ascending: false });
        if (error) {
            sessionLoadStatus.textContent = 'Unable to load sessions';
            sessionsBody.innerHTML = '<tr><td class="table-empty" colspan="6"><strong>Could not load sessions</strong><span>Check the attendance migration and lecturer assignment.</span></td></tr>';
            showNotice('Attendance sessions could not be loaded.', 'error');
            return;
        }
        sessions = data ?? [];
        renderSessions();
        renderRecentSessions();
        populateVerificationSessions();
        await onOverviewChange();
    }

    async function showQr(session) {
        try {
            await QRCode.toCanvas(qrCanvas, session.qr_token, {
                width: 256,
                margin: 2,
                errorCorrectionLevel: 'M',
                color: { dark: '#17221e', light: '#ffffff' }
            });
            document.querySelector('#qr-course-label').textContent = `${session.courses.course_code} · ${session.courses.course_title}`;
            document.querySelector('#qr-expiry-label').textContent = `Expires ${formatDate(session.expires_at)}`;
            document.querySelector('#qr-verification-label').textContent = session.manual_verification
                ? 'Manual verification is on. New attendance records will be pending until reviewed.'
                : 'Manual verification is off. Valid submissions are recorded automatically.';
            qrDialog.showModal();
        } catch {
            showNotice('The QR code could not be generated. Check the browser connection and try again.', 'error');
        }
    }

    async function closeSession(sessionId) {
        if (!window.confirm('Close this attendance session now? Its QR code will stop working.')) return;
        const { error } = await supabase.rpc('close_attendance_session', { target_session_id: sessionId });
        if (error) {
            showNotice(error.message || 'The session could not be closed.', 'error');
            return;
        }
        showNotice('Attendance session closed.', 'success');
        await loadSessions();
    }

    function populateVerificationSessions() {
        const selectedId = verificationSession.value;
        verificationSession.innerHTML = '<option value="">Choose a session</option>' + sessions.map((session) =>
            `<option value="${escapeHtml(session.id)}">${escapeHtml(session.courses.course_code)} · ${escapeHtml(formatDate(session.started_at))}</option>`
        ).join('');
        if (sessions.some((session) => session.id === selectedId)) verificationSession.value = selectedId;
        updateManualVerificationButton();
    }

    function updateManualVerificationButton() {
        const selectedSession = sessions.find((session) => session.id === verificationSession.value);
        if (!selectedSession) {
            activateManualButton.disabled = true;
            activateManualButton.textContent = 'Activate manual verification';
            return;
        }
        activateManualButton.disabled = selectedSession.manual_verification || getSessionState(selectedSession) !== 'active';
        activateManualButton.textContent = selectedSession.manual_verification
            ? 'Manual verification active'
            : 'Activate manual verification';
    }

    function renderRecords() {
        const selectedSession = verificationSession.value;
        const selectedRecords = selectedRecordStatus === 'all'
            ? records
            : records.filter((record) => record.status === selectedRecordStatus);
        const counts = {
            total: records.length,
            approved: records.filter((record) => record.status === 'approved').length,
            rejected: records.filter((record) => record.status === 'rejected').length,
            pending: records.filter((record) => record.status === 'pending').length
        };
        document.querySelector('#verification-total').textContent = String(counts.total);
        document.querySelector('#verification-approved').textContent = String(counts.approved);
        document.querySelector('#verification-rejected').textContent = String(counts.rejected);
        document.querySelector('#verification-pending').textContent = String(counts.pending);

        if (!selectedSession) {
            verificationStatus.textContent = 'Choose a session to view scanned records';
            verificationBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>No session selected</strong><span>Choose a session to see students who scanned the QR code.</span></td></tr>';
            return;
        }
        if (!selectedRecords.length) {
            verificationStatus.textContent = `${records.length} total submission${records.length === 1 ? '' : 's'}`;
            const statusText = selectedRecordStatus === 'all' ? 'scanned' : selectedRecordStatus;
            verificationBody.innerHTML = `<tr><td class="table-empty" colspan="4"><strong>No ${statusText} submissions</strong><span>There are no records with this status for the selected session.</span></td></tr>`;
            return;
        }

        verificationStatus.textContent = `${records.length} total submission${records.length === 1 ? '' : 's'}`;
        verificationBody.innerHTML = selectedRecords.map((record) => {
            const actions = record.status === 'pending'
                ? `<div class="review-actions"><button class="approve-button" data-review-attendance="approved" data-record="${escapeHtml(record.id)}" type="button">Approve</button><button class="reject-button" data-review-attendance="rejected" data-record="${escapeHtml(record.id)}" type="button">Reject</button></div>`
                : `<span class="session-state session-state-${escapeHtml(record.status)}">${escapeHtml(record.status)}</span>`;
            return `<tr>
                <td>${escapeHtml(record.student_full_name ?? 'Name unavailable')}</td>
                <td>${escapeHtml(record.student_matric_number ?? 'Matric unavailable')}</td>
                <td>${escapeHtml(formatDate(record.submitted_at))}</td>
                <td>${actions}</td>
            </tr>`;
        }).join('');
    }

    async function loadVerificationRecords() {
        const sessionId = verificationSession.value;
        records = [];
        if (!sessionId) {
            renderRecords();
            return;
        }
        verificationStatus.textContent = 'Loading attendance records';
        const { data, error } = await supabase.from('attendance_records')
            .select('id, status, submitted_at, student_full_name, student_matric_number')
            .eq('session_id', sessionId)
            .order('submitted_at');
        if (error) {
            verificationStatus.textContent = 'Unable to load records';
            verificationBody.innerHTML = '<tr><td class="table-empty" colspan="4"><strong>Could not load attendance</strong><span>Check lecturer access for this session.</span></td></tr>';
            return;
        }
        records = data ?? [];
        updateManualVerificationButton();
        renderRecords();
    }

    async function activateManualVerification() {
        const sessionId = verificationSession.value;
        if (!sessionId) return;
        activateManualButton.disabled = true;
        const { error } = await supabase.rpc('activate_manual_verification', {
            target_session_id: sessionId
        });
        if (error) {
            activateManualButton.disabled = false;
            showNotice(error.message || 'Manual verification could not be activated.', 'error');
            return;
        }
        showNotice('Manual verification activated. Scanned students can now be approved or rejected.', 'success');
        await loadSessions();
        verificationSession.value = sessionId;
        updateManualVerificationButton();
        await loadVerificationRecords();
    }

    async function openPendingVerification() {
        const { data, error } = await supabase.from('attendance_records')
            .select('session_id')
            .eq('status', 'pending')
            .order('submitted_at', { ascending: false })
            .limit(1);
        if (error) {
            showNotice('Pending attendance could not be loaded.', 'error');
            return;
        }

        const pendingSessionId = data?.[0]?.session_id;
        if (!pendingSessionId || !sessions.some((session) => session.id === pendingSessionId && session.manual_verification)) {
            verificationSession.value = '';
            renderRecords();
            showNotice('There are no pending submissions to review.');
            return;
        }

        selectedRecordStatus = 'pending';
        statusButtons.forEach((button) => button.classList.toggle('is-active', button.dataset.recordStatus === 'pending'));
        verificationSession.value = pendingSessionId;
        await loadVerificationRecords();
    }

    async function reviewRecord(button) {
        const decision = button.dataset.reviewAttendance;
        if (decision === 'rejected' && !window.confirm('Reject this attendance record? It will not count toward the student’s attendance percentage.')) return;
        button.disabled = true;
        const { error } = await supabase.rpc('review_attendance', {
            target_record_id: button.dataset.record,
            decision,
            reason: null
        });
        if (error) {
            showNotice(error.message || 'Attendance could not be reviewed.', 'error');
            button.disabled = false;
            return;
        }
        showNotice(`Attendance ${decision}.`, 'success');
        await loadVerificationRecords();
    }

    sessionForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submitButton = sessionForm.querySelector('button[type="submit"]');
        submitButton.disabled = true;
        try {
            const values = Object.fromEntries(new FormData(sessionForm).entries());
            const expiryMinutes = Number(values.expiry);
            if (!Number.isInteger(expiryMinutes) || expiryMinutes < 1 || expiryMinutes > 120) {
                throw new Error('Choose a session length between 1 and 120 minutes.');
            }
            const isScheduled = scheduleToggle.checked;
            const scheduleDate = isScheduled && values.startAt ? new Date(values.startAt) : null;
            if (isScheduled && (!scheduleDate || Number.isNaN(scheduleDate.getTime()) || scheduleDate.getTime() <= Date.now())) {
                throw new Error('Choose a future start time or turn off scheduling to start now.');
            }
            const { data, error } = await supabase.rpc('schedule_attendance_session', {
                target_course_id: values.courseId,
                expiry_minutes: expiryMinutes,
                scheduled_start_at: scheduleDate?.toISOString() ?? null,
                require_manual_verification: false
            });
            if (error) throw error;
            const created = Array.isArray(data) ? data[0] : data;
            sessionForm.reset();
            syncScheduleField();
            document.querySelector('#session-dialog').close();
            showNotice(scheduleDate ? `Attendance session scheduled for ${formatDate(scheduleDate)}.` : 'Attendance session started.', 'success');
            await loadSessions();
            const session = sessions.find((item) => item.id === created.session_id);
            if (session && getSessionState(session) === 'active') await showQr(session);
        } catch (error) {
            showNotice(error.message || 'Attendance session could not be started.', 'error');
        } finally {
            submitButton.disabled = false;
        }
    });

    sessionsBody.addEventListener('click', (event) => {
        const qrButton = event.target.closest('[data-view-qr]');
        if (qrButton) {
            const session = sessions.find((item) => item.id === qrButton.dataset.viewQr);
            if (session && getSessionState(session) === 'active') showQr(session);
        }
        const closeButton = event.target.closest('[data-close-session]');
        if (closeButton) closeSession(closeButton.dataset.closeSession);
    });
    recentSessionsBody.addEventListener('click', (event) => {
        const qrButton = event.target.closest('[data-view-recent-qr]');
        if (!qrButton) return;
        const session = sessions.find((item) => item.id === qrButton.dataset.viewRecentQr);
        if (session && getSessionState(session) === 'active') showQr(session);
    });
    scheduleToggle.addEventListener('change', syncScheduleField);
    sessionCourseFilter.addEventListener('change', renderSessions);
    sessionStatusFilter.addEventListener('change', renderSessions);
    verificationSession.addEventListener('change', () => {
        updateManualVerificationButton();
        loadVerificationRecords();
    });
    activateManualButton.addEventListener('click', activateManualVerification);
    statusButtons.forEach((button) => button.addEventListener('click', () => {
        selectedRecordStatus = button.dataset.recordStatus;
        statusButtons.forEach((item) => item.classList.toggle('is-active', item === button));
        renderRecords();
    }));
    verificationBody.addEventListener('click', (event) => {
        const button = event.target.closest('[data-review-attendance]');
        if (button) reviewRecord(button);
    });
    dashboard.addEventListener('click', (event) => {
        if (event.target.closest('[data-open-dialog="session-dialog"]')) syncScheduleField();
        if (event.target.closest('[data-overview-action="pending"]')) openPendingVerification();
    });

    syncScheduleField();
    fillCourseChoices();
    loadSessions();
    countdownTimer = window.setInterval(renderSessions, 1000);
    window.setInterval(() => {
        if (document.querySelector('[data-section-panel="verification"]')?.hidden === false && verificationSession.value) {
            loadVerificationRecords();
        }
    }, 5000);
    window.addEventListener('pagehide', () => window.clearInterval(countdownTimer), { once: true });

    return { refreshCourseChoices: fillCourseChoices };
}
