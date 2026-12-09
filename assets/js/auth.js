import { isSupabaseConfigured, supabase } from './supabase-client.js';

const notice = document.querySelector('#notice');
const dashboardPaths = {
    student: './student/index.html',
    lecturer: './lecturer/index.html',
    administrator: './administrator/index.html'
};

let noticeTimeout;

function showNotice(message, type = 'info') {
    notice.textContent = message;
    notice.dataset.type = type;
    notice.hidden = false;
    window.clearTimeout(noticeTimeout);
    noticeTimeout = window.setTimeout(() => { notice.hidden = true; }, 6000);
}

function formValues(form) {
    return Object.fromEntries(new FormData(form).entries());
}

function setFormBusy(form, busy) {
    const submit = form.querySelector('button[type="submit"]');
    if (!submit) return;
    submit.disabled = busy;
    submit.dataset.originalText ??= submit.textContent;
    submit.textContent = busy ? 'Please wait…' : submit.dataset.originalText;
}

function normalizeMatric(value) {
    return value.trim().toUpperCase();
}

async function studentAuthEmail(matric) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizeMatric(matric)));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `student.${hash}@attendance.invalid`;
}

function setActiveTab(role) {
    document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
        const selected = tab.dataset.authTab === role;
        tab.classList.toggle('is-active', selected);
        tab.setAttribute('aria-selected', String(selected));
    });
    document.querySelectorAll('[data-auth-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.authPanel !== role;
    });
}

async function getProfile() {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) throw new Error('Your sign-in could not be verified. Please sign in again.');

    const { data: profile, error } = await supabase.from('profiles')
        .select('id, full_name, role, lecturer_status')
        .eq('id', user.id)
        .single();
    if (error || !profile) throw new Error('Your account profile is not ready. Contact the system administrator.');
    return { user, profile };
}

async function finishStudentLogin(matric, password) {
    const { error } = await supabase.auth.signInWithPassword({
        email: await studentAuthEmail(matric),
        password
    });
    if (error) throw error;
    window.location.href = dashboardPaths.student;
}

async function handleStudentLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!isSupabaseConfigured) return showNotice('Add your Supabase project URL and publishable key in assets/js/config.js first.', 'error');
    setFormBusy(form, true);
    try {
        const { matric, password } = formValues(form);
        await finishStudentLogin(matric, password);
    } catch (error) {
        showNotice(error.message || 'Could not sign in.', 'error');
    } finally {
        setFormBusy(form, false);
    }
}

async function handleStudentRegistration(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!isSupabaseConfigured) return showNotice('Supabase is not configured in this application yet.', 'error');

    setFormBusy(form, true);
    try {
        const { fullName, matric, department, level, password } = formValues(form);
        const normalizedMatric = normalizeMatric(matric);
        const { data, error } = await supabase.auth.signUp({
            email: await studentAuthEmail(normalizedMatric),
            password,
            options: {
                data: {
                    full_name: fullName.trim(),
                    matric_number: normalizedMatric,
                    department: department.trim(),
                    level
                }
            }
        });
        if (error) throw error;
        if (!data.session) {
            throw new Error('Supabase did not return a session. Turn off Confirm email in Supabase Auth before testing student registration.');
        }
        window.location.href = dashboardPaths.student;
    } catch (error) {
        const message = error.message || '';
        const duplicateAccount = /already (registered|exists)/i.test(message);
        showNotice(
            duplicateAccount
                ? 'This matriculation number is already registered. Sign in instead.'
                : message || 'Could not create the student account.',
            'error'
        );
    } finally {
        setFormBusy(form, false);
    }
}

async function applyAsLecturer(department) {
    const { error } = await supabase.rpc('submit_lecturer_application', {
        application_department: department.trim()
    });
    if (error) throw error;
    showNotice('Lecturer application submitted. Your account remains restricted until an administrator approves it.', 'success');
}

async function handleLecturerLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!isSupabaseConfigured) return showNotice('Supabase is not configured in this application yet.', 'error');
    setFormBusy(form, true);
    try {
        const { email, password } = formValues(form);
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;

        const { user, profile } = await getProfile();
        if (profile.role === 'lecturer' && profile.lecturer_status === 'approved') {
            window.location.href = dashboardPaths.lecturer;
            return;
        }
        if (profile.lecturer_status === 'pending') {
            showNotice('Your lecturer application is pending administrator approval.', 'info');
            return;
        }
        if (profile.lecturer_status === 'rejected') {
            showNotice('Your lecturer application was rejected. Lecturer features remain restricted.', 'error');
            return;
        }

        const department = user.user_metadata?.lecturer_department;
        if (department) {
            await applyAsLecturer(department);
            return;
        }
        document.querySelector('#lecturer-followup')?.removeAttribute('hidden');
        showNotice('Signed in. Enter your department below to submit a lecturer application.', 'info');
    } catch (error) {
        showNotice(error.message || 'Could not sign in as a lecturer.', 'error');
    } finally {
        setFormBusy(form, false);
    }
}

