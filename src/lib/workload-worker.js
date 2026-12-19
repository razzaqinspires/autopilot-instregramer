import { parentPort } from 'node:worker_threads';
const classify = item => {
  const source=JSON.stringify(item||{}).toLowerCase();
  const media=/media|image|video|render|ffmpeg|upload/.test(source);
  const network=/fetch|axios|http|api|download|instagram|provider|network/.test(source);
  const cpu=/cpu|compute|encode|transcod|render/.test(source);
  const kind=media?(network?'media-network':'media-cpu'):network?'network':cpu?'cpu':'light';
  const defaults={light:[1500,12],network:[12000,3],cpu:[8000,2],'media-cpu':[20000,1],'media-network':[25000,1]};
  const [cooldownMs,maxConcurrent]=defaults[kind];
  return {class:kind,cooldownMs,maxConcurrent,analyzed:true,analyzedAt:new Date().toISOString()};
};
parentPort?.on('message',message=>{
  try{parentPort.postMessage({id:message.id,policy:classify(message.descriptor)});}
  catch(error){parentPort.postMessage({id:message.id,error:error.message});}
});
