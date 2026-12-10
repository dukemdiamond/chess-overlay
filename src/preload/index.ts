import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, type Api } from '../shared/ipc'

const api: Api = {
  invoke(channel, ...args) {
    if (!INVOKE_CHANNELS.includes(channel)) throw new Error(`unknown channel ${channel}`)
    return ipcRenderer.invoke(channel, ...args)
  },
  on(channel, handler) {
    if (!EVENT_CHANNELS.includes(channel)) throw new Error(`unknown channel ${channel}`)
    const listener = (_e: IpcRendererEvent, payload: unknown): void => handler(payload as never)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  send(channel, payload) {
    if (!SEND_CHANNELS.includes(channel)) throw new Error(`unknown channel ${channel}`)
    ipcRenderer.send(channel, payload)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('api', api)
