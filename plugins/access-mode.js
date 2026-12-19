import { getRuntimeConfig,setAccessMode } from '../src/lib/runtime-config.js';
export default {
 name:'access-mode',commands:['mode'],ownerOnly:true,menuSection:'BOT CONTROL',
 commandDescriptions:{mode:'ubah mode akses private/public'},
 commandPolicies:{mode:{access:'owner',scope:['private']},},
 async execute({args,reply}){
  const value=String(args?.[0]||'status').toLowerCase();
  if(value==='status'){const state=getRuntimeConfig();await reply('Access mode: '+state.accessMode.toUpperCase());return;}
  if(!['private','public'].includes(value)){await reply('Gunakan .mode status, .mode private, atau .mode public.');return;}
  await setAccessMode(value);await reply('Access mode berhasil diubah ke '+value.toUpperCase()+'.');
 }
};
