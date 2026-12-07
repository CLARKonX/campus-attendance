import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'Account could not be created';
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
    if (!supabaseUrl || !serviceRoleKey || !anonKey) throw new Error('Server configuration is incomplete');

    const authorization = request.headers.get('Authorization');
    if (!authorization) throw new Error('Authentication required');

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const userSupabase = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });

    const { data: authData, error: authError } = await userSupabase.auth.getUser();
    if (authError || !authData.user) throw new Error('Authentication required');

    const callerId = authData.user.id;
    const { data: caller, error: callerError } = await userSupabase
      .from('profiles')
      .select('role')
      .eq('id', callerId)
      .maybeSingle();

    if (callerError || caller?.role !== 'administrator') {
      throw new Error(`Administrator access required (profile role: ${caller?.role ?? 'missing'}${callerError ? `; profile lookup failed: ${callerError.message}` : ''})`);
    }

    const body = await request.json();
    const role = String(body.role ?? '').toLowerCase();
    const fullName = String(body.fullName ?? '').trim();
    const password = String(body.password ?? '');

    if (fullName.length < 2 || fullName.length > 120) throw new Error('Full name must be between 2 and 120 characters');
    if (password.length < 8) throw new Error('Password must contain at least 8 characters');

    let email: string;
    const matriculation = String(body.matriculation ?? '').trim().toUpperCase();

    if (role === 'student') {
      if (!/^[A-Z0-9/-]{4,32}$/.test(matriculation)) {
        throw new Error('Enter a valid matriculation number');
      }
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(matriculation));
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      email = `student.${hash}@attendance.invalid`;
    } else if (role === 'lecturer') {
      email = String(body.email ?? '').trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter a valid university email');
    } else {
      throw new Error('Account type must be Student or Lecturer');
    }

    const { data: created, error: createError } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role,
        matric_number: role === 'student' ? matriculation : null,
      },
    });

    if (createError || !created.user) throw new Error(createError?.message || 'Account could not be created');

    const userId = created.user.id;

    try {
      const { error: profileError } = await supabase
        .from('profiles')
        .update(role === 'lecturer'
          ? { role: 'lecturer', lecturer_status: 'approved', full_name: fullName, email }
          : { role: 'student', lecturer_status: null, full_name: fullName, email })
        .eq('id', userId);
      if (profileError) throw profileError;

      if (role === 'student') {
        const { error: studentError } = await supabase
          .from('students')
          .upsert({ user_id: userId, matric_number: matriculation }, { onConflict: 'user_id' });
        if (studentError) throw studentError;
      } else {
        const department = String(body.department ?? '').trim();
        if (department.length < 2 || department.length > 120) throw new Error('Department must be between 2 and 120 characters');
        const { error: applicationError } = await supabase
          .from('lecturer_applications')
          .upsert({
            user_id: userId,
            department,
            status: 'approved',
            reviewed_by: callerId,
            reviewed_at: new Date().toISOString(),
          }, { onConflict: 'user_id' });
        if (applicationError) throw applicationError;
      }

      return new Response(JSON.stringify({
        success: true,
        user: { id: userId, fullName, role, email: role === 'student' ? matriculation : email },
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    } catch (error) {
      await supabase.auth.admin.deleteUser(userId);
      throw error;
    }
  } catch (error) {
    console.error('admin-create-user failed:', error);
    return new Response(JSON.stringify({ success: false, error: getErrorMessage(error) }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
