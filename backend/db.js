require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const bcrypt = require('bcryptjs');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceKey) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env');
}

const supabase = createClient(supabaseUrl, supabaseServiceKey);

async function initDb() {
  console.log('Connecting to Supabase...');

  // Seed default admin user if not exists
  const { data: admin, error: fetchError } = await supabase
    .from('users')
    .select('id')
    .eq('username', 'admin')
    .single();

  // PGRST116 = no rows found — that's fine, we'll create the user
  if (fetchError && fetchError.code !== 'PGRST116') {
    console.error('Error checking for admin user:', fetchError.message);
    return supabase;
  }

  if (!admin) {
    const hash = await bcrypt.hash('admin123', 10);
    const { error: insertError } = await supabase
      .from('users')
      .insert([{
        username: 'admin',
        email: 'admin@jirehhomoeo.com',
        password: hash,
        full_name: 'Dr. Priya S.',
        role: 'admin',
        is_active: true
      }]);

    if (insertError) {
      console.error('Failed to create admin user:', insertError.message);
    } else {
      console.log('Default admin user created: admin / admin123');
    }
  }

  // Seed default homeopathic medicines if medicines table is empty
  try {
    const { count, error: medCountErr } = await supabase
      .from('medicines')
      .select('*', { count: 'exact', head: true });

    if (!medCountErr && count === 0) {
      const defaultMeds = [
        { name: 'Arnica Montana 200', potency: '200C', type: 'Dilution', stock_quantity: 25, price_per_unit: 150 },
        { name: 'Nux Vomica 30', potency: '30C', type: 'Dilution', stock_quantity: 30, price_per_unit: 120 },
        { name: 'Rhus Tox 200C', potency: '200C', type: 'Dilution', stock_quantity: 20, price_per_unit: 180 },
        { name: 'Belladonna 1M', potency: '1M', type: 'Dilution', stock_quantity: 15, price_per_unit: 200 },
        { name: 'Pulsatilla 30', potency: '30C', type: 'Dilution', stock_quantity: 25, price_per_unit: 140 },
        { name: 'Lycopodium 200', potency: '200C', type: 'Dilution', stock_quantity: 20, price_per_unit: 160 },
        { name: 'Ignatia 30', potency: '30C', type: 'Dilution', stock_quantity: 22, price_per_unit: 130 }
      ];
      const { error: medSeedErr } = await supabase.from('medicines').insert(defaultMeds);
      if (medSeedErr) {
        console.warn('Could not seed default medicines:', medSeedErr.message);
      } else {
        console.log('Seeded default homeopathic medicines into Supabase.');
      }
    }
  } catch (e) {
    console.warn('Medicine seed check skipped:', e.message);
  }

  console.log('Supabase connection ready.');
  return supabase;
}

module.exports = { supabase, initDb };
