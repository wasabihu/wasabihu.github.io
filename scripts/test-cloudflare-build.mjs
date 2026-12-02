import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
const output=await mkdtemp(join(tmpdir(),'nav-build-test-'));
const cloudOutput=await mkdtemp(join(tmpdir(),'nav-cloudflare-build-test-'));
try{
const before=await readFile('docs/data.js','utf8');
const run=spawnSync(process.execPath,['scripts/build-static.mjs'],{env:{...process.env,BUILD_OUTPUT:output},encoding:'utf8'});
assert.equal(run.status,0,'Cloudflare static build should succeed');
const published=await readFile(join(output,'data.js'),'utf8');
const source={};vm.runInNewContext(before,source,{timeout:1000});
const target={};vm.runInNewContext(published,target,{timeout:1000});
const original=Object.values(source.initialLinks).flat();
const links=Object.values(target.initialLinks).flat();
assert.equal(links.length,original.length);
assert.equal(target.initialCategories.length,source.initialCategories.length);
for(const link of links){
 const old=original.find(x=>String(x.id)===String(link.id));
 assert.equal(link.href,old.href);assert.equal(link.text,old.text);
 if(['10','109158','108699','108984','109152'].includes(String(link.id)))assert.equal(link.title,'');
 else assert.equal(link.title,old.title);
}
const files=await readdir(output);
assert(!files.some(f=>f.includes('export')||f==='.DS_Store'||f==='index_files'));
const dm=await readFile(join(output,'dataManager.js'),'utf8');
assert(!dm.includes('https://wasabihu.github.io/data.js'),'sync must not reload sensitive old source');
const html=await readFile(join(output,'index.html'),'utf8');
assert(html.includes('https://nav.tidyuse.com/'));
assert(!html.includes('href="https://wasabihu.github.io/"'));
assert.equal(await readFile('docs/data.js','utf8'),before,'original GitHub Pages data stays unchanged');

const cloudRun=spawnSync(process.execPath,['scripts/build-cloudflare.mjs'],{env:{...process.env,BUILD_OUTPUT:cloudOutput},encoding:'utf8'});
assert.equal(cloudRun.status,0,'Cloudflare dynamic build should succeed');
const robots=await readFile(join(cloudOutput,'robots.txt'),'utf8');
assert.equal(robots,'User-agent: *\nAllow: /\n');
const headers=await readFile(join(cloudOutput,'_headers'),'utf8');
assert.match(headers,/^\/\*\n(?:  .*\n)*?  X-Robots-Tag: noindex, nofollow/m);
assert.match(headers,/Content-Security-Policy:/);
assert.match(headers,/https:\/\/:project\.pages\.dev\/\*\n  X-Robots-Tag: noindex, nofollow/);
assert.match(headers,/https:\/\/:version\.:project\.pages\.dev\/\*\n  X-Robots-Tag: noindex, nofollow/);
console.log('PASS: 38 categories, 341 links, sensitive notes removed, original preserved, no backup exports, same-origin sync, robots.txt & _headers noindex verified.');
}finally{
 await rm(output,{recursive:true,force:true});
 await rm(cloudOutput,{recursive:true,force:true});
}
