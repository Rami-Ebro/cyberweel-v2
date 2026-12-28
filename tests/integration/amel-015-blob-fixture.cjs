import('node:http').then(({createServer})=>createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1:55417');
  const url=u.searchParams.get('url')||'';
  const m=/^https:\/\/qa015\.private\.blob\.vercel-storage\.com\/(ambassador-rewards\/[a-z0-9]+\/proof\/synthetic\.pdf)$/.exec(url);
  res.setHeader('content-type','application/json');
  if(req.method!=='GET'||!m){res.statusCode=404;return res.end(JSON.stringify({error:{code:'not_found',message:'fixture not found'}}))}
  res.end(JSON.stringify({url,downloadUrl:url,pathname:m[1],size:100,contentType:'application/pdf',uploadedAt:new Date().toISOString(),etag:'qa015'}));
}).listen(55417,'127.0.0.1'));
