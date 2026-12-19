import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestCommand } from '../src/lib/command-similarity.js';
test('suggests nearest command without executing it',()=>{
 const result=suggestCommand('igdonwload',['igdownload','igpost']);
 assert.equal(result.command,'igdownload');assert.ok(result.percent>=75);
});
