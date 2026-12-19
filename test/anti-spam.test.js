import test from 'node:test';
import assert from 'node:assert/strict';
import { createAntiSpam } from '../src/lib/anti-spam.js';
test('anti-spam throttles bursts and emits one notification per block',()=>{
 const check=createAntiSpam({windowMs:1000,max:1,cooldownMs:2000});
 assert.equal(check('user',0).allowed,true);
 const first=check('user',10);assert.equal(first.allowed,false);assert.equal(first.notify,true);
 const second=check('user',20);assert.equal(second.notify,false);
 assert.equal(check('user',3000).allowed,true);
});
