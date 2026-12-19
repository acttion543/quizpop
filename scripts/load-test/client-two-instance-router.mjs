import http from 'node:http';
const ports=[4195,4196];let next=0;
const server=http.createServer((req,res)=>{
 const upstream=http.request({hostname:'127.0.0.1',port:ports[next++%2],path:req.url,method:req.method,headers:req.headers},r=>{
  res.writeHead(r.statusCode,r.headers);r.pipe(res);
 });
 upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
 res.on('close',()=>upstream.destroy());
 req.pipe(upstream);
});
server.listen(4197,'127.0.0.1',()=>console.log('Local two-instance test router ready on 4197'));
const stop=()=>server.close(()=>process.exit(0));
process.on('SIGINT',stop);process.on('SIGTERM',stop);
