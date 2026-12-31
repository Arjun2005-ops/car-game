import { buildMapData, buffersOf } from './bake.js';
onmessage = e => { const d = buildMapData(e.data); postMessage(d, buffersOf(d)); };
postMessage('ready');
