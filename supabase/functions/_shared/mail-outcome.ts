import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';

export async function recordMailOutcome(client: SupabaseClient, sent: boolean): Promise<void> {
  try {
    const { error } = await client.rpc('record_mail_outcome', { p_sent: sent });
    if (error) console.error('Error al registrar el resultado del aviso:', error.code);
  } catch {
    // Metrics must not change the result of a notification already attempted.
    console.error('No se pudo registrar el resultado del aviso.');
  }
}
