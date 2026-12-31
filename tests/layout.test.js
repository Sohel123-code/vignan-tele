import test from 'node:test';
import assert from 'node:assert/strict';
import {callListColumns as site} from '../frontend/src/callListFormat.js';
import {callListColumns as server} from '../backend/lib/callListFormat.js';

// Each folder deploys on its own, so each keeps a copy of the Excel column list.
test('website and server agree on the call list columns',()=>assert.deepEqual(site,server));
