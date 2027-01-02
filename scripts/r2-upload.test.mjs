import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { uploadR2 } from './r2-upload.mjs';

test('R2 upload streams the original bytes, with signed headers and redirects disabled',async()=>{
  const file=fileURLToPath(import.meta.url);
  const headers={'content-type':'video/mp4','if-none-match':'*'};
  const ticket={url:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com/bucket/studio/test?X-Amz-Signature=mock',headers};
  await uploadR2(ticket,file,async(url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(options.method,'PUT');
    assert.equal(options.headers,headers);
    let bytes=0;
    for await(const chunk of options.body)bytes+=chunk.length;
    assert.ok(bytes>0);
    return new Response(null,{status:200});
  });
  await assert.rejects(uploadR2(ticket,file,async()=>new Response(null,{status:412})),/HTTP 412/);
  await assert.rejects(uploadR2({...ticket,url:'https://example.org/private'},file,async()=>assert.fail()),/Invalid private R2/);
});
