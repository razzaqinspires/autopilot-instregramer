import { mkdir,readFile,writeFile,rename,chmod } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
const file=path.resolve(process.env.COMMAND_POLICY_FILE||'./data/command-policies.json');
let policies={schemaVersion:1,commands:{}},ready=false,queue=Promise.resolve(),worker=null,seq=0;
const pending=new Map();
function startWorker(){
 if(worker)return;
 worker=new Worker(new URL('./workload-worker.js',import.meta.url));
 worker.on('message',m=>{const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.reject(new Error(m.error)):p.resolve(m.policy);});
 worker.on('error',e=>{for(const p of pending.values())p.reject(e);pending.clear();worker=null;});
 worker.unref();
}
async function save(value){
 await mkdir(path.dirname(file),{recursive:true,mode:0o700});
 const tmp=file+'.'+randomUUID()+'.tmp';
 await writeFile(tmp,JSON.stringify(value,null,2)+'\n',{encoding:'utf8',mode:0o600,flag:'wx'});
 await rename(tmp,file);await chmod(file,0o600).catch(()=>{});
}
export async function initializeWorkloadPolicies(){
 if(ready)return policies;
 try{const raw=JSON.parse(await readFile(file,'utf8'));if(raw?.schemaVersion!==1||!raw.commands||typeof raw.commands!=='object')throw new Error('Invalid command policy file');policies=raw;}
 catch(e){if(e.code!=='ENOENT')throw e;await save(policies);}
 ready=true;return policies;
}
async function analyze(descriptor){
 startWorker();const id=++seq;
 return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});worker.postMessage({id,descriptor});});
}
export async function getCommandPolicy(command,descriptor={}) {
 if(!ready) await initializeWorkloadPolicies();
 if(policies.commands[command]) return policies.commands[command];
 const operation=queue.then(async()=>{
  if(policies.commands[command]) return policies.commands[command];
  const policy=await analyze(descriptor);
  const next={...policies,commands:{...policies.commands,[command]:policy}};
  await save(next);
  policies=next;
  return policy;
 });
 queue=operation.catch(()=>{});
 return operation;
}
export function closeWorkloadWorker(){worker?.terminate();worker=null;}
