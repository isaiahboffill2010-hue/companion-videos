import { neon } from '@neondatabase/serverless';
let ready;
export async function database(){
  if(!process.env.DATABASE_URL) throw Error('Set DATABASE_URL in the server environment.');
  const sql=neon(process.env.DATABASE_URL);
  ready??=sql.transaction([
    sql`CREATE TABLE IF NOT EXISTS videos (id text PRIMARY KEY, review text NOT NULL DEFAULT 'pending', info jsonb NOT NULL)`,
    sql`CREATE TABLE IF NOT EXISTS deliveries (video text REFERENCES videos(id), account text, state text NOT NULL, info jsonb NOT NULL, PRIMARY KEY(video,account))`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS videos_library_key ON videos ((info->>'libraryKey')) WHERE info ? 'libraryKey'`,
    sql`CREATE TABLE IF NOT EXISTS studio_settings (id int PRIMARY KEY CHECK(id=1), info jsonb NOT NULL)`,
    sql`CREATE TABLE IF NOT EXISTS studio_r2_capacity (id int PRIMARY KEY CHECK(id=1), objects jsonb NOT NULL)`,
    sql`INSERT INTO studio_r2_capacity VALUES (1,'{}'::jsonb) ON CONFLICT DO NOTHING`,
    sql`CREATE TABLE IF NOT EXISTS studio_r2_operations (month date PRIMARY KEY, class_a bigint NOT NULL, class_b bigint NOT NULL)`
    ,sql`INSERT INTO studio_settings VALUES (1,'{"target":2,"times":["12:00","19:00"],"zone":"America/New_York","audienceScheduleV1":true}'::jsonb)
      ON CONFLICT(id) DO UPDATE SET info=studio_settings.info || EXCLUDED.info
      WHERE NOT (studio_settings.info ? 'audienceScheduleV1')`
  ]).catch(e=>{ready=null;throw e});
  await ready;
  return sql;
}
export const defaults={target:2,times:['12:00','19:00'],zone:'America/New_York',budget:100,allowed:[],hidden:[],destinations:[]};
export async function settings(sql){
  return {...defaults,...(await sql`SELECT info FROM studio_settings WHERE id=1`)[0]?.info};
}
export async function saveSettings(sql,value){
  await sql`INSERT INTO studio_settings VALUES (1,${JSON.stringify(value)}::jsonb) ON CONFLICT(id) DO UPDATE SET info=studio_settings.info || EXCLUDED.info`;
}


export async function saveAccountPreference(sql,key,id,value,removeDefault){
  const next=value?[id]:[];
  await sql`INSERT INTO studio_settings VALUES (1,jsonb_build_object(${key}::text,${JSON.stringify(next)}::jsonb))
    ON CONFLICT (id) DO UPDATE SET info=jsonb_set(
      jsonb_set(studio_settings.info,ARRAY[${key}::text],
        (COALESCE(studio_settings.info->(${key}::text),'[]'::jsonb) - ${id}::text) || ${JSON.stringify(next)}::jsonb),
      '{destinations}', CASE WHEN ${removeDefault} THEN
        COALESCE(studio_settings.info->'destinations','[]'::jsonb) - ${id}::text
        ELSE COALESCE(studio_settings.info->'destinations','[]'::jsonb) END)`;
}
