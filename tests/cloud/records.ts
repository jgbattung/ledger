import { expect } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';

/** The position of the last synced record stored for this account, or 0. */
export async function highestSeq(client: SupabaseClient): Promise<number> {
  const { data, error } = await client
    .from('sync_records')
    .select('seq')
    .order('seq', { ascending: false })
    .limit(1);
  expect(error, 'the synced records can be read').toBeNull();
  return data![0]?.seq ?? 0;
}
