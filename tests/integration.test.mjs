import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getPlatformProxy} from 'wrangler';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
const api = await import('../cloud/server/api.mjs').catch(()=>({}));
const config={ACCESS_TEAM_DOMAIN:'https://test.cloudflareaccess.com',ACCESS_AUD:'nav-tests',ADMIN_EMAIL:'wasabi.net@gmail.com'};
const {privateKey,publicKey}=await generateKeyPair('RS256');
const resolver=createLocalJWKSet({keys:[{...await exportJWK(publicKey),kid:'test',alg:'RS256'}]});
const token=await new SignJWT({email:config.ADMIN_EMAIL}).setProtectedHeader({alg:'RS256',kid:'test'}).setIssuedAt().setExpirationTime('5m').setIssuer(config.ACCESS_TEAM_DOMAIN).setAudience(config.ACCESS_AUD).sign(privateKey);
const sample={categories:[{id:'1',name:'测试',seq:1,page:'fragment-1'}],links:{'1':[]}};
const persist=await mkdtemp(join(tmpdir(),'nav-d1-test-'));
const proxy=await getPlatformProxy({configPath:'tests/wrangler.jsonc',persist:{path:persist}});
const env={...proxy.env,...config};
const request=(path='/api/bookmarks',method='GET',body,options={})=>new Request(`https://nav.tidyuse.com${path}`,{method,headers:{'content-type':'application/json',origin:options.origin||'https://nav.tidyuse.com',...(options.auth?{'cf-access-jwt-assertion':token}:{})},...(body?{body:JSON.stringify(body)}:{})});
await env.DB.prepare(await readFile('migrations/0001.sql','utf8')).run();
await env.DB.prepare('INSERT INTO bookmark_document (id,version,body,updated_at) VALUES (1,1,?,?)').bind(JSON.stringify(sample),'2026-10-19').run();
test.after(()=>proxy.dispose());
test('真实 D1 匿名读取保存的数据',async()=>{assert.equal(typeof api.handleApi,'function','接口尚未实现');const response=await api.handleApi(request(),env,resolver);assert.equal(response.status,200);assert.deepEqual(await response.json(),{version:1,...sample,updatedAt:'2026-10-19'});});
test('匿名写入、跨站写入、别名无身份写入均拒绝',async()=>{for(const req of [request('/admin/api/bookmarks','PUT',{version:1,...sample}),request('/admin/api/bookmarks','PUT',{version:1,...sample},{auth:true,origin:'https://evil.example'}),new Request('https://tidyuse-nav.pages.dev/admin/api/bookmarks',{method:'PUT',body:'{}'})]){const response=await api.handleApi(req,env,resolver);assert.equal(response.status,403);}});
test('保存、并发版本冲突、重读持久化',async()=>{const changed=structuredClone(sample);changed.links['1'].push({id:'new',href:'https://example.com',text:'新收藏',title:'',seq:'1'});changed.tabLabels={'fragment-3':'灵感'};const response=await api.handleApi(request('/admin/api/bookmarks','PUT',{version:1,...changed},{auth:true}),env,resolver);assert.equal(response.status,200);assert.equal((await response.json()).version,2);const conflict=await api.handleApi(request('/admin/api/bookmarks','PUT',{version:1,...sample},{auth:true}),env,resolver);assert.equal(conflict.status,409);const saved=await (await api.handleApi(request(),env,resolver)).json();assert.equal(saved.links['1'][0].text,'新收藏');assert.equal(saved.tabLabels['fragment-3'],'灵感');assert.equal(saved.version,2);});
test('非 JSON、错误版本和非法链接不写入数据库',async()=>{const invalid=structuredClone(sample);invalid.links['1']=[{id:'bad',href:'javascript:alert(1)',text:'bad',title:'',seq:'1'}];for(const body of [{version:0,...sample},{version:2,...invalid}])assert.equal((await api.handleApi(request('/admin/api/bookmarks','PUT',body,{auth:true}),env,resolver)).status,400);assert.equal((await env.DB.prepare('SELECT version FROM bookmark_document').first()).version,2);});
test('无配置时禁止管理并隐藏内部异常',async()=>{assert.equal((await api.handleApi(request('/admin/api/session','GET',null,{auth:true}),{DB:env.DB},resolver)).status,403);const failure=await api.handleApi(request(),{},resolver);assert.equal(failure.status,503);assert.equal((await failure.json()).error.includes('stack'),false);});
test('错误内容类型、损坏 JSON 和超大请求拒绝',async()=>{
 for(const [body,type,status] of [['{}','text/plain',415],['{','application/json',400],[' '.repeat(500001),'application/json',413]]) {
 const req=new Request('https://nav.tidyuse.com/admin/api/bookmarks',{method:'PUT',headers:{'content-type':type,origin:'https://nav.tidyuse.com','cf-access-jwt-assertion':token},body});
 assert.equal((await api.handleApi(req,env,resolver)).status,status);
 }
});
test('精简回执模式仅返回版本与时间戳，数据仍完整持久化到 D1',async()=>{
  const current=await (await api.handleApi(request(),env,resolver)).json();
  const next=structuredClone(current);
  next.links['1'].push({id:'minimal-1',href:'https://minimal.example/',text:'精简回执测试',title:'',seq:'2'});
  const req=new Request('https://nav.tidyuse.com/admin/api/bookmarks',{
    method:'PUT',
    headers:{'content-type':'application/json',origin:'https://nav.tidyuse.com','cf-access-jwt-assertion':token,'x-ack':'minimal'},
    body:JSON.stringify(next)
  });
  const res=await api.handleApi(req,env,resolver);
  assert.equal(res.status,200);
  const ack=await res.json();
  assert.equal(ack.ok,true);
  assert.equal(ack.version,current.version+1);
  assert.equal(typeof ack.updatedAt,'string');
  assert.equal(ack.categories,undefined);
  assert.equal(ack.links,undefined);
  const reread=await (await api.handleApi(request(),env,resolver)).json();
  assert.equal(reread.version,current.version+1);
  assert.equal(reread.links['1'].some(l=>l.id==='minimal-1'),true);
});
test('管理页面使用无重定向首页资源且禁止缓存和索引',async()=>{
 const response=await api.handleApi(request('/admin/','GET',null,{auth:true}),{...env,ASSETS:{fetch:async req=>{assert.equal(new URL(req.url).pathname,'/');return new Response('<h1>管理</h1>',{headers:{'content-type':'text/html'}})}}},resolver);
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.match(response.headers.get('x-robots-tag'),/noindex/);assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
});
