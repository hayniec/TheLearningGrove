import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://xyzcompany.supabase.co';
// With the database access rules on, clearing tables needs the service role
// key. Keep that key out of the code and out of git: set it in your shell.
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_KEY) {
  console.error('Set SUPABASE_SERVICE_ROLE_KEY in your shell to run this script.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function reseed() {
  console.log('🌱 Starting clean database reseed...');

  // 1. Clean out existing entries
  try {
    await supabase.from('curriculum_reviews').delete().neq('id', '0');
    await supabase.from('fieldtrips').delete().neq('id', '0');
    await supabase.from('fieldtrip_reviews').delete().neq('id', '0');
    await supabase.from('businessads').delete().neq('id', '0');
    await supabase.from('communityposts').delete().neq('id', '0');
    await supabase.from('posts').delete().neq('id', '0');
  } catch (e) {
    console.warn('Cleanup note:', e.message);
  }

  // 2. No accounts are inserted here. Accounts are created by registering on
  //    the site (Supabase Auth). See CHANGES.md for making the owner account.

  console.log('✅ Clean database reseed process completed!');
}

reseed();
