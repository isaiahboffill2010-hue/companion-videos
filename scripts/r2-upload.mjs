import { createReadStream } from 'node:fs';

export async function uploadR2(ticket,file,transport=fetch){
  const endpoint=new URL(ticket.url);
  if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.port||
    !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/i.test(endpoint.hostname))
    throw new Error('Invalid private R2 upload endpoint.');
  const stream=createReadStream(file);
  try{
    const response=await transport(endpoint,{method:'PUT',headers:ticket.headers,body:stream,duplex:'half',
      redirect:'error',signal:AbortSignal.timeout(480000)});
    if(!response.ok){
      await response.body?.cancel();
      throw Object.assign(new Error('Private R2 upload returned HTTP '+response.status+'.'),{status:response.status});
    }
    await response.body?.cancel();
  }catch(error){
    // Fetch errors can contain a signed URL. Report only stable local diagnostics.
    throw Object.assign(new Error(error.status?error.message:'Private R2 upload connection failed.'),{status:error.status});
  }finally{stream.destroy()}
}
