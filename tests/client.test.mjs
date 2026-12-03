import test from 'node:test';
import assert from 'node:assert/strict';
const client = await import('../cloud/client/store.mjs').catch(()=>({}));
const sample={version:1,categories:[{id:'1',name:'测试',seq:1,page:'fragment-1'}],links:{'1':[]}};
test('保存失败保留已保存数据与调用方草稿',async()=>{assert.equal(typeof client.CloudStore,'function','云端客户端尚未实现');const store=new client.CloudStore(async()=>{throw new Error('offline')});store.document=structuredClone(sample);const draft=structuredClone(sample);draft.links['1'].push({id:'a'});await assert.rejects(()=>store.save(draft));assert.deepEqual(store.document,sample);assert.equal(draft.links['1'].length,1);assert.equal(store.saving,false);});
test('保存成功接收服务端版本，阻止重复提交',async()=>{let release;const store=new client.CloudStore(()=>new Promise(resolve=>{release=resolve}));store.document=structuredClone(sample);const pending=store.save(sample);await assert.rejects(()=>store.save(sample),/正在保存/);release(Response.json({...sample,version:2}));await pending;assert.equal(store.document.version,2);assert.equal(store.saving,false);});
test('409 与登录页面响应保留输入和版本',async()=>{for(const response of [Response.json({error:'版本冲突'},{status:409}),new Response('<html>Login</html>',{headers:{'content-type':'text/html'}})]){const store=new client.CloudStore(async()=>response);store.document=structuredClone(sample);await assert.rejects(()=>store.save(sample));assert.deepEqual(store.document,sample);}});
test('编辑移动链接不丢 ID，删除分类同时移除所属链接',()=>{const data={...sample,categories:[...sample.categories,{id:'2',name:'第二',seq:2,page:'fragment-2'}],links:{'1':[{id:'a',text:'旧名称'}],'2':[]}};const moved=client.editDocument(data,'link','save',{id:'a',categoryId:'2',text:'新名称',href:'https://example.com',title:'',seq:'1'});assert.equal(moved.links['1'].length,0);assert.equal(moved.links['2'][0].id,'a');assert.equal(data.links['1'].length,1);const removed=client.editDocument(moved,'category','delete',{id:'2'});assert.equal(removed.categories.length,1);assert.equal(removed.links['2'],undefined);});
test('新增链接和分类自动计算末尾排序号',()=>{const data={version:1,categories:[{id:'1',name:'A',seq:2,page:'fragment-1'},{id:'2',name:'B',seq:7,page:'fragment-1'},{id:'3',name:'C',seq:4,page:'fragment-2'}],links:{'1':[{id:'l1',seq:'3'},{id:'l2',seq:'10'}],'2':[],'3':[{id:'l3',seq:'bad'}]}};assert.equal(client.nextLinkOrder(data,'1'),'11');assert.equal(client.nextLinkOrder(data,'2'),'1');assert.equal(client.nextLinkOrder(data,'3'),'1');assert.equal(client.nextCategoryOrder(data,'fragment-1'),8);assert.equal(client.nextCategoryOrder(data,'fragment-2'),5);assert.equal(client.nextCategoryOrder(data,'fragment-3'),1);});
test('一键收藏参数解析拒绝危险协议并生成有效书签脚本',()=>{assert.deepEqual(client.parseQuickAddParams('?add_url=https%3A%2F%2Fexample.com%2Fdocs&add_title=Example%20Docs'),{url:'https://example.com/docs',title:'Example Docs'});assert.deepEqual(client.parseQuickAddParams('?add_url=file%3A%2F%2F%2FUsers%2Fdemo%2Findex.html&add_title=Local'),{url:'file:///Users/demo/index.html',title:'Local'});assert.equal(client.isCopyOnlyProtocol('file:'),true);assert.equal(client.isCopyOnlyProtocol('https:'),false);assert.equal(client.parseQuickAddParams('?add_url=javascript:alert(1)&add_title=xss'),null);assert.equal(client.parseQuickAddParams('?add_url=not-a-url'),null);assert.equal(client.parseQuickAddParams(''),null);const href=client.buildBookmarkletHref('https://nav.tidyuse.com/admin/');assert.match(href,/^javascript:/);assert.match(href,/https:\/\/nav\.tidyuse\.com\/admin\/\?add_url=/);});
test('重复网址提示与本机最近常点排序过滤已删链接',()=>{const data={version:1,categories:[{id:'1',name:'AI',seq:1,page:'fragment-1'},{id:'2',name:'工具',seq:2,page:'fragment-2'}],links:{'1':[{id:'a',href:'https://a.example/',text:'A',title:'备忘',seq:'1'},{id:'b',href:'https://b.example/',text:'B',title:'',seq:'2'}],'2':[{id:'c',href:'https://c.example/',text:'C',title:'',seq:'1'}]}};const dup=client.findExistingLinkByUrl(data,'https://a.example/');assert.equal(dup?.categoryName,'AI');assert.equal(dup?.link.id,'a');assert.equal(client.findExistingLinkByUrl(data,'https://none.example/'),null);let usage=client.recordLinkClick({},'a',1000);usage=client.recordLinkClick(usage,'b',2000);usage=client.recordLinkClick(usage,'b',3000);usage=client.recordLinkClick(usage,'deleted-id',4000);usage=client.recordLinkClick(usage,'c',5000);const top=client.selectFrequentLinks(data,usage,2);assert.deepEqual(top.map(item=>item.id),['b','c']);assert.equal(top[0].count,2);assert.equal(top[1].categoryName,'工具');});
test('按同域名智能推荐分类、拼装快捷分类胶囊与关键词筛选',()=>{const data={version:1,categories:[{id:'1',name:'AI 服务',seq:1,page:'fragment-1'},{id:'2',name:'关注的开源项目',seq:2,page:'fragment-1'},{id:'3',name:'Go语言',seq:1,page:'fragment-2'}],links:{'1':[{id:'l1',href:'https://claude.ai/chat',text:'Claude'}],'2':[{id:'l2',href:'https://github.com/a/b',text:'Repo1'},{id:'l3',href:'https://github.com/c/d',text:'Repo2'}],'3':[{id:'l4',href:'https://go.dev/doc',text:'Go'}]}};const sug=client.suggestCategoryIdForUrl(data,'https://github.com/openai/codex');assert.equal(sug?.categoryId,'2');assert.equal(sug?.categoryName,'关注的开源项目');assert.equal(client.suggestCategoryIdForUrl(data,'javascript:alert(1)'),null);const picks=client.buildQuickCategoryChoices(data,{suggestedId:'2',recentIds:['3'],activePage:'fragment-1',limit:3});assert.deepEqual(picks.map(p=>p.id),['2','3','1']);assert.equal(picks[0].tag,'推荐');assert.equal(picks[1].tag,'最近');assert.deepEqual(client.filterCategoriesByQuery(data.categories,'ai').map(c=>c.id),['1']);assert.equal(client.filterCategoriesByQuery(data.categories,'').length,3);});
test('标签页名称支持自定义与恢复默认',()=>{assert.deepEqual(client.resolveTabs(sample).map(([,label])=>label),['常用','工具','其他','收藏','其他 2']);const renamed=client.editTabLabels(sample,{'fragment-1':'常用','fragment-2':'工具','fragment-3':'灵感资料','fragment-4':'收藏','fragment-6':'归档'});assert.deepEqual(renamed.tabLabels,{'fragment-3':'灵感资料','fragment-6':'归档'});assert.equal(sample.tabLabels,undefined);assert.equal(client.resolveTabs(renamed).find(([id])=>id==='fragment-3')[1],'灵感资料');const reset=client.editTabLabels(renamed,{'fragment-1':'常用','fragment-2':'工具','fragment-3':'其他','fragment-4':'收藏','fragment-6':'其他 2'});assert.equal(reset.tabLabels,undefined);});
test('乐观更新即时生效并在后台合并连续改动，仅发精简回执请求',async()=>{
  const requests=[];
  const gates=[];
  const store=new client.CloudStore((path,options)=>{
    requests.push({path,method:options.method||'GET',headers:options.headers||{},body:options.body?JSON.parse(options.body):null});
    if(path==='/api/bookmarks')return Promise.resolve(Response.json(structuredClone(sample)));
    return new Promise(resolve=>gates.push(resolve));
  });
  await store.load();
  const d1=client.editDocument(store.document,'link','save',{id:'l1',categoryId:'1',text:'一',href:'https://one.example/',title:'',seq:'1'});
  const p1=store.commitOptimistic(d1);
  assert.equal(store.document.links['1'].length,1,'第 1 次新增应 0ms 立即出现在本地文档');
  assert.equal(store.syncState,'syncing');
  assert.equal(requests.length,2);
  assert.equal(requests[1].headers['X-Ack'],'minimal');
  assert.equal(requests[1].body.version,1);
  // 第 1 次 PUT 仍在途时，连续提交第 2、3 次改动：均即时生效，且合并为后续单次 PUT
  const d2=client.editDocument(store.document,'link','save',{id:'l2',categoryId:'1',text:'二',href:'https://two.example/',title:'',seq:'2'});
  store.commitOptimistic(d2);
  const d3=client.editDocument(store.document,'link','delete',{id:'l1'});
  store.commitOptimistic(d3);
  assert.deepEqual(store.document.links['1'].map(item=>item.id),['l2']);
  assert.equal(requests.length,2,'在途期间不应并发发出额外 PUT');
  gates[0](Response.json({version:2,updatedAt:'2026-12-03T00:00:00Z',ok:true}));
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(requests.length,3,'第 1 次完成后自动合并发送第 2 次 PUT');
  assert.equal(requests[2].body.version,2);
  assert.deepEqual(requests[2].body.links['1'].map(item=>item.id),['l2']);
  gates[1](Response.json({version:3,updatedAt:'2026-12-03T00:00:01Z',ok:true}));
  const finalResult=await p1;
  assert.equal(finalResult.ok,true);
  assert.equal(store.syncState,'synced');
  assert.equal(store.hasPending,false);
  assert.equal(store.document.version,3);
  assert.equal(store.confirmedDocument.version,3);
});
test('乐观同步失败保留本地改动，支持重试、409 冲突标记与回滚',async()=>{
  let mode='network';
  const store=new client.CloudStore(async path=>{
    if(path==='/api/bookmarks')return Response.json(structuredClone(sample));
    if(mode==='network')throw new Error('offline');
    if(mode==='conflict')return Response.json({error:'版本冲突'},{status:409});
    if(mode==='auth')return new Response('<html>Login</html>',{headers:{'content-type':'text/html'}});
    return Response.json({version:2,updatedAt:'2026-12-03T00:00:02Z',ok:true});
  });
  await store.load();
  const next=client.editDocument(store.document,'link','save',{id:'x1',categoryId:'1',text:'保留我',href:'https://keep.example/',title:'',seq:'1'});
  const r1=await store.commitOptimistic(next);
  assert.equal(r1.ok,false);
  assert.equal(store.syncState,'error');
  assert.equal(store.hasPending,true);
  assert.equal(store.document.links['1'][0].id,'x1','网络失败后本地改动不能丢失');
  mode='conflict';
  await store.flush();
  assert.equal(store.syncError.isConflict,true);
  mode='auth';
  await store.flush();
  assert.equal(store.syncError.isAuthError,true);
  mode='ok';
  const rOk=await store.flush();
  assert.equal(rOk.ok,true);
  assert.equal(store.syncState,'synced');
  assert.equal(store.confirmedDocument.version,2);
  // 再触发一次失败并验证回滚
  mode='network';
  const dDel=client.editDocument(store.document,'link','delete',{id:'x1'});
  await store.commitOptimistic(dDel);
  assert.equal(store.document.links['1'].length,0);
  assert.equal(store.rollback(),true);
  assert.equal(store.document.links['1'].length,1);
  assert.equal(store.hasPending,false);
  assert.equal(store.syncState,'idle');
});
test('前端预校验阻止危险网址进入乐观状态，删除撤销精准恢复条目与分类',async()=>{
  const store=new client.CloudStore(async path=>{
    if(path==='/api/bookmarks')return Response.json(structuredClone(sample));
    throw new Error('should not send invalid draft');
  });
  await store.load();
  const bad=client.editDocument(store.document,'link','save',{id:'bad1',categoryId:'1',text:'危险',href:'javascript:alert(1)',title:'',seq:'1'});
  assert.throws(()=>store.commitOptimistic(bad),/网址仅支持/);
  assert.equal(store.document.links['1'].length,0);
  assert.equal(store.hasPending,false);
  // 撤销删除链接不覆盖期间新增的其他链接
  const withTwo={version:1,categories:[{id:'1',name:'测试',seq:1,page:'fragment-1'}],links:{'1':[{id:'a',text:'A',href:'https://a.example/',title:'',seq:'1'},{id:'b',text:'B',href:'https://b.example/',title:'',seq:'2'}]}};
  const afterDel=client.editDocument(withTwo,'link','delete',{id:'a'});
  const afterAddC=client.editDocument(afterDel,'link','save',{id:'c',categoryId:'1',text:'C',href:'https://c.example/',title:'',seq:'3'});
  const restoredLink=client.restoreDeletedRecord(afterAddC,{kind:'link',categoryId:'1',category:withTwo.categories[0],link:withTwo.links['1'][0]});
  assert.deepEqual(restoredLink.links['1'].map(item=>item.id).sort(),['a','b','c']);
  // 撤销删除分类同时恢复其下全部链接
  const afterDelCat=client.editDocument(withTwo,'category','delete',{id:'1'});
  assert.equal(afterDelCat.categories.length,0);
  const restoredCat=client.restoreDeletedRecord(afterDelCat,{kind:'category',category:withTwo.categories[0],links:withTwo.links['1']});
  assert.equal(restoredCat.categories.length,1);
  assert.equal(restoredCat.links['1'].length,2);
});
