import { S3Client, GetObjectCommand, HeadObjectCommand, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BlobNotFoundError, get, head } from '@vercel/blob';
import { database } from './db.mjs';

export const writeStore=()=>process.env.STUDIO_MEDIA_STORE==='r2'?'r2':'blob';
export const rowStore=video=>video.info.storage==='r2'?'r2':'blob';
export const objectKey=(id,file)=>'studio/'+id+'/'+file;
export const warningBytes=7_000_000_000;
export const limitBytes=8_000_000_000;
const storageError=(message,http)=>Object.assign(new Error(message),{http});
let client;
function r2(){
  const {R2_ACCOUNT_ID,R2_BUCKET,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY}=process.env;
  if(!/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID??'')||!R2_BUCKET||!R2_ACCESS_KEY_ID||!R2_SECRET_ACCESS_KEY)
    throw new Error('Private R2 storage configuration is incomplete.');
  client??=new S3Client({region:'auto',forcePathStyle:true,endpoint:`https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials:{accessKeyId:R2_ACCESS_KEY_ID,secretAccessKey:R2_SECRET_ACCESS_KEY},
    requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',maxAttempts:1});
  return {client,bucket:R2_BUCKET};
}
const missing=error=>error instanceof BlobNotFoundError||error.$metadata?.httpStatusCode===404;
async function meter(kind){
  const sql=await database();
  await sql`INSERT INTO studio_r2_operations VALUES
    (date_trunc('month',now() AT TIME ZONE 'UTC')::date,${Number(kind==='A')},${Number(kind==='B')})
    ON CONFLICT(month) DO UPDATE SET class_a=studio_r2_operations.class_a+EXCLUDED.class_a,
    class_b=studio_r2_operations.class_b+EXCLUDED.class_b`;
}
export async function storageHead(store,key){
  try{
    if(store==='blob') return await head(key);
    const {client,bucket}=r2();
    await meter('B');
    const object=await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}));
    return {size:object.ContentLength,contentType:object.ContentType};
  }catch(error){if(missing(error))return null;throw error}
}
export async function storageGet(store,key,range){
  try{
    if(store==='blob')return await get(key,{access:'private',...(range?{headers:{Range:range}}:{})});
    const {client,bucket}=r2();
    await meter('B');
    const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:key,Range:range}));
    return {stream:object.Body.transformToWebStream(),blob:{size:object.ContentLength,contentType:object.ContentType},
      headers:new Headers(object.ContentRange?{'content-range':object.ContentRange}:{})};
  }catch(error){if(missing(error))return null;throw error}
}
export async function r2Ticket(key,bytes,contentType,pair){
  const existing=await storageHead('r2',key);
  if(existing){
    if(existing.size!==bytes||existing.contentType!==contentType)throw new Error('R2 object differs from the requested media.');
    return {exists:true};
  }
  const observed=JSON.stringify(await listR2());
  const requested=JSON.stringify(pair);
  const sql=await database();
  // The singleton UPDATE serializes ticket issuances. Comparing the union inside
  // UPDATE makes concurrent requests count the reservations made by earlier writers.
  const reserved=await sql`UPDATE studio_r2_capacity SET objects=objects || ${observed}::jsonb || ${requested}::jsonb
    WHERE id=1
      AND NOT EXISTS (SELECT 1 FROM jsonb_each_text(${requested}::jsonb) AS r(key,value)
        WHERE COALESCE(${observed}::jsonb->>r.key,objects->>r.key,r.value)<>r.value)
      AND (SELECT COALESCE(SUM(value::bigint),0)
        FROM jsonb_each_text(objects || ${observed}::jsonb || ${requested}::jsonb))<=${limitBytes}
    RETURNING id`;
  if(!reserved.length)throw storageError('R2 upload blocked by the 8 GB capacity limit or an existing size reservation. The export stays local.',507);
  const {client,bucket}=r2();
  const headers={'content-type':contentType,'content-length':String(bytes),'if-none-match':'*'};
  const command=new PutObjectCommand({Bucket:bucket,Key:key,ContentLength:bytes,ContentType:contentType,IfNoneMatch:'*'});
  const url=await getSignedUrl(client,command,{expiresIn:900,signableHeaders:new Set(Object.keys(headers))});
  await meter('A');
  return {store:'r2',url,headers};
}
async function listR2(){
  const {client,bucket}=r2();
  const objects=Object.create(null);
  let token;
  do{
    await meter('A');
    const page=await client.send(new ListObjectsV2Command({Bucket:bucket,ContinuationToken:token}));
    for(const item of page.Contents??[])objects[item.Key]=item.Size??0;
    token=page.IsTruncated?page.NextContinuationToken:undefined;
  }while(token);
  return objects;
}
export async function r2Usage(){
  const objects=await listR2();
  const sql=await database();
  const [capacity]=await sql`SELECT objects FROM studio_r2_capacity WHERE id=1`;
  const [operations]=await sql`SELECT class_a,class_b FROM studio_r2_operations
    WHERE month=date_trunc('month',now() AT TIME ZONE 'UTC')::date`;
  const bytes=Object.values(objects).reduce((sum,n)=>sum+n,0);
  const reservedBytes=Object.entries(capacity.objects).reduce((sum,[key,n])=>sum+(Object.hasOwn(objects,key)?0:n),0);
  return {store:'r2',bytes,reservedBytes,objects:Object.keys(objects).length,warningBytes,limitBytes,
    classA:Number(operations?.class_a??0),classB:Number(operations?.class_b??0),checkedAt:new Date().toISOString()};
}
