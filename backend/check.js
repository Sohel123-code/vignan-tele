import {readConfig} from './lib/config.js';
import {createDatabase,query} from './lib/supabase.js';
const config=readConfig();
if(!config.supabaseUrl||!config.supabaseKey){console.log('Missing Supabase URL or server key in .env or server/.env.');process.exitCode=1;}
else{
 const db=createDatabase(config);
 for(const table of ['students','calling_campaigns','calling_contacts','calling_uploads','calling_upload_rows','calling_calls','calling_feedback']){
  // A HEAD request reports a missing table as success, so read with GET.
  try{await query(db.from(table).select('*').limit(0));console.log(table+': accessible');}
  catch{console.log(table+': unavailable — check credentials and run supabase/schema.sql and calling.sql');process.exitCode=1;}
 }
}
// Read-only: never prints secret values or creates database records.
