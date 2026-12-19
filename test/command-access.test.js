import test from 'node:test';
import assert from 'node:assert/strict';
import { canRunCommand } from '../src/lib/command-access.js';
test('public command is closed in private mode and open in public mode',()=>{
 const base={policy:{access:'public',scope:['private']},context:{isGroup:false,isOwner:false,isBot:false}};
 assert.equal(canRunCommand({...base,runtimeConfig:{accessMode:'private'}}).allowed,false);
 assert.equal(canRunCommand({...base,runtimeConfig:{accessMode:'public'}}).allowed,true);
});
test('owner command remains owner-only in public mode',()=>{
 assert.equal(canRunCommand({policy:{access:'owner',scope:['private']},context:{isGroup:false,isOwner:false},runtimeConfig:{accessMode:'public'}}).allowed,false);
});
test('group scope rejects private chats',()=>{
 assert.equal(canRunCommand({policy:{access:'public',scope:['group']},context:{isGroup:false,isOwner:true},runtimeConfig:{accessMode:'public'}}).allowed,false);
});
