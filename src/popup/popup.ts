import { ext } from '../shared/browser';

const el = document.getElementById('version');
if (el) el.textContent = ext.runtime.getManifest().version;