async function handleLecturerRegistration(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!isSupabaseConfigured) return showNotice('Supabase is not configured in this application yet.', 'error');
    setFormBusy(form, true);
    try {
        const { fullName, email, department, password } = formValues(form);
        const { data, error } = await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
                data: {
                    full_name: fullName.trim(),
                    lecturer_department: department.trim()
                }
            }
        });
        if (error) throw error;
        if (!data.session) {
            throw new Error('Supabase returned no sign-in session. Turn off Confirm email under Authentication → Sign In / Providers → Email, then retry with an unused email.');
        }
        await applyAsLecturer(department);
        form.reset();
    } catch (error) {
        showNotice(error.message || 'Could not submit the lecturer application.', 'error');
    } finally {
        setFormBusy(form, false);
    }
}

async function handleLecturerApplication(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormBusy(form, true);
    try {
        const { department } = formValues(form);
        await applyAsLecturer(department);
        form.reset();
    } catch (error) {
        showNotice(error.message || 'Could not submit the lecturer application.', 'error');
    } finally {
        setFormBusy(form, false);
    }
}

async function handleAdministratorLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!isSupabaseConfigured) return showNotice('Supabase is not configured in this application yet.', 'error');
    setFormBusy(form, true);
    try {
        const { email, password } = formValues(form);
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        const { profile } = await getProfile();
        if (profile.role !== 'administrator') {
            await supabase.auth.signOut();
            throw new Error('This account does not have administrator access.');
        }
        window.location.href = dashboardPaths.administrator;
    } catch (error) {
        showNotice(error.message || 'Could not sign in as an administrator.', 'error');
    } finally {
        setFormBusy(form, false);
    }
}

export function initializeAuth() {
    document.querySelector('[data-auth-form="student-login"]')?.addEventListener('submit', handleStudentLogin);
    document.querySelector('[data-auth-form="student-register"]')?.addEventListener('submit', handleStudentRegistration);
    document.querySelector('[data-auth-form="lecturer-login"]')?.addEventListener('submit', handleLecturerLogin);
    document.querySelector('[data-auth-form="lecturer-register"]')?.addEventListener('submit', handleLecturerRegistration);
    document.querySelector('[data-auth-form="lecturer-application"]')?.addEventListener('submit', handleLecturerApplication);
    document.querySelector('[data-auth-form="administrator-login"]')?.addEventListener('submit', handleAdministratorLogin);

    document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
        tab.addEventListener('click', () => setActiveTab(tab.dataset.authTab));
    });
    document.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-password-target]');
        if (!toggle) return;

        const input = document.getElementById(toggle.dataset.passwordTarget);
        if (!input) return;
        const revealPassword = input.type === 'password';
        input.type = revealPassword ? 'text' : 'password';
        toggle.setAttribute('aria-label', revealPassword ? 'Hide password' : 'Show password');
        toggle.setAttribute('aria-pressed', String(revealPassword));
    });
    document.querySelectorAll('[data-preview-role]').forEach((button) => {
        button.addEventListener('click', () => { window.location.href = dashboardPaths[button.dataset.previewRole]; });
    });

    if (!isSupabaseConfigured) {
        showNotice('Add the Supabase project URL and publishable key to assets/js/config.js.', 'error');
    }

    const query = new URLSearchParams(window.location.search);
    const requiredRole = query.get('requiredRole');
    if (['student', 'lecturer', 'administrator'].includes(requiredRole)) {
        setActiveTab(requiredRole);
    }
    if (query.get('reason') === 'signin') {
        showNotice(`Sign in as ${requiredRole || 'your account'} to open that dashboard.`, 'info');
    } else if (query.get('reason') === 'profile') {
        showNotice('Your account profile could not be loaded. Contact the system administrator.', 'error');
    } else if (query.get('reason') === 'role') {
        showNotice('This account does not have permission to open that dashboard.', 'error');
    } else if (query.get('reason') === 'student') {
        showNotice('This account has no student matriculation record.', 'error');
    }
}
