import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,copyFile,readFile,writeFile,stat,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,delimiter} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {gunzipSync} from 'node:zlib';
const run=promisify(execFile);
const parseEnv=text=>Object.fromEntries(text.trim().split('\n').filter(line=>line&&!line.startsWith('#')).map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
async function fixture(){
 const base=await mkdtemp(join(tmpdir(),'daily-word-deploy-'));const root=join(base,'project');
 await mkdir(join(root,'backend/scripts'),{recursive:true});
 for(const name of ['configure.mjs','deploy.sh','install-docker.sh','start-local.sh','reset-password.mjs'])await copyFile(resolve('scripts',name),join(root,'backend/scripts',name));
 return {base,root,config:join(root,'backend/scripts/configure.mjs'),cleanup:()=>rm(base,{recursive:true,force:true})};
}
test('IP configuration upgrades addresses without replacing passwords or encryption keys',async()=>{
 const f=await fixture();try{
 await run(process.execPath,[f.config,'--origin','https://203.0.113.10']);const original=parseEnv(await readFile(join(f.root,'.env'),'utf8'));
 assert.equal(original.APP_ORIGIN,'https://203.0.113.10');assert.equal(original.SITE_ADDRESS,'https://203.0.113.10');assert.equal(original.TLS_SERVER_NAME,'203.0.113.10');assert.equal((await stat(join(f.root,'.env'))).mode&0o777,0o600);
 await assert.rejects(run(process.execPath,[f.config,'--origin','https://198.51.100.20']));
 await run(process.execPath,[f.config,'--origin','https://198.51.100.20','--update-origin']);const updated=parseEnv(await readFile(join(f.root,'.env'),'utf8'));
 for(const name of Object.keys(original).filter(x=>!['APP_ORIGIN','SITE_ADDRESS','TLS_SERVER_NAME'].includes(x)))assert.equal(updated[name],original[name],`${name} must survive an address change`);
 assert.equal(updated.TLS_SERVER_NAME,'198.51.100.20');
 await run(process.execPath,[f.config,'--origin','http://198.51.100.20','--update-origin']);const http=parseEnv(await readFile(join(f.root,'.env'),'utf8'));assert.equal(http.SITE_ADDRESS,'http://198.51.100.20');assert.equal(http.APP_ENCRYPTION_KEY,original.APP_ENCRYPTION_KEY);
 const before=await readFile(join(f.root,'.env'),'utf8');await assert.rejects(run(process.execPath,[f.config,'--origin','https://198.51.100.20/path','--update-origin']));assert.equal(await readFile(join(f.root,'.env'),'utf8'),before);
 }finally{await f.cleanup();}
});
test('three-parameter deployment uses Elastic-IP HTTPS and keeps SSH keys out of source uploads',async()=>{
 const f=await fixture();try{
 const bin=join(f.base,'bin'),log=join(f.base,'ssh.log'),remote=join(f.base,'remote.sh'),archive=join(f.base,'upload.tar.gz');await mkdir(bin);await mkdir(join(f.root,'keys'));await writeFile(join(f.root,'keys/ec2 key.pem'),'fixture-key',{mode:0o600});
 await writeFile(join(bin,'ssh'),'#!/bin/bash\nprintf "<%s>\\n" "$@" >> "$SSH_LOG"\nif [[ "$*" == *"bash -s --"* ]]; then cat > "$REMOTE_CAPTURE"; fi\n',{mode:0o755});
 await writeFile(join(bin,'scp'),'#!/bin/bash\nsource_file="${@: -2:1}"\nif [[ "$source_file" == *.tar.gz ]]; then cp "$source_file" "$ARCHIVE_CAPTURE";fi\n',{mode:0o755});
 const options={cwd:f.root,env:{...process.env,PATH:`${bin}:${process.env.PATH}`,SSH_LOG:log,REMOTE_CAPTURE:remote,ARCHIVE_CAPTURE:archive}};
 const script=join(f.root,'backend/scripts/deploy.sh');
 await run('/bin/bash',[script,'203.0.113.10','keys/ec2 key.pem','ec2-user'],options);
 const first=parseEnv(await readFile(join(f.root,'.env'),'utf8'));assert.equal(first.APP_ORIGIN,'https://203.0.113.10');
 const calls=await readFile(log,'utf8');assert.ok(calls.includes('<ec2-user@203.0.113.10>'));assert.ok(calls.includes(`<${join(f.root,'keys/ec2 key.pem')}>`));assert.ok(calls.includes('<false>\n<203.0.113.10>\n<false>'));
 const uploaded=(await run('tar',['-tzf',archive])).stdout;assert.ok(!uploaded.includes('ec2 key.pem'));assert.ok(!uploaded.split('\n').includes('./.env'));
 const remoteScript=await readFile(remote,'utf8');assert.ok(remoteScript.includes('--connect-to'));assert.ok(!remoteScript.includes('--insecure'));assert.ok(remoteScript.includes('--skip-buildx'));assert.ok(remoteScript.includes('--progress plain'));assert.ok(remoteScript.includes('COMPOSE_PARALLEL_LIMIT=1'));assert.ok(remoteScript.includes('Deployment failed while'));
 await writeFile(join(f.root,'.env'),await readFile(join(f.root,'.env'),'utf8')+'API_IMAGE=example/api:1.0.1\nWEB_IMAGE=example/web:1.0.1\n');
 await run('/bin/bash',[script,'198.51.100.20','keys/ec2 key.pem','ec2-user','--prebuilt','--http'],options);
 const second=parseEnv(await readFile(join(f.root,'.env'),'utf8'));assert.equal(second.APP_ORIGIN,'http://198.51.100.20');assert.equal(second.APP_ENCRYPTION_KEY,first.APP_ENCRYPTION_KEY);assert.equal(second.N8N_ENCRYPTION_KEY,first.N8N_ENCRYPTION_KEY);assert.ok((await readFile(log,'utf8')).includes('<true>\n<198.51.100.20>\n<true>'));
 await assert.rejects(run('/bin/bash',[script,'999.1.1.1','keys/ec2 key.pem','ec2-user'],options));
 }finally{await f.cleanup();}
});
test('Amazon Linux installation supports dnf and yum while preserving curl-minimal',async()=>{
 const f=await fixture();try{
 for(const manager of ['dnf','yum']){
  const bin=join(f.base,manager),log=join(f.base,manager+'.log');await mkdir(bin);
  await writeFile(join(bin,'uname'),'#!/bin/bash\nprintf "x86_64\\n"\n',{mode:0o755});
  await writeFile(join(bin,'sudo'),'#!/bin/bash\nprintf "%s\\n" "$*" >> "$INSTALL_LOG"\nif [[ "$*" == *"docker buildx version" ]]; then echo "github.com/docker/buildx v0.26.1 test";fi\n',{mode:0o755});
  await writeFile(join(bin,'timeout'),'#!/bin/bash\nshift\nexec "$@"\n',{mode:0o755});
  for(const command of [manager,'curl',...(manager==='yum'?['amazon-linux-extras']:[])])await writeFile(join(bin,command),'#!/bin/bash\nexit 0\n',{mode:0o755});
  await run('/bin/bash',[join(f.root,'backend/scripts/install-docker.sh')],{env:{...process.env,PATH:bin,INSTALL_LOG:log}});
  const calls=await readFile(log,'utf8');assert.ok(calls.includes(manager==='dnf'?'dnf install -y docker':'amazon-linux-extras install -y docker'));assert.ok(calls.includes('systemctl enable --now docker'));assert.ok(!calls.includes('install -y curl'));
 }
 }finally{await f.cleanup();}
});
async function installedDockerFixture(downloadResult='timeout',buildxVersion=''){
 const f=await fixture(),bin=join(f.base,'bin'),log=join(f.base,'installer.log'),downloads=join(f.base,'downloads');
 await mkdir(bin);await mkdir(downloads);
 await writeFile(join(bin,'docker'),'#!/bin/bash\nexit 0\n',{mode:0o755});
 await writeFile(join(bin,'sudo'),'#!/bin/bash\n[[ "${1:-}" != -n ]] || shift\nprintf "sudo %s\\n" "$*" >> "$INSTALL_LOG"\ncase "$*" in\n "docker compose version") echo "Docker Compose version v2.39.4";;\n "docker buildx version") if [[ -n "$MOCK_BUILDX_VERSION" ]]; then echo "github.com/docker/buildx $MOCK_BUILDX_VERSION test";else exit 1;fi;;\n *) exit 0;;\nesac\n',{mode:0o755});
 await writeFile(join(bin,'curl'),'#!/bin/bash\nprintf "curl %s\\n" "$*" >> "$INSTALL_LOG"\nif [[ "$DOWNLOAD_RESULT" == timeout ]]; then echo "curl: (28) simulated transfer timeout" >&2;exit 28;fi\nwhile [[ $# -gt 0 ]]; do if [[ "$1" == -o ]]; then printf "corrupted plugin" > "$2";exit 0;fi;shift;done\nexit 1\n',{mode:0o755});
 return {...f,log,downloads,options:{env:{...process.env,PATH:`${bin}:/usr/bin:/bin`,INSTALL_LOG:log,DOWNLOAD_RESULT:downloadResult,MOCK_BUILDX_VERSION:buildxVersion,TMPDIR:downloads}},script:join(f.root,'backend/scripts/install-docker.sh')};
}
test('Amazon Linux Buildx 0.12.2 is upgraded instead of being accepted as ready',async()=>{
 const f=await installedDockerFixture('timeout','0.12.2-m.2');try{
 await assert.rejects(run('/bin/bash',[f.script],f.options),e=>{assert.ok(e.stdout.includes('installing pinned v0.26.1'));assert.ok(e.stdout.includes('Downloading Docker Buildx'));assert.ok(!e.stdout.includes('Docker tooling is ready'));return true;});
 assert.ok((await readFile(f.log,'utf8')).includes('buildx-v0.26.1.linux-amd64'));
 }finally{await f.cleanup();}
});
test('supported and newer Buildx installations are retained without downloading a plugin',async()=>{
 for(const version of ['v0.26.1','0.27.0-m.1','v1.0.0']){
 const f=await installedDockerFixture('timeout',version);try{
 const result=await run('/bin/bash',[f.script],f.options);assert.ok(result.stdout.includes('Docker tooling is ready'));assert.ok(!(await readFile(f.log,'utf8')).includes('curl '));
 }finally{await f.cleanup();}
 }
});
test('a stalled Buildx download fails clearly with bounded transfers and removes temporary files',async()=>{
 const f=await installedDockerFixture();try{
 await assert.rejects(run('/bin/bash',[f.script],f.options),e=>{
  assert.ok(e.stdout.includes('Docker Compose version v2.39.4'));assert.ok(e.stdout.includes('Checking Docker Buildx'));assert.ok(e.stdout.includes('Downloading Docker Buildx v0.26.1'));assert.ok(e.stderr.includes('download failed or timed out'));return true;
 });
 const calls=await readFile(f.log,'utf8');assert.ok(calls.includes('--connect-timeout 15'));assert.ok(calls.includes('--max-time 180'));assert.ok(calls.includes('--retry 1'));assert.ok(calls.includes('--speed-time 30'));assert.ok(!calls.includes('sudo install'));assert.deepEqual(await readdir(f.downloads),[]);
 }finally{await f.cleanup();}
});
test('prebuilt installation skips Buildx checks and GitHub downloads',async()=>{
 const f=await installedDockerFixture();try{
 const result=await run('/bin/bash',[f.script,'--skip-buildx'],f.options);assert.ok(result.stdout.includes('Prebuilt mode: skipping Buildx'));
 const calls=await readFile(f.log,'utf8');assert.ok(!calls.includes('docker buildx'));assert.ok(!calls.includes('curl '));assert.deepEqual(await readdir(f.downloads),[]);
 }finally{await f.cleanup();}
});
test('a corrupt downloaded Buildx executable is rejected before installation',async()=>{
 const f=await installedDockerFixture('corrupt');try{
 await assert.rejects(run('/bin/bash',[f.script],f.options),e=>{assert.ok((e.stdout+e.stderr).includes('FAILED'));return true;});
 assert.ok(!(await readFile(f.log,'utf8')).includes('sudo install'));assert.deepEqual(await readdir(f.downloads),[]);
 }finally{await f.cleanup();}
});
test('local-build deployment packages both amd64 images and uploads them without requiring a registry',async()=>{
 const f=await fixture();try{
 const bin=join(f.base,'bin'),log=join(f.base,'docker.log'),remote=join(f.base,'remote.sh'),images=join(f.base,'images.tar.gz');await mkdir(bin);await writeFile(join(f.root,'key.pem'),'fixture-key',{mode:0o600});
 await run(process.execPath,[f.config,'--origin','https://203.0.113.10']);await writeFile(join(f.root,'.env'),await readFile(join(f.root,'.env'),'utf8')+'API_IMAGE=example/api:qa\nWEB_IMAGE=example/web:qa\n');
 await writeFile(join(bin,'docker'),'#!/bin/bash\nprintf "%s\\n" "$*" >> "$DOCKER_LOG"\ncase "$*" in\n "compose config --format json") printf \'{"services":{"api":{"image":"example/api:qa"},"proxy":{"image":"example/web:qa"}}}\\n\';;\n "image save example/api:qa example/web:qa") printf "fixture image archive";;\nesac\n',{mode:0o755});
 await writeFile(join(bin,'ssh'),'#!/bin/bash\nif [[ "$*" == *"bash -s --"* ]]; then printf "%s\\n" "$*" > "$SSH_ARGS";cat > "$REMOTE_CAPTURE";fi\n',{mode:0o755});
 await writeFile(join(bin,'scp'),'#!/bin/bash\nsource_file="${@: -2:1}"\nif [[ "$source_file" == *daily-word-images.* ]]; then cp "$source_file" "$IMAGE_CAPTURE";printf "%s\\n" "$source_file" > "$IMAGE_SOURCE";fi\n',{mode:0o755});
 const options={cwd:f.root,env:{...process.env,PATH:`${bin}:${process.env.PATH}`,DOCKER_LOG:log,REMOTE_CAPTURE:remote,SSH_ARGS:join(f.base,'ssh-args'),IMAGE_CAPTURE:images,IMAGE_SOURCE:join(f.base,'image-source')}};
 const result=await run('/bin/bash',[join(f.root,'backend/scripts/deploy.sh'),'203.0.113.10','key.pem','ec2-user','--local-build'],options);assert.ok(result.stdout.includes('EC2 will not compile'));
 const calls=(await readFile(log,'utf8')).trim().split('\n');assert.ok(calls.includes('buildx build --platform linux/amd64 --progress plain --load --provenance=false --tag example/api:qa backend'));assert.ok(calls.includes('buildx build --platform linux/amd64 --progress plain --load --provenance=false --tag example/web:qa frontend'));assert.ok(!calls.some(s=>s.includes('--push')));assert.equal(gunzipSync(await readFile(images)).toString(),'fixture image archive');
 assert.ok((await readFile(join(f.base,'ssh-args'),'utf8')).includes('bash -s -- false 203.0.113.10 false true'));
 const temporary=(await readFile(join(f.base,'image-source'),'utf8')).trim();await assert.rejects(stat(temporary),e=>e.code==='ENOENT');
 await assert.rejects(run('/bin/bash',[join(f.root,'backend/scripts/deploy.sh'),'203.0.113.10','key.pem','ec2-user','--local-build','--prebuilt'],options));
 }finally{await f.cleanup();}
});
test('local mode persists across Compose/password resets and switches back safely for EC2',async()=>{
 const f=await fixture();try{
  await run(process.execPath,[f.config,'--origin','https://203.0.113.10']);
  const original=parseEnv(await readFile(join(f.root,'.env'),'utf8'));
  const bin=join(f.base,'bin'),log=join(f.base,'docker.log');await mkdir(bin);
  await writeFile(join(bin,'docker'),'#!/bin/bash\nprintf "port=%s\\n" "$LOCAL_HTTP_PORT" >> "$DOCKER_LOG"\nprintf "<%s>\\n" "$@" >> "$DOCKER_LOG"\n',{mode:0o755});
  const options={cwd:f.root,env:{...process.env,PATH:`${bin}:${process.env.PATH}`,DOCKER_LOG:log}};
  const script=join(f.root,'backend/scripts/start-local.sh');
  await run('/bin/bash',[script,'--port','8090','--no-build'],options);
  const selected=parseEnv(await readFile(join(f.root,'.env'),'utf8'));
  assert.equal(selected.COMPOSE_FILE,['compose.yaml','compose.local.yaml'].join(delimiter));assert.equal(selected.LOCAL_HTTP_PORT,'8090');
  for(const key of Object.keys(original).filter(k=>k!=='COMPOSE_FILE'))assert.equal(selected[key],original[key],`${key} must be preserved in local mode`);
  const calls=await readFile(log,'utf8');assert.ok(calls.includes('port=8090'));assert.ok(calls.includes('<compose.local.yaml>'));assert.ok(calls.includes('<--no-build>'));assert.ok(calls.includes('<--wait>'));
  await assert.rejects(run('/bin/bash',[script,'--port','0'],options));
  await assert.rejects(run('/bin/bash',[script,'--port','65536'],options));
  await run(process.execPath,[join(f.root,'backend/scripts/reset-password.mjs')]);
  const reset=parseEnv(await readFile(join(f.root,'.env'),'utf8'));assert.equal(reset.COMPOSE_FILE,selected.COMPOSE_FILE);assert.equal(reset.APP_ENCRYPTION_KEY,original.APP_ENCRYPTION_KEY);assert.notEqual(reset.ADMIN_PASSWORD_HASH,original.ADMIN_PASSWORD_HASH);
  await run(process.execPath,[f.config,'--origin','https://198.51.100.20','--update-origin']);
  const remote=parseEnv(await readFile(join(f.root,'.env'),'utf8'));assert.equal(remote.COMPOSE_FILE,'compose.yaml');assert.equal(remote.APP_ENCRYPTION_KEY,original.APP_ENCRYPTION_KEY);assert.equal(remote.ADMIN_PASSWORD_HASH,reset.ADMIN_PASSWORD_HASH);
  await rm(join(f.root,'.env'));await run('/bin/bash',[script],options);
  const initial=parseEnv(await readFile(join(f.root,'.env'),'utf8'));assert.equal(initial.APP_ORIGIN,'http://localhost:5173');assert.equal(initial.LOCAL_HTTP_PORT,'5173');assert.equal(initial.COMPOSE_FILE,['compose.yaml','compose.local.yaml'].join(delimiter));assert.equal((await stat(join(f.root,'.env'))).mode&0o777,0o600);
 }finally{await f.cleanup();}
});
