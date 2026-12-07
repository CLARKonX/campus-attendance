import { isSupabaseConfigured, supabase } from './supabase-client.js';

export function initializeDashboard(role) {
    const notice = document.querySelector('#notice');
    const shell = document.querySelector(`[data-dashboard-role="${role}"]`);
    if (!shell) return;
    shell.hidden = true;

    let noticeTimeout;

    function showNotice(message) {
        notice.textContent = message;
        notice.hidden = false;
        window.clearTimeout(noticeTimeout);
        noticeTimeout = window.setTimeout(() => { notice.hidden = true; }, 4200);
    }

    function selectSection(sectionName) {
        shell.querySelectorAll('[data-section]').forEach((button) => {
            button.classList.toggle('is-current', button.dataset.section === sectionName);
        });
        shell.querySelectorAll('[data-section-panel]').forEach((panel) => {
            panel.hidden = panel.dataset.sectionPanel !== sectionName;
        });
    }

    async function guardDashboard() {
        const roleLabels = {
            student: 'student',
            lecturer: 'lecturer',
            administrator: 'administrator'
        };
        const signInUrl = `../index.html?requiredRole=${roleLabels[role]}&reason=signin`;
        if (!isSupabaseConfigured) {
            window.location.replace(signInUrl);
            return false;
        }

        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !session) {
            window.location.replace(signInUrl);
            return false;
        }

        const { data: profile, error } = await supabase.from('profiles')
            .select('full_name, role, lecturer_status')
            .eq('id', session.user.id)
            .single();
        if (error || !profile) {
            await supabase.auth.signOut();
            window.location.replace('../index.html?reason=profile');
            return false;
        }

        const roleMatches = profile.role === role;
        const lecturerApproved = role !== 'lecturer' || profile.lecturer_status === 'approved';
        if (!roleMatches || !lecturerApproved) {
            const destination = profile.role === 'administrator'
                ? '../administrator/index.html'
                : profile.role === 'lecturer' && profile.lecturer_status === 'approved'
                    ? '../lecturer/index.html'
                    : '../index.html?reason=role';
            window.location.replace(destination);
            return false;
        }

        if (role === 'student') {
            const { data: student, error: studentError } = await supabase.from('students')
                .select('user_id')
                .eq('user_id', session.user.id)
                .maybeSingle();
            if (studentError || !student) {
                await supabase.auth.signOut();
                window.location.replace('../index.html?reason=student');
                return false;
            }
        }

        const name = shell.querySelector('[data-user-name]');
        if (name) name.textContent = profile.full_name;
        shell.hidden = false;
        return true;
    }

    shell.addEventListener('click', (event) => {
        const passwordToggle = event.target.closest('[data-password-target]');
        if (passwordToggle) {
            const passwordInput = document.getElementById(passwordToggle.dataset.passwordTarget);
            if (passwordInput) {
                const revealPassword = passwordInput.type === 'password';
                passwordInput.type = revealPassword ? 'text' : 'password';
                passwordToggle.setAttribute('aria-label', revealPassword ? 'Hide password' : 'Show password');
                passwordToggle.setAttribute('aria-pressed', String(revealPassword));
            }
            return;
        }

        const sectionButton = event.target.closest('[data-section]');
        if (sectionButton) selectSection(sectionButton.dataset.section);

        const openButton = event.target.closest('[data-open-dialog]');
        if (openButton) document.getElementById(openButton.dataset.openDialog)?.showModal();

        if (event.target.closest('[data-close-dialog]')) {
            event.target.closest('dialog')?.close();
        }
    });

    shell.addEventListener('submit', (event) => {
        if (!event.target.matches('[data-preview-form]')) return;
        event.preventDefault();
        event.target.closest('dialog')?.close();
        event.target.reset();
        showNotice('Preview only: nothing was saved. Backend connections come in a later stage.');
    });

    shell.querySelector('[data-sign-out]')?.addEventListener('click', async () => {
        await supabase.auth.signOut();
        window.location.replace('../index.html');
    });

    return guardDashboard();
}
