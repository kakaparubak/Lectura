import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const dir = process.argv[2];
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!dir?.startsWith('/') || !url || !key) throw Error('Provide an absolute private directory and the development Supabase configuration.');
await mkdir(dir, { mode: 0o700 }); // Never overwrite existing credentials.
const db = createClient(url, key, {auth:{persistSession:false, autoRefreshToken:false}});
const accounts = [];
const credentials = [];
for (const label of ['lecturer', 'student-1', 'student-2', 'student-3'] as const) {
  const role = label === 'lecturer' ? 'lecturer' : 'student';
  const email = `${label}@lectura.test`;
  // These identities supply foreign keys only. Their Supabase passwords are not used by Lectura.
  const { data, error } = await db.auth.admin.createUser({email, password:randomBytes(32).toString('base64url'), email_confirm:true});
  if (error || !data.user) throw Error(`Could not create demo identity ${label}: ${error?.code ?? 'no user'}`);
  const password = randomBytes(18).toString('base64url');
  const hash = await Bun.password.hash(password, {algorithm:'argon2id',memoryCost:19456,timeCost:2});
  accounts.push({id:data.user.id,role,email,hash});
  credentials.push(`${email}\t${password}`);
}
await writeFile(join(dir,'accounts.json'), JSON.stringify(accounts,null,2), {mode:0o600,flag:'wx'});
await writeFile(join(dir,'credentials.txt'), credentials.join('\n')+'\n', {mode:0o600,flag:'wx'});
console.log(JSON.stringify(accounts.map(({id,role,email})=>({id,role,email}))));
