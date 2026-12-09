# Supabase setup

## Database migrations

Migration `001_registration_and_lecturer_approval.sql` creates the profiles, students, and lecturer applications tables, RLS policies, and guarded lecturer-application functions. It has already been applied to the project.

Run `migrations/002_create_student_record_on_signup.sql` once in the Supabase SQL Editor. It extends the Auth signup trigger so a valid matriculation number supplied during student registration creates the matching `students` row. Duplicate matriculation numbers are rejected by the database's unique constraint.

After those account migrations are working, run `migrations/003_courses_and_qr_attendance.sql` once. It creates courses, course enrollments, QR attendance sessions, and attendance records with RLS-protected reads and guarded database functions. The functions validate lecturer assignment, student enrollment, session expiry/closure, and duplicate submissions. Manual-verification records count only after approval; automatically recorded records count immediately.

After `003_courses_and_qr_attendance.sql`, run `migrations/004_fix_enrollment_function_variable.sql` once to apply the enrollment-function ambiguity fix, then run `migrations/005_attendance_student_snapshots.sql` once. The last migration stores the student's name and matriculation number on each attendance record so lecturers can review submitted attendance without access to student profile rows.

Run `migrations/009_admin_provision_lecturer.sql` once before using the administrator Add User form to create lecturers. It allows authenticated administrators to promote a newly created account through a guarded database function rather than direct table writes.

Run `migrations/010_student_course_requests_and_levels.sql` once before using student course requests. Student registration now requires department and level; existing students can save these on their Student dashboard. Lecturers create level-specific courses and can classify older courses from the course list. Students request matching courses, administrators approve or reject requests, and lecturers can view secure enrolled-student rosters.

Run `migrations/011_scheduled_attendance_sessions.sql` once before using scheduled attendance sessions. It creates a guarded session-scheduling function and prevents QR submissions before the scheduled start time.

Before testing QR attendance, create a course assigned to an approved lecturer and enroll the test student. The migration provides `create_course` and administrator-only `enroll_student_by_matric` functions for those setup actions. Do not insert sample attendance records; test submissions should come through `submit_attendance` using an active session token.

## Browser configuration

The root portal reads the project's URL and publishable key from `../assets/js/config.js`. These are public client values. Never put a service-role key in browser code.

Students register and sign in directly through Supabase Auth. The application derives a non-deliverable internal Auth email from their normalized matriculation number; students do not need to enter an email. No Edge Function or CLI access token is needed for student authentication. Keep Supabase Auth **Confirm email** disabled for this project so signup returns a session and no confirmation email is sent.

Lecturers use their university email and password. With email confirmation disabled, signup creates a session and submits the lecturer application through `submit_lecturer_application`. The applicant remains restricted until an administrator approves them. Administrators review applications through the guarded `review_lecturer_application` function. No approval or rejection emails are sent by the application.

## Initial administrator

The first administrator has already been provisioned through Supabase Auth and the SQL Editor. There is deliberately no public administrator registration or client-side role update path. Keep project-owner and SQL Editor access restricted.

## Security notes

- Auth signups create student-default profiles. User metadata cannot select a role; lecturer promotion occurs only through the guarded administrator review function.
- RLS limits profile, student, and application reads. Role and review-state updates are not granted to browser clients.
- The signup trigger validates matriculation-number format and uniqueness, but it does not prove the number belongs to an enrolled student. Before real university deployment, load an authoritative student roster and reject registrations that do not match it.
- Lecturer permissions must require both lecturer role and approved status in database policies; hiding dashboard controls is not sufficient.
- The administrator Add User Edge Function provisions Auth users server-side. Deploy it with `supabase functions deploy admin-create-user`; never expose the service-role key to the browser.
- Configure Supabase Auth rate limits and, before public deployment, a CAPTCHA/roster verification policy appropriate to the university.