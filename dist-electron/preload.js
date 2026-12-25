import { contextBridge } from 'electron';
contextBridge.exposeInMainWorld('termix', Object.freeze({
    platform: process.platform,
}));
