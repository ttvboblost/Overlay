import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

// Run only on an isolated runner or by explicit local opt-in. No external database URL is accepted.
const enabled=process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_OS==="Linux"&&process.env.GITHUB_JOB==="test"||process.env.STUDIO_TEST_RESTORE==="1";
if(enabled)test("PostgreSQL restore preserves scenes, owners, settings and encrypted connections",()=>{
 const path=execFileSync("pg_config",["--bindir"],{encoding:"utf8"}).trim();
 assert.ok(existsSync(join(path,"initdb")),"PostgreSQL server tools required");
 const root=mkdtempSync(join(tmpdir(),"studio-restore-"));
 const db=join(root,"data");
 const run=(bin,...args)=>execFileSync(join(path,bin),args,{encoding:"utf8",timeout:30000,
  env:{PATH:process.env.PATH,LC_ALL:"C",PGHOST:root,PGUSER:"studio_fixture",PGDATABASE:"postgres"}});
 const sql=(database,query)=>run("psql","-XAt","-v","ON_ERROR_STOP=1","-d",database,"-c",query).trim();
 let running=false;
 try{
  run("initdb","-D",db,"--encoding=UTF8","--auth-local=trust","--auth-host=reject","-U","studio_fixture");
  run("pg_ctl","-D",db,"-l",join(root,"pg.log"),"-o","-c listen_addresses='' -k "+root,"-w","start");
  running=true;
  run("createdb","source_fixture");
  run("createdb","restored_fixture");
  const src=q=>sql("source_fixture",q);
  src(`CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE studio_rooms(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_key_hash text NOT NULL UNIQUE,
     state jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE studio_rooms ENABLE ROW LEVEL SECURITY;`);
  for(const file of ["20261204033300_add_studio_multiuser_auth.sql","20261204033600_add_per_user_connections.sql","20261204033700_store_encrypted_private_room_key.sql"]){
   src(readFileSync(new URL("../supabase/migrations/"+file,import.meta.url),"utf8"));
  }
  src(`INSERT INTO studio_users(email,google_sub,role) VALUES ('a@example.invalid','fixture1','owner'),('b@example.invalid','fixture2','user');
    INSERT INTO studio_rooms(owner_email,room_key_hash,state,room_key_ciphertext)
     SELECT email,google_sub,jsonb_build_object('scenes',jsonb_build_array(google_sub),'settings',jsonb_build_object('gain',1)),'v1.mock.'||google_sub FROM studio_users;
    INSERT INTO studio_connections(owner_email,kind,label,public_value,secret_ciphertext)
     SELECT email,'twitch','Twitch',google_sub,'v1.mock.'||google_sub FROM studio_users;`);
  const snapshot=`SELECT row_to_json(s) FROM (SELECT u.email,u.role,u.google_sub,r.id,r.room_key_hash,r.state,r.room_key_ciphertext,c.id AS connection_id,c.public_value,c.secret_ciphertext,c.updated_at FROM studio_users u JOIN studio_rooms r ON u.email=r.owner_email JOIN studio_connections c ON u.email=c.owner_email ORDER BY u.email) s`;
  const expected=src(snapshot);
  assert.equal(expected.split("\n").length,2);
  const dump=join(root,"fixture.dump");
  run("pg_dump","-Fc","-f",dump,"source_fixture");
  src("DELETE FROM studio_connections; DELETE FROM studio_rooms;");
  assert.equal(src(snapshot),"");
  run("pg_restore","--exit-on-error","-d","restored_fixture",dump);
  assert.equal(sql("restored_fixture",snapshot),expected);
  assert.equal(sql("restored_fixture",`SELECT count(*) FROM pg_class WHERE relname IN ('studio_rooms','studio_users','studio_connections','studio_sessions') AND relrowsecurity`),"4");
  assert.equal(sql("restored_fixture",`SELECT has_table_privilege('anon','studio_connections','SELECT') OR has_table_privilege('authenticated','studio_connections','UPDATE')`),"f");
 }finally{
  if(running)run("pg_ctl","-D",db,"-m","fast","-w","stop");
  rmSync(root,{recursive:true,force:true});
 }
});
